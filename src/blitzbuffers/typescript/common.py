from ..shared import DefinitionContext, is_enum, is_struct, is_tagged_union

# Primitive type info: (TS type, type description, DataView suffix, little-endian argument needed)
PRIMITIVE_TYPES = {
    "bool": ("boolean", "BlitzBool", None, False),
    "u8": ("number", "BlitzU8", "Uint8", False),
    "u16": ("number", "BlitzU16", "Uint16", True),
    "u32": ("number", "BlitzU32", "Uint32", True),
    "u64": ("bigint", "BlitzU64", "BigUint64", True),
    "u128": ("bigint", "BlitzU128", None, False),
    "i8": ("number", "BlitzI8", "Int8", False),
    "i16": ("number", "BlitzI16", "Int16", True),
    "i32": ("number", "BlitzI32", "Int32", True),
    "i64": ("bigint", "BlitzI64", "BigInt64", True),
    "i128": ("bigint", "BlitzI128", None, False),
    "f32": ("number", "BlitzF32", "Float32", True),
    "f64": ("number", "BlitzF64", "Float64", True),
}

ENUM_DATAVIEW = {1: ("Uint8", False), 2: ("Uint16", True), 4: ("Uint32", True)}


def sanitize_name(name: str) -> str:
    """Name used for properties of raw objects and builder accessors."""
    if name[0].isdigit():
        return "_" + name
    return name


def is_primitive(ty) -> bool:
    return isinstance(ty, str) and ty in PRIMITIVE_TYPES


def is_vector(ty) -> bool:
    return isinstance(ty, dict) and "inner" in ty


def is_def(ty) -> bool:
    return isinstance(ty, str) and ty[0].isupper()


def get_def(ty, ctx: DefinitionContext):
    if isinstance(ty, dict) and "name" in ty:
        raise Exception(f"Anonymous structs are not supported in TypeScript: '{ty['name']}'")
    return ctx["def_mapping"][ty]


READER_METHODS = {
    "u8": "u8",
    "u16": "u16",
    "u32": "u32",
    "i8": "i8",
    "i16": "i16",
    "i32": "i32",
    "f32": "f32",
    "f64": "f64",
}

ENUM_READER_METHODS = {1: "u8", 2: "u16", 4: "u32"}


def read_primitive(ty: str, reader: str, pos: str) -> str:
    """Expression reading a primitive from a reader at the given position."""
    if ty == "bool":
        return f"{reader}.u8({pos}) !== 0"
    if ty in READER_METHODS:
        return f"{reader}.{READER_METHODS[ty]}({pos})"
    return f"{PRIMITIVE_TYPES[ty][1]}.read({reader}, {pos})"


def write_primitive(ty: str, backend: str, pos: str, value: str) -> str:
    """Statement writing a primitive into a backend at the given position."""
    if ty == "bool":
        return f"{backend}.view.setUint8({pos}, {value} ? 1 : 0);"
    _, desc, dv, le = PRIMITIVE_TYPES[ty]
    if dv is None:
        return f"{desc}.write({backend}, {pos}, {value});"
    return f"{backend}.view.set{dv}({pos}, {value}{', true' if le else ''});"


def read_enum(d, reader: str, pos: str) -> str:
    return f"{reader}.{ENUM_READER_METHODS[d['enum_size']]}({pos}) as {d['fq_name']}"


def write_enum(d, backend: str, pos: str, value: str) -> str:
    dv, le = ENUM_DATAVIEW[d["enum_size"]]
    return f"{backend}.view.set{dv}({pos}, {value}{', true' if le else ''});"


def pos_expr(base: str, offset: int) -> str:
    return base if offset == 0 else f"{base} + {offset}"


class TypeRegistry:
    """Resolves schema types into TypeScript types, and keeps track of the vector type descriptions needed."""

    def __init__(self, ctx: DefinitionContext):
        self.ctx = ctx
        self.vectors: dict[str, tuple[str, str]] = {}

    def key(self, ty) -> str:
        if is_vector(ty):
            return f"vec<{self.key(ty['inner'])}>"
        if is_def(ty):
            return get_def(ty, self.ctx)["fq_name"]
        if isinstance(ty, dict):
            get_def(ty, self.ctx)
        return ty

    def desc(self, ty) -> str:
        """Expression for the BlitzType description of the type."""
        if is_vector(ty):
            key = self.key(ty)
            if key not in self.vectors:
                inner = self.desc(ty["inner"])
                name = f"__blitz_vec_{len(self.vectors)}"
                self.vectors[key] = (name, inner)
            return self.vectors[key][0]
        if ty == "string":
            return "BlitzString"
        if is_primitive(ty):
            return PRIMITIVE_TYPES[ty][1]
        d = get_def(ty, self.ctx)
        if is_enum(d):
            return f"{d['fq_name']}$type"
        return d["fq_name"]

    def raw(self, ty) -> str:
        if is_vector(ty):
            return f"{self.raw(ty['inner'])}[]"
        if ty == "string":
            return "string"
        if is_primitive(ty):
            return PRIMITIVE_TYPES[ty][0]
        return get_def(ty, self.ctx)["fq_name"]

    def view(self, ty) -> str:
        if is_vector(ty):
            return f"BlitzVector<{self.view(ty['inner'])}>"
        if ty == "string":
            return "string"
        if is_primitive(ty):
            return PRIMITIVE_TYPES[ty][0]
        d = get_def(ty, self.ctx)
        if is_enum(d):
            return d["fq_name"]
        return f"{d['fq_name']}Viewer"

    def builder(self, ty) -> str:
        if is_vector(ty):
            inner = ty["inner"]
            return f"BlitzVectorPointer<{self.raw(inner)}, {self.view(inner)}, {self.builder(inner)}>"
        if ty == "string" or is_primitive(ty):
            return "void"
        d = get_def(ty, self.ctx)
        if is_enum(d):
            return "void"
        return f"{d['fq_name']}Builder"

    def needs_check(self, ty) -> bool:
        if is_primitive(ty):
            return False
        return True

    def to_raw(self, ty, view_expr: str) -> str:
        """Expression converting a view expression of the type into its raw value."""
        if is_vector(ty):
            return f"{self.desc(ty)}.toRaw({view_expr})"
        if ty == "string" or is_primitive(ty):
            return view_expr
        d = get_def(ty, self.ctx)
        if is_enum(d):
            return view_expr
        return f"{view_expr}.to_raw()"

    def is_dynamic(self, ty) -> bool:
        if is_vector(ty) or ty == "string":
            return True
        if is_primitive(ty):
            return False
        d = get_def(ty, self.ctx)
        return bool(d.get("dynamic", False)) and not is_enum(d)


def is_record(d) -> bool:
    return is_struct(d) or is_tagged_union(d)
