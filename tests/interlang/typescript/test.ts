import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { BlitzBackend, Entity, EntityType, type EntityBuilder, type EntityViewer } from "./schema.ts";

type JsonPosition = { x: number; y: number; z: number };

interface JsonEntity {
    type: keyof typeof EntityType;
    name: string;
    aliases: string[];
    numbers: number[][][];
    position: "None" | "NoPosition" | { Position: JsonPosition } | { TuplePosition: [number, number, number] } | { InlinePosition: JsonPosition };
    related: JsonEntity[];
}

function getDataPath(): string {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/general");
}

function readJsonEntity(dataPath: string): JsonEntity {
    return JSON.parse(fs.readFileSync(path.join(dataPath, "data.json"), "utf8"));
}

/** Writes the entity using the builder API. */
function writeEntity(from: JsonEntity, builder: EntityBuilder) {
    builder.set_type(EntityType[from.type]);
    builder.insert_name(from.name);
    builder.copy_from_aliases(from.aliases);
    builder.copy_from_numbers(from.numbers);

    const position = from.position;
    if (position === "None") {
        builder.position().clear();
    } else if (position === "NoPosition") {
        builder.position().make_NoPosition();
    } else if ("Position" in position) {
        const pos = builder.position().make_Position()._0();
        pos.set_x(position.Position.x);
        pos.set_y(position.Position.y);
        pos.set_z(position.Position.z);
    } else if ("TuplePosition" in position) {
        const pos = builder.position().make_TuplePosition();
        pos.set_0(position.TuplePosition[0]);
        pos.set_1(position.TuplePosition[1]);
        pos.set_2(position.TuplePosition[2]);
    } else {
        const pos = builder.position().make_InlinePosition();
        pos.set_x(position.InlinePosition.x);
        pos.set_y(position.InlinePosition.y);
        pos.set_z(position.InlinePosition.z);
    }

    if (from.related.length === 0) {
        return;
    }

    const related = builder.insert_related(from.related.length);
    related.forEach((to, idx) => writeEntity(from.related[idx], to));
}

/** Converts the JSON entity into the raw generated type. */
function toRawEntity(from: JsonEntity): Entity {
    const position = from.position;
    let rawPosition: Entity["position"];
    if (position === "None") {
        rawPosition = { tag: "_None" };
    } else if (position === "NoPosition") {
        rawPosition = { tag: "NoPosition", value: {} };
    } else if ("Position" in position) {
        rawPosition = { tag: "Position", value: { _0: position.Position } };
    } else if ("TuplePosition" in position) {
        const [x, y, z] = position.TuplePosition;
        rawPosition = { tag: "TuplePosition", value: { _0: x, _1: y, _2: z } };
    } else {
        rawPosition = { tag: "InlinePosition", value: position.InlinePosition };
    }

    return {
        type: EntityType[from.type],
        name: from.name,
        aliases: from.aliases,
        numbers: from.numbers,
        position: rawPosition,
        related: from.related.map(toRawEntity),
    };
}

function buildEntity(data: JsonEntity): Uint8Array {
    const backend = new BlitzBackend(16);
    writeEntity(data, Entity.newOn(backend));
    return backend.build();
}

function generate(dataPath: string) {
    const data = readJsonEntity(dataPath);
    const outPath = path.join(dataPath, "ts.data");
    fs.writeFileSync(outPath, buildEntity(data));
    console.log(`Generated ${outPath}`);
}

function compare(original: unknown, encoded: unknown, at: string): string | undefined {
    if (typeof original !== typeof encoded) {
        return `${at}: types differ. Original: ${JSON.stringify(original)} -- Encoded: ${JSON.stringify(encoded)}`;
    }
    if (Array.isArray(original) && Array.isArray(encoded)) {
        if (original.length !== encoded.length) {
            return `${at}: lengths differ. Original: ${original.length} -- Encoded: ${encoded.length}`;
        }
        for (let i = 0; i < original.length; i++) {
            const err = compare(original[i], encoded[i], `${at}[${i}]`);
            if (err !== undefined) return err;
        }
        return undefined;
    }
    if (typeof original === "object" && original !== null && encoded !== null) {
        const keys = new Set([...Object.keys(original), ...Object.keys(encoded as object)]);
        for (const key of keys) {
            const err = compare((original as any)[key], (encoded as any)[key], `${at}.${key}`);
            if (err !== undefined) return err;
        }
        return undefined;
    }
    if (original !== encoded) {
        return `${at}: values differ. Original: ${JSON.stringify(original)} -- Encoded: ${JSON.stringify(encoded)}`;
    }
    return undefined;
}

function compareViewers(original: EntityViewer, encoded: EntityViewer, at: string): string | undefined {
    // Exercise the viewer API directly, in addition to comparing the raw conversions.
    if (original.get_type() !== encoded.get_type()) return `${at}: types differ`;
    if (original.get_name() !== encoded.get_name()) return `${at}: names differ`;
    if (original.get_position().get_tag() !== encoded.get_position().get_tag()) return `${at}: position tags differ`;
    const orgAliases = original.get_aliases().toArray();
    const encAliases = [...encoded.get_aliases()];
    const err = compare(orgAliases, encAliases, `${at}.aliases`);
    if (err !== undefined) return err;
    const orgRelated = original.get_related();
    const encRelated = encoded.get_related();
    if (orgRelated.length !== encRelated.length) return `${at}: related lengths differ`;
    for (let i = 0; i < orgRelated.length; i++) {
        const err = compareViewers(orgRelated.get(i), encRelated.get(i), `${at}.related[${i}]`);
        if (err !== undefined) return err;
    }
    return compare(original.to_raw(), encoded.to_raw(), at);
}

function check(dataPath: string): boolean {
    const data = readJsonEntity(dataPath);
    const expectedRaw = toRawEntity(data);

    // Builder API and raw encoding must agree
    const built = buildEntity(data);
    const encoded = Entity.encode(expectedRaw);
    const original = Entity.view(built);
    let err = compare(expectedRaw, original.to_raw(), "builder");
    if (err !== undefined) {
        console.error(`Builder output does not match the JSON data:\n${err}`);
        return false;
    }
    err = compare(expectedRaw, Entity.decode(encoded), "encode");
    if (err !== undefined) {
        console.error(`Encoded output does not match the JSON data:\n${err}`);
        return false;
    }
    if (encoded.length !== Entity.size + Entity.extra(expectedRaw)) {
        console.error(`Encoded size ${encoded.length} does not match the calculated size.`);
        return false;
    }

    let ok = true;
    for (const file of fs.readdirSync(dataPath)) {
        if (path.extname(file) !== ".data") continue;
        const filePath = path.join(dataPath, file);
        let viewer: EntityViewer;
        try {
            viewer = Entity.view(fs.readFileSync(filePath));
        } catch (e) {
            console.error(`Invalid entity in ${filePath}: ${(e as Error).message}`);
            ok = false;
            continue;
        }
        const err = compareViewers(original, viewer, "entity");
        if (err !== undefined) {
            console.error(`Data file ${filePath} does not match:\n${err}`);
            ok = false;
            continue;
        }
        console.log(`Checked ${filePath}`);
    }
    return ok;
}

function main() {
    const [mode, ...paths] = process.argv.slice(2);
    const dataPaths = paths.length > 0 ? paths : [getDataPath()];
    switch (mode ?? "g") {
        case "g":
            dataPaths.forEach(generate);
            break;
        case "c":
            if (!dataPaths.map(check).every((v) => v)) {
                process.exit(1);
            }
            break;
        default:
            throw new Error(`Unexpected argument: ${mode}`);
    }
}

main();
