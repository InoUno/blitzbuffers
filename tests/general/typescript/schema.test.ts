import { test } from "node:test";
import * as assert from "node:assert/strict";

import { BlitzBackend, Entity, EntityType, PositionEnum, PositionEnumTag } from "./schema.ts";
import { AllTypes, Shape, type AllTypes as AllTypesRaw } from "./all_types.ts";

test("raw encoding has the expected layout", () => {
    const buffer = Entity.encode({
        id: 123,
        type: EntityType.Enemy,
        position: { tag: "Position", value: { _0: { x: 1, y: 2, z: 3 } } },
    });

    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    assert.equal(buffer.length, Entity.size);
    assert.equal(view.getUint32(0, true), 123);
    assert.equal(view.getUint8(4), EntityType.Enemy);
    assert.equal(view.getUint8(5), PositionEnumTag.Position);
    assert.equal(view.getFloat32(6, true), 1);
    assert.equal(view.getFloat32(10, true), 2);
    assert.equal(view.getFloat32(14, true), 3);
});

test("builder and raw encoding produce the same bytes", () => {
    const backend = new BlitzBackend();
    const builder = Entity.newOn(backend);
    builder.set_id(123);
    builder.set_type(EntityType.Enemy);
    const pos = builder.position().make_TuplePosition();
    pos.set_0(4);
    pos.set_1(5);
    pos.set_2(6);

    const encoded = Entity.encode({
        id: 123,
        type: EntityType.Enemy,
        position: { tag: "TuplePosition", value: { _0: 4, _1: 5, _2: 6 } },
    });
    assert.deepEqual(backend.build(), encoded);
});

test("tagged union viewer", () => {
    const viewer = Entity.view(
        Entity.encode({ id: 1, type: EntityType.Player, position: { tag: "InlinePosition", value: { x: 7, y: 8, z: 9 } } }),
    );
    const position = viewer.get_position();
    assert.equal(position.get_tag(), PositionEnumTag.InlinePosition);
    assert.ok(position.is_InlinePosition());
    assert.equal(position.as_Position(), undefined);
    assert.equal(position.as_InlinePosition()?.get_z(), 9);

    const variant = position.get_variant();
    assert.equal(variant.tag, "InlinePosition");
    if (variant.tag === "InlinePosition") {
        assert.equal(variant.value.get_x(), 7);
    }

    const none = Entity.view(Entity.encode({ id: 1, type: EntityType.Player, position: { tag: "_None" } }));
    assert.deepEqual(none.get_position().to_raw(), { tag: "_None" });
    assert.deepEqual(PositionEnum.decode(PositionEnum.encode({ tag: "NoPosition" })), { tag: "NoPosition", value: {} });
});

const ALL_TYPES: AllTypesRaw = {
    flag: true,
    a_u8: 255,
    a_u16: 65535,
    a_u32: 4294967295,
    a_u64: 18446744073709551615n,
    a_u128: (1n << 128n) - 1n,
    a_i8: -128,
    a_i16: -32768,
    a_i32: -2147483648,
    a_i64: -9223372036854775808n,
    a_i128: -(1n << 127n),
    a_f32: 1.5,
    a_f64: Math.PI,
    text: "Blåbærgrød 🦀 — ünïcødé",
    texts: ["", "a", "ascii only", "x".repeat(100), "日本語", "mixed ascii and ñ"],
    flags: [true, false, true],
    big_numbers: [0n, -1n, 1n << 62n],
    shape: { tag: "Labelled", value: { label: "triangle", points: [{ x: 0, y: 0 }, { x: -1, y: 2 }, { x: 3, y: -4 }] } },
    shapes: [{ tag: "Empty", value: {} }, { tag: "Circle", value: { _0: 2.5 } }, { tag: "_None" }, { tag: "Labelled", value: { label: "", points: [] } }],
};

test("all types roundtrip through raw encoding", () => {
    const encoded = AllTypes.encode(ALL_TYPES);
    assert.equal(encoded.length, AllTypes.size + AllTypes.extra(ALL_TYPES));
    assert.deepEqual(AllTypes.decode(encoded), ALL_TYPES);
});

test("all types roundtrip through builders", () => {
    const backend = new BlitzBackend(8); // Small, to force the backend to grow
    const b = AllTypes.newOn(backend);
    b.set_flag(ALL_TYPES.flag);
    b.set_a_u8(ALL_TYPES.a_u8);
    b.set_a_u16(ALL_TYPES.a_u16);
    b.set_a_u32(ALL_TYPES.a_u32);
    b.set_a_u64(ALL_TYPES.a_u64);
    b.set_a_u128(ALL_TYPES.a_u128);
    b.set_a_i8(ALL_TYPES.a_i8);
    b.set_a_i16(ALL_TYPES.a_i16);
    b.set_a_i32(ALL_TYPES.a_i32);
    b.set_a_i64(ALL_TYPES.a_i64);
    b.set_a_i128(ALL_TYPES.a_i128);
    b.set_a_f32(ALL_TYPES.a_f32);
    b.set_a_f64(ALL_TYPES.a_f64);
    b.insert_text(ALL_TYPES.text);

    const texts = b.insert_texts(ALL_TYPES.texts.length);
    ALL_TYPES.texts.forEach((text, i) => texts.set(i, text));

    b.copy_from_flags(ALL_TYPES.flags);
    b.ptr_big_numbers().copy_from(ALL_TYPES.big_numbers);

    const labelled = b.shape().make_Labelled();
    labelled.insert_label("triangle");
    const points = labelled.insert_points(3);
    points.get(0).copy_from({ x: 0, y: 0 });
    points.get(1).set_x(-1);
    points.get(1).set_y(2);
    points.set(2, { x: 3, y: -4 });

    const shapes = b.insert_shapes(4);
    shapes.get(0).make_Empty();
    shapes.get(1).make_Circle().set_0(2.5);
    shapes.get(2).clear();
    shapes.get(3).copy_from({ tag: "Labelled", value: { label: "", points: [] } });

    const built = backend.build();
    assert.deepEqual(AllTypes.decode(built), ALL_TYPES);
    assert.deepEqual(built, AllTypes.encode(ALL_TYPES));
});

test("all types can be read through viewers", () => {
    const v = AllTypes.view(AllTypes.encode(ALL_TYPES));
    assert.equal(v.get_a_i8(), -128);
    assert.equal(v.get_a_u128(), ALL_TYPES.a_u128);
    assert.equal(v.get_a_f64(), Math.PI);
    assert.equal(v.get_text(), ALL_TYPES.text);
    assert.deepEqual(v.get_text_bytes(), new TextEncoder().encode(ALL_TYPES.text));
    assert.deepEqual([...v.get_texts()], ALL_TYPES.texts);
    assert.deepEqual(v.get_flags().toArray(), ALL_TYPES.flags);
    assert.equal(v.get_big_numbers().get(2), 1n << 62n);
    assert.throws(() => v.get_big_numbers().get(3), RangeError);

    const labelled = v.get_shape().as_Labelled()!;
    assert.equal(labelled.get_label(), "triangle");
    assert.deepEqual(
        labelled.get_points().map((p) => [p.get_x(), p.get_y()]),
        [
            [0, 0],
            [-1, 2],
            [3, -4],
        ],
    );
    assert.deepEqual(
        v.get_shapes().map((s) => s.get_tag()),
        [1, 2, 0, 3],
    );
    assert.equal(Shape.size, 1 + 8); // tag + largest variant (8 bytes, f64 or string offset + vector offset)
});

test("invalid buffers are rejected by view, but not by viewUnchecked", () => {
    const encoded = AllTypes.encode(ALL_TYPES);

    assert.throws(() => AllTypes.view(encoded.subarray(0, AllTypes.size - 1)), /Expected buffer to be minimum/);
    // Cutting off the end removes null-terminators and vector contents
    assert.throws(() => AllTypes.view(encoded.subarray(0, encoded.length - 1)));

    // Unknown tag in the tagged union field
    const badTag = encoded.slice();
    const shapeOffset = AllTypes.size - 4 - Shape.size;
    badTag[shapeOffset] = 42;
    assert.throws(() => AllTypes.view(badTag), /\[shape\] \[Shape\] Unknown tag 42/);
    assert.equal(AllTypes.viewUnchecked(badTag).get_shape().get_tag(), 42);

    // String offset pointing outside of the buffer
    const badString = encoded.slice();
    const textOffset = 1 + 1 + 2 + 4 + 8 + 16 + 1 + 2 + 4 + 8 + 16 + 4 + 8;
    new DataView(badString.buffer).setUint32(textOffset, 1_000_000, true);
    assert.throws(() => AllTypes.view(badString), /\[text\] String offset is outside of the buffer/);
});

test("backend can be cleared and reused", () => {
    const backend = new BlitzBackend(16);
    for (let i = 0; i < 3; i++) {
        backend.clear();
        Entity.copyOnto(backend, { id: i, type: EntityType.Neutral, position: { tag: "_None" } });
        assert.deepEqual(Entity.decode(backend.buildView()), { id: i, type: EntityType.Neutral, position: { tag: "_None" } });
    }
});
