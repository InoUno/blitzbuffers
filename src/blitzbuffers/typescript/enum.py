from ..output_builder import OutputBuilder
from ..shared import DefinitionContext, Definition
from .common import TypeRegistry


def add_definition(b: OutputBuilder, d: Definition, ctx: DefinitionContext, types: TypeRegistry):
    name = d["fq_name"]

    b.add_line(f"export const { name } = {{")
    b.increment_indent()
    for idx, variant in enumerate(d["variants"]):
        b.add_line(f"{ variant }: { idx },")
    b.decrement_indent()
    b.add_line(f"}} as const;")
    b.add_line(f"export type { name } = (typeof { name })[keyof typeof { name }];")
    b.skip_line(1)

    b.add_line(f"export const { name }$type: BlitzType<{ name }, { name }, void> = blitzEnumType<{ name }>(\"{ d['name'] }\", { d['enum_size'] }, { len(d['variants']) });")
    b.skip_line(1)
