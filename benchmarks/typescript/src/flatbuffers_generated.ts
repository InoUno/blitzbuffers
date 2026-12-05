// Equivalent of `flatc --ts` output for ../schemas/flatbuffers.fbs (namespace bench_flatbuffers),
// with the enum written as a const object so the file only uses erasable TypeScript syntax.

import * as flatbuffers from "flatbuffers";

export const EntityType = {
    Player: 0,
    Enemy: 1,
    Neutral: 2,
} as const;
export type EntityType = (typeof EntityType)[keyof typeof EntityType];

export class Position {
    bb: flatbuffers.ByteBuffer | null = null;
    bb_pos = 0;

    __init(i: number, bb: flatbuffers.ByteBuffer): Position {
        this.bb_pos = i;
        this.bb = bb;
        return this;
    }

    x(): number {
        return this.bb!.readFloat32(this.bb_pos);
    }

    y(): number {
        return this.bb!.readFloat32(this.bb_pos + 4);
    }

    z(): number {
        return this.bb!.readFloat32(this.bb_pos + 8);
    }

    static sizeOf(): number {
        return 12;
    }

    static createPosition(builder: flatbuffers.Builder, x: number, y: number, z: number): flatbuffers.Offset {
        builder.prep(4, 12);
        builder.writeFloat32(z);
        builder.writeFloat32(y);
        builder.writeFloat32(x);
        return builder.offset();
    }
}

export class Entity {
    bb: flatbuffers.ByteBuffer | null = null;
    bb_pos = 0;

    __init(i: number, bb: flatbuffers.ByteBuffer): Entity {
        this.bb_pos = i;
        this.bb = bb;
        return this;
    }

    static getRootAsEntity(bb: flatbuffers.ByteBuffer, obj?: Entity): Entity {
        return (obj || new Entity()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
    }

    type(): EntityType {
        const offset = this.bb!.__offset(this.bb_pos, 4);
        return offset ? (this.bb!.readInt8(this.bb_pos + offset) as EntityType) : EntityType.Player;
    }

    position(obj?: Position): Position | null {
        const offset = this.bb!.__offset(this.bb_pos, 6);
        return offset ? (obj || new Position()).__init(this.bb_pos + offset, this.bb!) : null;
    }

    name(): string | null;
    name(optionalEncoding: flatbuffers.Encoding): string | Uint8Array | null;
    name(optionalEncoding?: any): string | Uint8Array | null {
        const offset = this.bb!.__offset(this.bb_pos, 8);
        return offset ? this.bb!.__string(this.bb_pos + offset, optionalEncoding) : null;
    }

    related(index: number, obj?: Entity): Entity | null {
        const offset = this.bb!.__offset(this.bb_pos, 10);
        return offset ? (obj || new Entity()).__init(this.bb!.__indirect(this.bb!.__vector(this.bb_pos + offset) + index * 4), this.bb!) : null;
    }

    relatedLength(): number {
        const offset = this.bb!.__offset(this.bb_pos, 10);
        return offset ? this.bb!.__vector_len(this.bb_pos + offset) : 0;
    }

    static startEntity(builder: flatbuffers.Builder) {
        builder.startObject(4);
    }

    static addType(builder: flatbuffers.Builder, type: EntityType) {
        builder.addFieldInt8(0, type, EntityType.Player);
    }

    static addPosition(builder: flatbuffers.Builder, positionOffset: flatbuffers.Offset) {
        builder.addFieldStruct(1, positionOffset, 0);
    }

    static addName(builder: flatbuffers.Builder, nameOffset: flatbuffers.Offset) {
        builder.addFieldOffset(2, nameOffset, 0);
    }

    static addRelated(builder: flatbuffers.Builder, relatedOffset: flatbuffers.Offset) {
        builder.addFieldOffset(3, relatedOffset, 0);
    }

    static createRelatedVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset {
        builder.startVector(4, data.length, 4);
        for (let i = data.length - 1; i >= 0; i--) {
            builder.addOffset(data[i]!);
        }
        return builder.endVector();
    }

    static endEntity(builder: flatbuffers.Builder): flatbuffers.Offset {
        const offset = builder.endObject();
        return offset;
    }

    static finishEntityBuffer(builder: flatbuffers.Builder, offset: flatbuffers.Offset) {
        builder.finish(offset);
    }
}
