import * as path from "node:path";
import { fileURLToPath } from "node:url";

import * as flatbuffers from "flatbuffers";
import protobuf from "protobufjs";

import * as bzb from "./blitzbuffers_generated.ts";
import * as fbs from "./flatbuffers_generated.ts";
import type { BenchEntity } from "./data.ts";

export interface Bench<Encoded = Uint8Array> {
    name: string;
    encode(data: BenchEntity): Encoded;
    /** Size of the encoded data in bytes. */
    size(encoded: Encoded): number;
    /** Verifies (where the format supports it) and decodes the data, and uses every field. Returns the sum of the used fields. */
    decode?(encoded: Encoded): number;
    /** Decodes the data without verifying it, and uses every field. Returns the sum of the used fields. */
    decodeUnchecked?(encoded: Encoded): number;
}

const byteSize = (encoded: Uint8Array) => encoded.length;

/** Uses every field of a plain object representation of the entity. */
function useObject(entity: BenchEntity): number {
    let sum = entity.type + entity.name.length;
    const pos = entity.position;
    sum += Math.trunc(pos.x) + Math.trunc(pos.y) + Math.trunc(pos.z);
    const related = entity.related;
    for (let i = 0; i < related.length; i++) {
        const r = related[i];
        sum += r.type + r.name.length;
        const pos = r.position;
        sum += Math.trunc(pos.x) + Math.trunc(pos.y) + Math.trunc(pos.z);
    }
    return sum;
}

//
// blitzbuffers
//
function useBlitzView(entity: bzb.EntityViewer): number {
    let sum = entity.get_type() + entity.get_name().length;
    const pos = entity.get_position();
    sum += Math.trunc(pos.get_x()) + Math.trunc(pos.get_y()) + Math.trunc(pos.get_z());
    const related = entity.get_related();
    for (let i = 0; i < related.length; i++) {
        const r = related.get(i);
        sum += r.get_type() + r.get_name().length;
        const pos = r.get_position();
        sum += Math.trunc(pos.get_x()) + Math.trunc(pos.get_y()) + Math.trunc(pos.get_z());
    }
    return sum;
}

export function blitzbuffersBuilderBench(): Bench {
    const backend = new bzb.BlitzBackend(1024);
    return {
        name: "blitzbuffers (builder)",
        encode(data) {
            backend.clear();
            const entity = bzb.Entity.newOn(backend);
            entity.set_type(data.type);
            const pos = entity.position();
            pos.set_x(data.position.x);
            pos.set_y(data.position.y);
            pos.set_z(data.position.z);
            entity.insert_name(data.name);

            const related = entity.insert_related(data.related.length);
            for (let i = 0; i < data.related.length; i++) {
                const from = data.related[i];
                const to = related.get(i);
                to.set_type(from.type);
                const pos = to.position();
                pos.set_x(from.position.x);
                pos.set_y(from.position.y);
                pos.set_z(from.position.z);
                to.insert_name(from.name);
            }
            // Zero-copy view of the output, like `asUint8Array()` for flatbuffers below.
            return backend.buildView();
        },
        size: byteSize,
        decode: (encoded) => useBlitzView(bzb.Entity.view(encoded)),
        decodeUnchecked: (encoded) => useBlitzView(bzb.Entity.viewUnchecked(encoded)),
    };
}

export function blitzbuffersRawBench(): Bench {
    return {
        name: "blitzbuffers (raw objects)",
        // The bench data has the same shape as the generated raw `Entity` type.
        encode: (data) => bzb.Entity.encode(data),
        size: byteSize,
        decode: (encoded) => useObject(bzb.Entity.decode(encoded) as BenchEntity),
    };
}

//
// flatbuffers
//
function useFlatbuffers(entity: fbs.Entity): number {
    let sum = entity.type() + (entity.name() ?? "").length;
    const pos = entity.position()!;
    sum += Math.trunc(pos.x()) + Math.trunc(pos.y()) + Math.trunc(pos.z());
    const length = entity.relatedLength();
    for (let i = 0; i < length; i++) {
        const r = entity.related(i)!;
        sum += r.type() + (r.name() ?? "").length;
        const pos = r.position()!;
        sum += Math.trunc(pos.x()) + Math.trunc(pos.y()) + Math.trunc(pos.z());
    }
    return sum;
}

export function flatbuffersBench(): Bench {
    const builder = new flatbuffers.Builder(1024);
    return {
        name: "flatbuffers",
        encode(data) {
            builder.clear();

            const offsets = new Array<flatbuffers.Offset>(data.related.length);
            for (let i = 0; i < data.related.length; i++) {
                const related = data.related[i];
                const name = builder.createString(related.name);
                fbs.Entity.startEntity(builder);
                fbs.Entity.addType(builder, related.type);
                fbs.Entity.addPosition(builder, fbs.Position.createPosition(builder, related.position.x, related.position.y, related.position.z));
                fbs.Entity.addName(builder, name);
                offsets[i] = fbs.Entity.endEntity(builder);
            }

            const name = builder.createString(data.name);
            const related = fbs.Entity.createRelatedVector(builder, offsets);
            fbs.Entity.startEntity(builder);
            fbs.Entity.addType(builder, data.type);
            fbs.Entity.addPosition(builder, fbs.Position.createPosition(builder, data.position.x, data.position.y, data.position.z));
            fbs.Entity.addName(builder, name);
            fbs.Entity.addRelated(builder, related);
            fbs.Entity.finishEntityBuffer(builder, fbs.Entity.endEntity(builder));

            return builder.asUint8Array();
        },
        size: byteSize,
        // The JavaScript flatbuffers library has no verifier, so only unchecked access is possible.
        decodeUnchecked: (encoded) => useFlatbuffers(fbs.Entity.getRootAsEntity(new flatbuffers.ByteBuffer(encoded))),
    };
}

//
// protobuf
//
export function protobufBench(): Bench {
    const protoPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../schemas/protobuf.proto");
    const Entity = protobuf.loadSync(protoPath).lookupType("bench_protobuf.Entity");
    return {
        name: "protobuf (protobufjs)",
        encode: (data) => Entity.encode(data).finish(),
        size: byteSize,
        decode: (encoded) => useObject(Entity.decode(encoded) as unknown as BenchEntity),
    };
}

//
// JSON
//
export function jsonStringBench(): Bench<string> {
    return {
        name: "JSON (string)",
        encode: (data) => JSON.stringify(data),
        size: (encoded) => Buffer.byteLength(encoded, "utf8"),
        decode: (encoded) => useObject(JSON.parse(encoded)),
    };
}

export function jsonBytesBench(): Bench {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    return {
        name: "JSON (UTF-8 bytes)",
        encode: (data) => encoder.encode(JSON.stringify(data)),
        size: byteSize,
        decode: (encoded) => useObject(JSON.parse(decoder.decode(encoded))),
    };
}
