// Same data as the Rust and C++ benchmarks.

export interface BenchPosition {
    x: number;
    y: number;
    z: number;
}

export interface BenchEntity {
    /** 0 = Player, 1 = Enemy, 2 = Neutral */
    type: 0 | 1 | 2;
    position: BenchPosition;
    name: string;
    related: BenchEntity[];
}

function rabbit(name: string): BenchEntity {
    return { type: 2, position: { x: 4, y: 8, z: 16 }, name, related: [] };
}

export const BENCH_DATA: BenchEntity = {
    type: 0,
    position: { x: 1, y: 2, z: 3 },
    name: "Player",
    related: [rabbit("Rabbit1"), rabbit("Rabbit2"), rabbit("Rabbit3"), rabbit("Rabbit4"), rabbit("RabbitRabbitRabbitRabbit")],
};

/** The sum every decoder has to produce from the bench data, so it is verified that all fields were read. */
export function expectedSum(entity: BenchEntity): number {
    let sum = entity.type + entity.name.length + Math.trunc(entity.position.x) + Math.trunc(entity.position.y) + Math.trunc(entity.position.z);
    for (const related of entity.related) {
        sum += related.type + related.name.length + Math.trunc(related.position.x) + Math.trunc(related.position.y) + Math.trunc(related.position.z);
    }
    return sum;
}
