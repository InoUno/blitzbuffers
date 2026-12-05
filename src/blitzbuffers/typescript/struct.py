from ..output_builder import OutputBuilder
from ..shared import DefinitionContext, Definition, is_enum
from .common import (
    TypeRegistry,
    get_def,
    is_def,
    pos_expr,
    read_enum,
    read_primitive,
    sanitize_name,
    write_enum,
    write_primitive,
)


def add_definition(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    add_raw(b, d, ctx, types)
    add_builder(b, d, ctx, types)
    add_viewer(b, d, ctx, types)
    add_type(b, d, ctx, types)


def get_enum_def(field, ctx: DefinitionContext):
    """Returns the enum definition of a primitive field, if it refers to one."""
    if is_def(field["type"]):
        other = get_def(field["type"], ctx)
        if is_enum(other):
            return other
    return None


#
# Raw interface
#
def add_raw(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    b.add_line(f"export interface { d['fq_name'] } {{")
    b.increment_indent()
    for field in d["fields"]:
        b.add_line(f"{ sanitize_name(field['name']) }: { types.raw(field['type']) };")
    b.decrement_indent()
    b.add_line(f"}}")
    b.skip_line(1)


#
# Builder
#
def add_builder(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    fq_name = d["fq_name"]
    b.add_line(f"export class { fq_name }Builder {{")
    b.increment_indent()
    b.add_lines(
        f"readonly _b: BlitzBackend;",
        f"readonly _o: number;",
        f"",
        f"constructor(backend: BlitzBackend, offset: number) {{",
        f"    this._b = backend;",
        f"    this._o = offset;",
        f"}}",
    )

    for field in d["fields"]:
        b.skip_line(1)
        name = field["name"]
        ty = field["type"]
        pos = pos_expr("this._o", field["offset"])

        match field["kind"]:
            case "primitive":
                enum_def = get_enum_def(field, ctx)
                b.add_line(f"set_{ name }(v: { types.raw(ty) }): void {{")
                if enum_def is not None:
                    b.add_line(f"    { write_enum(enum_def, 'this._b', pos, 'v') }")
                else:
                    b.add_line(f"    { write_primitive(ty, 'this._b', pos, 'v') }")
                b.add_line(f"}}")

            case "string":
                b.add_lines(
                    f"insert_{ name }(v: string): void {{",
                    f"    BlitzString.write(this._b, { pos }, v);",
                    f"}}",
                    f"",
                    f"insert_{ name }_bytes(v: Uint8Array): void {{",
                    f"    blitzWriteStringBytes(this._b, { pos }, v);",
                    f"}}",
                )

            case "embed":
                other_builder = types.builder(ty)
                b.add_lines(
                    f"{ sanitize_name(name) }(): { other_builder } {{",
                    f"    return new { other_builder }(this._b, { pos });",
                    f"}}",
                )

            case "vector":
                inner = ty["inner"]
                inner_desc = types.desc(inner)
                generics = f"{ types.raw(inner) }, { types.view(inner) }, { types.builder(inner) }"
                b.add_lines(
                    f"ptr_{ name }(): BlitzVectorPointer<{ generics }> {{",
                    f"    return new BlitzVectorPointer(this._b, { pos }, { inner_desc });",
                    f"}}",
                    f"",
                    f"insert_{ name }(length: number): BlitzVectorWriter<{ generics }> {{",
                    f"    return blitzInsertVector(this._b, { pos }, length, { inner_desc });",
                    f"}}",
                    f"",
                    f"copy_from_{ name }(v: { types.raw(ty) }): void {{",
                    f"    blitzWriteVector(this._b, { pos }, { inner_desc }, v);",
                    f"}}",
                )

            case kind:
                raise Exception(f"Unhandled field kind for TypeScript builder: { kind }")

    b.skip_line(1)
    b.add_lines(
        f"copy_from(v: { fq_name }): void {{",
        f"    { fq_name }.write(this._b, this._o, v);",
        f"}}",
    )

    b.decrement_indent()
    b.add_line(f"}}")
    b.skip_line(1)


#
# Viewer
#
def add_viewer(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    fq_name = d["fq_name"]
    b.add_line(f"export class { fq_name }Viewer {{")
    b.increment_indent()
    b.add_lines(
        f"readonly _r: BlitzReader;",
        f"readonly _o: number;",
        f"",
        f"constructor(reader: BlitzReader, offset: number) {{",
        f"    this._r = reader;",
        f"    this._o = offset;",
        f"}}",
    )

    for field in d["fields"]:
        b.skip_line(1)
        name = field["name"]
        ty = field["type"]
        pos = pos_expr("this._o", field["offset"])

        match field["kind"]:
            case "primitive":
                enum_def = get_enum_def(field, ctx)
                b.add_line(f"get_{ name }(): { types.view(ty) } {{")
                if enum_def is not None:
                    b.add_line(f"    return { read_enum(enum_def, 'this._r', pos) };")
                else:
                    b.add_line(f"    return { read_primitive(ty, 'this._r', pos) };")
                b.add_line(f"}}")

            case "string":
                b.add_lines(
                    f"get_{ name }(): string {{",
                    f"    return blitzReadString(this._r, { pos });",
                    f"}}",
                    f"",
                    f"get_{ name }_bytes(): Uint8Array {{",
                    f"    return blitzReadStringBytes(this._r, { pos });",
                    f"}}",
                )

            case "embed":
                other_viewer = types.view(ty)
                b.add_lines(
                    f"get_{ name }(): { other_viewer } {{",
                    f"    return new { other_viewer }(this._r, { pos });",
                    f"}}",
                )

            case "vector":
                b.add_lines(
                    f"get_{ name }(): { types.view(ty) } {{",
                    f"    return new BlitzVector(this._r, { pos }, { types.desc(ty['inner']) });",
                    f"}}",
                )

            case kind:
                raise Exception(f"Unhandled field kind for TypeScript viewer: { kind }")

    # To raw
    b.skip_line(1)
    b.add_line(f"to_raw(): { fq_name } {{")
    b.increment_indent()
    if len(d["fields"]) == 0:
        b.add_line(f"return {{}};")
    else:
        b.add_line(f"return {{")
        b.increment_indent()
        for field in d["fields"]:
            getter = "this.get_" + field["name"] + "()"
            b.add_line(f"{ sanitize_name(field['name']) }: { types.to_raw(field['type'], getter) },")
        b.decrement_indent()
        b.add_line(f"}};")
    b.decrement_indent()
    b.add_line(f"}}")

    b.decrement_indent()
    b.add_line(f"}}")
    b.skip_line(1)


#
# Type description
#
def add_type(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    fq_name = d["fq_name"]
    size = d["size"]
    fields = d["fields"]

    b.add_line(f"export const { fq_name }: BlitzRootType<{ fq_name }, { fq_name }Viewer, { fq_name }Builder> = {{")
    b.increment_indent()

    b.add_line(f"size: { size },")
    b.add_line(f"read: (r, p) => new { fq_name }Viewer(r, p),")
    b.add_line(f"builder: (b, p) => new { fq_name }Builder(b, p),")

    # Write
    if len(fields) == 0:
        b.add_line(f"write() {{}},")
    else:
        b.add_line(f"write(b, p, v) {{")
        b.increment_indent()
        for field in fields:
            ty = field["type"]
            pos = pos_expr("p", field["offset"])
            value = f"v.{ sanitize_name(field['name']) }"
            match field["kind"]:
                case "primitive":
                    enum_def = get_enum_def(field, ctx)
                    if enum_def is not None:
                        b.add_line(write_enum(enum_def, "b", pos, value))
                    else:
                        b.add_line(write_primitive(ty, "b", pos, value))
                case "string":
                    b.add_line(f"BlitzString.write(b, { pos }, { value });")
                case "embed":
                    b.add_line(f"{ types.desc(ty) }.write(b, { pos }, { value });")
                case "vector":
                    b.add_line(f"blitzWriteVector(b, { pos }, { types.desc(ty['inner']) }, { value });")
        b.decrement_indent()
        b.add_line(f"}},")

    # Extra size
    dynamic_fields = [f for f in fields if types.is_dynamic(f["type"])]
    if len(dynamic_fields) == 0:
        b.add_line(f"extra: () => 0,")
    else:
        parts = [f"{ types.desc(f['type']) }.extra(v.{ sanitize_name(f['name']) })" for f in dynamic_fields]
        b.add_line(f"extra: (v) => { ' + '.join(parts) },")

    # Check
    checked_fields = [f for f in fields if types.needs_check(f["type"])]
    if size == 0:
        b.add_line(f"check: () => undefined,")
    else:
        b.add_line(f"check(r, p) {{")
        b.increment_indent()
        b.add_lines(
            f"if (p + { size } > r.bytes.length) {{",
            f"    return `[{ d['name'] }] Expected buffer to be minimum ${{p + { size }}} bytes, but it was only ${{r.bytes.length}} bytes.`;",
            f"}}",
        )
        if len(checked_fields) > 0:
            b.add_line(f"let err: string | undefined;")
            for field in checked_fields:
                b.add_lines(
                    f"if ((err = { types.desc(field['type']) }.check(r, { pos_expr('p', field['offset']) })) !== undefined) {{",
                    f"    return `[{ field['name'] }] ${{err}}`;",
                    f"}}",
                )
        b.add_line(f"return undefined;")
        b.decrement_indent()
        b.add_line(f"}},")

    b.add_lines(
        f"toRaw: (v) => v.to_raw(),",
        f"newOn: (backend) => new { fq_name }Builder(backend, backend.alloc({ size })),",
        f"copyOnto: (backend, v) => { fq_name }.write(backend, backend.alloc({ size }), v),",
        f"encode: (v) => blitzEncode({ fq_name }, v),",
        f"decode: (data) => blitzDecode({ fq_name }, data),",
        f"view: (data) => blitzView({ fq_name }, data),",
        f"viewUnchecked: (data) => new { fq_name }Viewer(new BlitzReader(data), 0),",
    )

    b.decrement_indent()
    b.add_line(f"}};")
    b.skip_line(1)
