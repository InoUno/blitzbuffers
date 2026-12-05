import { BENCH_DATA, expectedSum } from "./data.ts";
import { blitzbuffersBuilderBench, blitzbuffersRawBench, flatbuffersBench, jsonBytesBench, jsonStringBench, protobufBench, type Bench } from "./benches.ts";

const QUICK = process.argv.includes("--quick");
const SAMPLES = QUICK ? 3 : 9;
const SAMPLE_TARGET_NS = (QUICK ? 50 : 250) * 1_000_000;

// Results are accumulated here so the work cannot be optimized away.
let sink = 0;

function time(fn: () => number, iterations: number): number {
    const start = process.hrtime.bigint();
    for (let i = 0; i < iterations; i++) {
        sink += fn();
    }
    return Number(process.hrtime.bigint() - start);
}

/** Returns the median time per call in nanoseconds. */
function measure(fn: () => number): number {
    // Warm up and find an iteration count that fills a sample
    let iterations = 1_000;
    let elapsed = time(fn, iterations);
    while (elapsed < SAMPLE_TARGET_NS / 4) {
        iterations *= 2;
        elapsed = time(fn, iterations);
    }
    iterations = Math.max(1, Math.round((iterations * SAMPLE_TARGET_NS) / elapsed));

    const samples: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
        samples.push(time(fn, iterations) / iterations);
    }
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)];
}

type Row = { name: string; size: number; encode: number; decode?: number; decodeUnchecked?: number; roundtrip: number };

function run(bench: Bench<any>): Row {
    const data = BENCH_DATA;
    const encoded = bench.encode(data);
    const expected = expectedSum(data);

    // Verify that the decoders produce the correct result before timing them
    for (const [label, decode] of [
        ["decode", bench.decode],
        ["decodeUnchecked", bench.decodeUnchecked],
    ] as const) {
        if (decode !== undefined) {
            const sum = decode(encoded);
            if (sum !== expected) {
                throw new Error(`${bench.name} ${label} produced ${sum}, expected ${expected}`);
            }
        }
    }

    const size = bench.size(encoded);
    const encode = measure(() => bench.size(bench.encode(data)));
    const decode = bench.decode && measure(() => bench.decode!(encoded));
    const decodeUnchecked = bench.decodeUnchecked && measure(() => bench.decodeUnchecked!(encoded));
    const decodeFn = bench.decode ?? bench.decodeUnchecked!;
    const roundtrip = measure(() => decodeFn(bench.encode(data)));

    return { name: bench.name, size, encode, decode, decodeUnchecked, roundtrip };
}

function fmt(ns: number | undefined): string {
    if (ns === undefined) return "-";
    return ns >= 1000 ? `${(ns / 1000).toFixed(2)} µs` : `${ns.toFixed(1)} ns`;
}

function main() {
    const benches: Bench<any>[] = [blitzbuffersBuilderBench(), blitzbuffersRawBench(), flatbuffersBench(), protobufBench(), jsonStringBench(), jsonBytesBench()];

    console.log(`Node ${process.version} (${process.platform}-${process.arch})${QUICK ? " [quick]" : ""}\n`);
    const rows: Row[] = [];
    for (const bench of benches) {
        process.stderr.write(`Running ${bench.name}...\n`);
        rows.push(run(bench));
    }

    console.log("| Setup | Size | Serialization | Deserialization/Usage (checked) | Deserialization/Usage (unchecked) | Roundtrip |");
    console.log("|-|-|-|-|-|-|");
    for (const row of rows) {
        console.log(`| ${row.name} | ${row.size} B | ${fmt(row.encode)} | ${fmt(row.decode)} | ${fmt(row.decodeUnchecked)} | ${fmt(row.roundtrip)} |`);
    }

    if (sink === 0) {
        console.log("(unreachable)");
    }
}

main();
