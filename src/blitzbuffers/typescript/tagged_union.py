from ..output_builder import OutputBuilder
from ..shared import DefinitionContext, Definition
from . import struct
from .common import ENUM_DATAVIEW, ENUM_READER_METHODS, TypeRegistry


def add_definition(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    add_raw(b, d, ctx, types)
    add_builder(b, d, ctx, types)
    add_viewer(b, d, ctx, types)
    add_type(b, d, ctx, types)

    for variant in d["variants"]:
        struct.add_definition(b, variant["type"], ctx, types)


def read_tag(d, reader: str, pos: str) -> str:
    return f"{reader}.{ENUM_READER_METHODS[d['enum_size']]}({pos})"


def write_tag(d, backend: str, pos: str, tag) -> str:
    dv, le = ENUM_DATAVIEW[d["enum_size"]]
    return f"{backend}.view.set{dv}({pos}, {tag}{', true' if le else ''});"


def content_pos(d, base: str) -> str:
    return f"{base} + { d['enum_size'] }"


def add_raw(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    name = d["fq_name"]

    # Raw discriminated union
    b.add_line(f"export type { name } =")
    b.increment_indent()
    b.add_line(f'| {{ tag: "_None" }}')
    for variant in d["variants"]:
        vty = variant["type"]
        optional = "?" if len(vty["fields"]) == 0 else ""
        b.add_line(f'| {{ tag: "{ variant["name"] }"; value{ optional }: { vty["fq_name"] } }}')
    b.decrement_indent()
    b.add_line(f";")
    b.skip_line(1)

    # Discriminated union of viewers
    b.add_line(f"export type { name }Variant =")
    b.increment_indent()
    b.add_line(f'| {{ tag: "_None" }}')
    for variant in d["variants"]:
        b.add_line(f'| {{ tag: "{ variant["name"] }"; value: { variant["type"]["fq_name"] }Viewer }}')
    b.decrement_indent()
    b.add_line(f";")
    b.skip_line(1)

    # Tag values
    b.add_line(f"export const { name }Tag = {{")
    b.increment_indent()
    b.add_line(f"_None: 0,")
    for variant in d["variants"]:
        b.add_line(f"{ variant['name'] }: { variant['tag'] },")
    b.decrement_indent()
    b.add_line(f"}} as const;")
    b.skip_line(1)


def add_builder(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    name = d["fq_name"]
    b.add_line(f"export class { name }Builder {{")
    b.increment_indent()
    b.add_lines(
        f"readonly _b: BlitzBackend;",
        f"readonly _o: number;",
        f"",
        f"constructor(backend: BlitzBackend, offset: number) {{",
        f"    this._b = backend;",
        f"    this._o = offset;",
        f"}}",
        f"",
        f"clear(): void {{",
        f"    { write_tag(d, 'this._b', 'this._o', 0) }",
        f"}}",
    )

    for variant in d["variants"]:
        vname = variant["type"]["fq_name"]
        b.skip_line(1)
        b.add_lines(
            f"make_{ variant['name'] }(): { vname }Builder {{",
            f"    { write_tag(d, 'this._b', 'this._o', variant['tag']) }",
            f"    return new { vname }Builder(this._b, { content_pos(d, 'this._o') });",
            f"}}",
        )

    b.skip_line(1)
    b.add_lines(
        f"copy_from(v: { name }): void {{",
        f"    { name }.write(this._b, this._o, v);",
        f"}}",
    )

    b.decrement_indent()
    b.add_line(f"}}")
    b.skip_line(1)


def add_viewer(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    name = d["fq_name"]
    b.add_line(f"export class { name }Viewer {{")
    b.increment_indent()
    b.add_lines(
        f"readonly _r: BlitzReader;",
        f"readonly _o: number;",
        f"",
        f"constructor(reader: BlitzReader, offset: number) {{",
        f"    this._r = reader;",
        f"    this._o = offset;",
        f"}}",
        f"",
        f"get_tag(): number {{",
        f"    return { read_tag(d, 'this._r', 'this._o') };",
        f"}}",
    )

    for variant in d["variants"]:
        vname = variant["type"]["fq_name"]
        b.skip_line(1)
        b.add_lines(
            f"is_{ variant['name'] }(): boolean {{",
            f"    return this.get_tag() === { variant['tag'] };",
            f"}}",
            f"",
            f"as_{ variant['name'] }(): { vname }Viewer | undefined {{",
            f"    return this.get_tag() === { variant['tag'] } ? new { vname }Viewer(this._r, { content_pos(d, 'this._o') }) : undefined;",
            f"}}",
        )

    # Variant of viewers
    b.skip_line(1)
    b.add_line(f"get_variant(): { name }Variant {{")
    b.increment_indent()
    b.add_line(f"switch (this.get_tag()) {{")
    b.increment_indent()
    for variant in d["variants"]:
        vname = variant["type"]["fq_name"]
        b.add_line(f'case { variant["tag"] }: return {{ tag: "{ variant["name"] }", value: new { vname }Viewer(this._r, { content_pos(d, "this._o") }) }};')
    b.add_line(f'default: return {{ tag: "_None" }};')
    b.decrement_indent()
    b.add_line(f"}}")
    b.decrement_indent()
    b.add_line(f"}}")

    # To raw
    b.skip_line(1)
    b.add_line(f"to_raw(): { name } {{")
    b.increment_indent()
    b.add_line(f"switch (this.get_tag()) {{")
    b.increment_indent()
    for variant in d["variants"]:
        vname = variant["type"]["fq_name"]
        b.add_line(f'case { variant["tag"] }: return {{ tag: "{ variant["name"] }", value: new { vname }Viewer(this._r, { content_pos(d, "this._o") }).to_raw() }};')
    b.add_line(f'default: return {{ tag: "_None" }};')
    b.decrement_indent()
    b.add_line(f"}}")
    b.decrement_indent()
    b.add_line(f"}}")

    b.decrement_indent()
    b.add_line(f"}}")
    b.skip_line(1)


def add_type(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    name = d["fq_name"]
    size = d["size"]

    b.add_line(f"export const { name }: BlitzRootType<{ name }, { name }Viewer, { name }Builder> = {{")
    b.increment_indent()

    b.add_line(f"size: { size },")
    b.add_line(f"read: (r, p) => new { name }Viewer(r, p),")
    b.add_line(f"builder: (b, p) => new { name }Builder(b, p),")

    # Write
    b.add_line(f"write(b, p, v) {{")
    b.increment_indent()
    b.add_line(f"switch (v.tag) {{")
    b.increment_indent()
    b.add_line(f'case "_None":')
    b.add_line(f"    { write_tag(d, 'b', 'p', 0) }")
    b.add_line(f"    return;")
    for variant in d["variants"]:
        vty = variant["type"]
        b.add_line(f'case "{ variant["name"] }":')
        b.add_line(f"    { write_tag(d, 'b', 'p', variant['tag']) }")
        if len(vty["fields"]) > 0:
            b.add_line(f"    { vty['fq_name'] }.write(b, { content_pos(d, 'p') }, v.value);")
        b.add_line(f"    return;")
    b.decrement_indent()
    b.add_line(f"}}")
    b.decrement_indent()
    b.add_line(f"}},")

    # Extra size
    dynamic_variants = [v for v in d["variants"] if v["type"]["dynamic"]]
    if len(dynamic_variants) == 0:
        b.add_line(f"extra: () => 0,")
    else:
        b.add_line(f"extra(v) {{")
        b.increment_indent()
        b.add_line(f"switch (v.tag) {{")
        b.increment_indent()
        for variant in dynamic_variants:
            b.add_line(f'case "{ variant["name"] }": return { variant["type"]["fq_name"] }.extra(v.value);')
        b.add_line(f"default: return 0;")
        b.decrement_indent()
        b.add_line(f"}}")
        b.decrement_indent()
        b.add_line(f"}},")

    # Check
    b.add_line(f"check(r, p) {{")
    b.increment_indent()
    b.add_lines(
        f"if (p + { size } > r.bytes.length) {{",
        f"    return `[{ d['name'] }] Expected buffer to be minimum ${{p + { size }}} bytes, but it was only ${{r.bytes.length}} bytes.`;",
        f"}}",
        f"const tag = { read_tag(d, 'r', 'p') };",
        f"switch (tag) {{",
        f"    case 0: return undefined;",
    )
    b.increment_indent()
    for variant in d["variants"]:
        b.add_line(f"case { variant['tag'] }: return { variant['type']['fq_name'] }.check(r, { content_pos(d, 'p') });")
    b.add_line(f"default: return `[{ d['name'] }] Unknown tag ${{tag}}.`;")
    b.decrement_indent()
    b.add_line(f"}}")
    b.decrement_indent()
    b.add_line(f"}},")

    b.add_lines(
        f"toRaw: (v) => v.to_raw(),",
        f"newOn: (backend) => new { name }Builder(backend, backend.alloc({ size })),",
        f"copyOnto: (backend, v) => { name }.write(backend, backend.alloc({ size }), v),",
        f"encode: (v) => blitzEncode({ name }, v),",
        f"decode: (data) => blitzDecode({ name }, data),",
        f"view: (data) => blitzView({ name }, data),",
        f"viewUnchecked: (data) => new { name }Viewer(new BlitzReader(data), 0),",
    )

    b.decrement_indent()
    b.add_line(f"}};")
    b.skip_line(1)
