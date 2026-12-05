from io import TextIOWrapper

from ..output_builder import OutputBuilder
from ..shared import DefKind, DefinitionContext, is_tagged_union
from .common import TypeRegistry
from . import struct, enum, tagged_union


def write_to_file_typescript(file: TextIOWrapper, ctx: DefinitionContext):
    builder = OutputBuilder()
    prepare_context(ctx)
    add_file_contents(builder, ctx)
    file.write(builder.make())


def prepare_context(ctx: DefinitionContext):
    for d in ctx["def_mapping"].values():
        prepare_definition(d)


def prepare_definition(d):
    d["fq_name"] = "_".join([*d["path"], d["name"]])
    if is_tagged_union(d):
        for variant in d["variants"]:
            variant["fq_name"] = "_".join([*d["path"], d["name"], variant["name"]])
            prepare_definition(variant["type"])


def add_file_contents(b: OutputBuilder, ctx: DefinitionContext):
    add_header(b, ctx)

    types = TypeRegistry(ctx)

    if len(ctx["namespace"]) > 0:
        b.add_line(f"// Namespace: { '.'.join(ctx['namespace']) }")
        b.skip_line(1)

    for def_name in ctx["def_names"]:
        d = ctx["def_mapping"][def_name]
        match d["kind"]:
            case DefKind.ENUM:
                enum.add_definition(b, d, ctx, types)
            case DefKind.STRUCT:
                struct.add_definition(b, d, ctx, types)
            case DefKind.TAGGED_UNION:
                tagged_union.add_definition(b, d, ctx, types)

    # Vector type descriptions are created last, since they need the referenced type descriptions to be initialized.
    if len(types.vectors) > 0:
        b.add_line(f"// Vector type descriptions")
        for name, inner in types.vectors.values():
            b.add_line(f"const { name } = blitzVectorType({ inner });")
        b.skip_line(1)


def add_header(b: OutputBuilder, ctx: DefinitionContext):
    b.add_text(
        f"""/* eslint-disable */
/**
 * This file has been auto-generated via blitzbuffers. Do not edit it directly.
 */

"""
    )
    b.add_file_contents("typescript/blitzbuffers.ts")
    b.skip_line(1)
