// region: blitzbuffers runtime

const BLITZ_TEXT_ENCODER = new TextEncoder();
const BLITZ_TEXT_DECODER = new TextDecoder();

/**
 * Describes how a type is laid out in a blitzbuffer and how to read, write and verify it.
 * Every generated struct, tagged union and enum has a matching type description.
 */
export interface BlitzType<Raw, View = Raw, Builder = void> {
    /** Fixed number of bytes the type occupies inline. */
    readonly size: number;
    /** Creates a view of the value at the given position. */
    read(r: BlitzReader, pos: number): View;
    /** Creates a builder for the value at the given (already allocated) position. */
    builder(b: BlitzBackend, pos: number): Builder;
    /** Writes a raw value into the (already allocated) position. */
    write(b: BlitzBackend, pos: number, value: Raw): void;
    /** Amount of bytes needed outside the inline part of the value (strings, vectors). */
    extra(value: Raw): number;
    /** Verifies the value at the given position. Returns an error message if invalid. */
    check(r: BlitzReader, pos: number): string | undefined;
    /** Converts a view into a raw value. */
    toRaw(view: View): Raw;
}

/** Type description with root-level helpers, generated for each struct and tagged union. */
export interface BlitzRootType<Raw, View, Builder> extends BlitzType<Raw, View, Builder> {
    /** Allocates a new instance in the backend and returns a builder for it. */
    newOn(backend: BlitzBackend): Builder;
    /** Copies a raw value into a new instance in the backend. */
    copyOnto(backend: BlitzBackend, value: Raw): void;
    /** Encodes a raw value into an exactly sized buffer. */
    encode(value: Raw): Uint8Array;
    /** Decodes a buffer into a raw value, after checking that it is valid. */
    decode(data: Uint8Array | ArrayBuffer): Raw;
    /** Checks that the buffer is valid, and returns a view of it. Throws if invalid. */
    view(data: Uint8Array | ArrayBuffer): View;
    /** Returns a view of the buffer without checking its validity. */
    viewUnchecked(data: Uint8Array | ArrayBuffer): View;
}

// region: Backend

/** Expandable buffer that blitzbuffers are built into. */
export class BlitzBackend {
    bytes: Uint8Array;
    view: DataView;
    size: number;

    constructor(initialCapacity: number = 1024) {
        this.bytes = new Uint8Array(initialCapacity > 8 ? initialCapacity : 8);
        this.view = new DataView(this.bytes.buffer);
        this.size = 0;
    }

    /** Allocates `n` zeroed bytes and returns the position of them. */
    alloc(n: number): number {
        const offset = this.size;
        const end = offset + n;
        if (end > this.bytes.length) {
            this._grow(end);
        }
        this.size = end;
        return offset;
    }

    /** Adds a null-terminated UTF-8 string and returns the position of it. */
    addString(s: string): number {
        const len = s.length;
        const offset = this.size;
        // Worst case is 3 bytes per UTF-16 code unit, plus the null-terminator
        const maxEnd = offset + len * 3 + 1;
        if (maxEnd > this.bytes.length) {
            this._grow(maxEnd);
        }
        const bytes = this.bytes;
        let pos = offset;
        let i = 0;
        for (; i < len; i++) {
            const c = s.charCodeAt(i);
            if (c >= 0x80) {
                break;
            }
            bytes[pos++] = c;
        }
        if (i < len) {
            pos += BLITZ_TEXT_ENCODER.encodeInto(i === 0 ? s : s.substring(i), bytes.subarray(pos)).written;
        }
        // Unused bytes are always zero, so the null-terminator is already in place.
        this.size = pos + 1;
        return offset;
    }

    /** Adds raw bytes as a null-terminated string and returns the position of them. */
    addStringBytes(v: Uint8Array): number {
        const offset = this.alloc(v.length + 1);
        this.bytes.set(v, offset);
        return offset;
    }

    /** Resets the backend, so it can be reused for building a new buffer. */
    clear(): void {
        this.bytes.fill(0, 0, this.size);
        this.size = 0;
    }

    /** Returns a copy of the built buffer. */
    build(): Uint8Array {
        return this.bytes.slice(0, this.size);
    }

    /** Returns a view of the built buffer without copying. It is only valid until the backend is changed. */
    buildView(): Uint8Array {
        return this.bytes.subarray(0, this.size);
    }

    _grow(minCapacity: number): void {
        let capacity = this.bytes.length * 2;
        while (capacity < minCapacity) {
            capacity *= 2;
        }
        const bytes = new Uint8Array(capacity);
        bytes.set(this.bytes.subarray(0, this.size));
        this.bytes = bytes;
        this.view = new DataView(bytes.buffer);
    }
}

// endregion: Backend

// region: Reading

const BLITZ_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
// Scratch memory used to reinterpret integer bits as floats, which is faster than creating a DataView for every reader.
const BLITZ_SCRATCH_F64 = new Float64Array(1);
const BLITZ_SCRATCH_F32 = new Float32Array(BLITZ_SCRATCH_F64.buffer, 0, 1);
const BLITZ_SCRATCH_I32 = new Int32Array(BLITZ_SCRATCH_F64.buffer);
const blitzFromCharCode = String.fromCharCode;

/** Reads little-endian values from a buffer. */
export class BlitzReader {
    readonly bytes: Uint8Array;
    _view: DataView | undefined;

    constructor(data: Uint8Array | ArrayBuffer) {
        this.bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        this._view = undefined;
    }

    /** DataView of the buffer. It is created lazily, since creating it is relatively expensive. */
    get view(): DataView {
        return (this._view ??= new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength));
    }

    u8(p: number): number {
        return this.bytes[p];
    }

    i8(p: number): number {
        return (this.bytes[p] << 24) >> 24;
    }

    u16(p: number): number {
        const b = this.bytes;
        return b[p] | (b[p + 1] << 8);
    }

    i16(p: number): number {
        const b = this.bytes;
        return ((b[p] | (b[p + 1] << 8)) << 16) >> 16;
    }

    u32(p: number): number {
        const b = this.bytes;
        return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
    }

    i32(p: number): number {
        const b = this.bytes;
        return b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24);
    }

    f32(p: number): number {
        if (!BLITZ_LITTLE_ENDIAN) {
            return this.view.getFloat32(p, true);
        }
        const b = this.bytes;
        BLITZ_SCRATCH_I32[0] = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24);
        return BLITZ_SCRATCH_F32[0];
    }

    f64(p: number): number {
        if (!BLITZ_LITTLE_ENDIAN) {
            return this.view.getFloat64(p, true);
        }
        const b = this.bytes;
        BLITZ_SCRATCH_I32[0] = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24);
        BLITZ_SCRATCH_I32[1] = b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24);
        return BLITZ_SCRATCH_F64[0];
    }
}

/** Decodes a short ASCII string. Calling `String.fromCharCode` with explicit arguments is much faster than the alternatives for short strings. */
function blitzShortAscii(b: Uint8Array, s: number, len: number): string {
    const fcc = blitzFromCharCode;
    if (len < 4) {
        if (len === 0) return "";
        if (len === 1) return fcc(b[s]);
        if (len === 2) return fcc(b[s], b[s + 1]);
        return fcc(b[s], b[s + 1], b[s + 2]);
    }
    if (len < 8) {
        const b0 = b[s], b1 = b[s + 1], b2 = b[s + 2], b3 = b[s + 3];
        if (len === 4) return fcc(b0, b1, b2, b3);
        if (len === 5) return fcc(b0, b1, b2, b3, b[s + 4]);
        if (len === 6) return fcc(b0, b1, b2, b3, b[s + 4], b[s + 5]);
        return fcc(b0, b1, b2, b3, b[s + 4], b[s + 5], b[s + 6]);
    }
    const head = fcc(b[s], b[s + 1], b[s + 2], b[s + 3], b[s + 4], b[s + 5], b[s + 6], b[s + 7]);
    return len === 8 ? head : head + blitzShortAscii(b, s + 8, len - 8);
}

/** Reads the string referenced by the string offset at the given position. */
export function blitzReadString(r: BlitzReader, pos: number): string {
    const rel = r.u32(pos);
    if (rel === 0) {
        return "";
    }
    const bytes = r.bytes;
    const start = pos + rel;
    const n = bytes.length;
    let end = start;
    let high = 0;
    let c = 0;
    while (end < n && (c = bytes[end]) !== 0) {
        high |= c;
        end++;
    }
    const len = end - start;
    if (high < 0x80 && len <= 32) {
        return blitzShortAscii(bytes, start, len);
    }
    return BLITZ_TEXT_DECODER.decode(bytes.subarray(start, end));
}

/** Reads the raw bytes of the string referenced by the string offset at the given position. */
export function blitzReadStringBytes(r: BlitzReader, pos: number): Uint8Array {
    const rel = r.u32(pos);
    const bytes = r.bytes;
    if (rel === 0) {
        return bytes.subarray(0, 0);
    }
    const start = pos + rel;
    const end = bytes.indexOf(0, start);
    return bytes.subarray(start, end < 0 ? bytes.length : end);
}

export function blitzUtf8Length(s: string): number {
    const len = s.length;
    let size = len;
    for (let i = 0; i < len; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80) {
            continue;
        } else if (c < 0x800) {
            size += 1;
        } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < len) {
            const next = s.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                // Surrogate pair: 4 bytes for 2 code units
                size += 2;
                i++;
            } else {
                size += 2;
            }
        } else {
            size += 2;
        }
    }
    return size;
}

// endregion: Reading

// region: Primitive types

function blitzNoBuilder(): void {
    throw new Error("Primitive values have no builder, set them directly instead.");
}

function blitzZero(): number {
    return 0;
}

function blitzOk(): undefined {
    return undefined;
}

function blitzIdentity<T>(v: T): T {
    return v;
}

function blitzPrimitive<T>(size: number, read: (r: BlitzReader, pos: number) => T, write: (b: BlitzBackend, pos: number, v: T) => void): BlitzType<T, T, void> {
    return {
        size,
        read,
        write,
        builder: blitzNoBuilder,
        extra: blitzZero,
        check: blitzOk,
        toRaw: blitzIdentity,
    };
}

const BLITZ_U64_MASK = (1n << 64n) - 1n;

export const BlitzBool = blitzPrimitive<boolean>(1, (r, p) => r.u8(p) !== 0, (b, p, v) => b.view.setUint8(p, v ? 1 : 0));
export const BlitzU8 = blitzPrimitive<number>(1, (r, p) => r.u8(p), (b, p, v) => b.view.setUint8(p, v));
export const BlitzU16 = blitzPrimitive<number>(2, (r, p) => r.u16(p), (b, p, v) => b.view.setUint16(p, v, true));
export const BlitzU32 = blitzPrimitive<number>(4, (r, p) => r.u32(p), (b, p, v) => b.view.setUint32(p, v, true));
export const BlitzU64 = blitzPrimitive<bigint>(8, (r, p) => r.view.getBigUint64(p, true), (b, p, v) => b.view.setBigUint64(p, v, true));
export const BlitzU128 = blitzPrimitive<bigint>(
    16,
    (r, p) => r.view.getBigUint64(p, true) | (r.view.getBigUint64(p + 8, true) << 64n),
    (b, p, v) => {
        b.view.setBigUint64(p, v & BLITZ_U64_MASK, true);
        b.view.setBigUint64(p + 8, (v >> 64n) & BLITZ_U64_MASK, true);
    },
);
export const BlitzI8 = blitzPrimitive<number>(1, (r, p) => r.i8(p), (b, p, v) => b.view.setInt8(p, v));
export const BlitzI16 = blitzPrimitive<number>(2, (r, p) => r.i16(p), (b, p, v) => b.view.setInt16(p, v, true));
export const BlitzI32 = blitzPrimitive<number>(4, (r, p) => r.i32(p), (b, p, v) => b.view.setInt32(p, v, true));
export const BlitzI64 = blitzPrimitive<bigint>(8, (r, p) => r.view.getBigInt64(p, true), (b, p, v) => b.view.setBigInt64(p, v, true));
export const BlitzI128 = blitzPrimitive<bigint>(16, (r, p) => BigInt.asIntN(128, BlitzU128.read(r, p)), BlitzU128.write);
export const BlitzF32 = blitzPrimitive<number>(4, (r, p) => r.f32(p), (b, p, v) => b.view.setFloat32(p, v, true));
export const BlitzF64 = blitzPrimitive<number>(8, (r, p) => r.f64(p), (b, p, v) => b.view.setFloat64(p, v, true));

export function blitzEnumType<T extends number>(name: string, size: 1 | 2 | 4, count: number): BlitzType<T, T, void> {
    const read =
        size === 1
            ? (r: BlitzReader, p: number) => r.u8(p) as T
            : size === 2
              ? (r: BlitzReader, p: number) => r.u16(p) as T
              : (r: BlitzReader, p: number) => r.u32(p) as T;
    const write =
        size === 1
            ? (b: BlitzBackend, p: number, v: T) => b.view.setUint8(p, v)
            : size === 2
              ? (b: BlitzBackend, p: number, v: T) => b.view.setUint16(p, v, true)
              : (b: BlitzBackend, p: number, v: T) => b.view.setUint32(p, v, true);
    return {
        size,
        read,
        write,
        builder: blitzNoBuilder,
        extra: blitzZero,
        check: (r, p) => {
            const v = read(r, p);
            return v < count ? undefined : `[${name}] Unknown tag ${v}`;
        },
        toRaw: blitzIdentity,
    };
}

// endregion: Primitive types

// region: Strings

export const BlitzString: BlitzType<string, string, void> = {
    size: 4,
    read: blitzReadString,
    builder: blitzNoBuilder,
    write(b, p, v) {
        if (v.length === 0) {
            b.view.setUint32(p, 0, true);
            return;
        }
        const start = b.addString(v);
        b.view.setUint32(p, start - p, true);
    },
    extra(v) {
        return v.length === 0 ? 0 : blitzUtf8Length(v) + 1;
    },
    check(r, p) {
        const len = r.bytes.length;
        if (p + 4 > len) {
            return "Buffer too short to hold string offset.";
        }
        const rel = r.u32(p);
        if (rel === 0) {
            return undefined;
        }
        const start = p + rel;
        if (start >= len) {
            return "String offset is outside of the buffer.";
        }
        // A plain loop is faster than `indexOf` for the typically short strings
        const bytes = r.bytes;
        for (let i = start; i < len; i++) {
            if (bytes[i] === 0) {
                return undefined;
            }
        }
        return "Buffer too short to contain the string.";
    },
    toRaw: blitzIdentity,
};

/** Writes the string into the backend, and sets the string offset at the given position. */
export function blitzWriteString(b: BlitzBackend, p: number, v: string): void {
    BlitzString.write(b, p, v);
}

/** Writes the raw string bytes into the backend, and sets the string offset at the given position. */
export function blitzWriteStringBytes(b: BlitzBackend, p: number, v: Uint8Array): void {
    if (v.length === 0) {
        b.view.setUint32(p, 0, true);
        return;
    }
    const start = b.addStringBytes(v);
    b.view.setUint32(p, start - p, true);
}

// endregion: Strings

// region: Vectors

/** View of a vector inside a blitzbuffer. */
export class BlitzVector<T> implements Iterable<T> {
    readonly length: number;
    readonly _r: BlitzReader;
    readonly _s: number;
    readonly _t: BlitzType<any, T, any>;

    constructor(r: BlitzReader, pos: number, t: BlitzType<any, T, any>) {
        this._r = r;
        this._t = t;
        const rel = r.u32(pos);
        if (rel === 0) {
            this.length = 0;
            this._s = 0;
        } else {
            const start = pos + rel;
            this.length = r.u32(start);
            this._s = start + 4;
        }
    }

    get(index: number): T {
        if (index < 0 || index >= this.length) {
            throw new RangeError(`Index ${index} is out of bounds for vector of length ${this.length}.`);
        }
        return this._t.read(this._r, this._s + index * this._t.size);
    }

    forEach(fn: (value: T, index: number) => void): void {
        const t = this._t;
        const r = this._r;
        const size = t.size;
        let pos = this._s;
        for (let i = 0; i < this.length; i++) {
            fn(t.read(r, pos), i);
            pos += size;
        }
    }

    map<U>(fn: (value: T, index: number) => U): U[] {
        const t = this._t;
        const r = this._r;
        const size = t.size;
        const out = new Array<U>(this.length);
        let pos = this._s;
        for (let i = 0; i < this.length; i++) {
            out[i] = fn(t.read(r, pos), i);
            pos += size;
        }
        return out;
    }

    toArray(): T[] {
        return this.map(blitzIdentity);
    }

    [Symbol.iterator](): Iterator<T> {
        return new BlitzVectorIterator(this);
    }
}

class BlitzVectorIterator<T> implements Iterator<T> {
    private _v: BlitzVector<T>;
    private _i: number;
    private _p: number;

    constructor(v: BlitzVector<T>) {
        this._v = v;
        this._i = 0;
        this._p = v._s;
    }

    next(): IteratorResult<T> {
        const v = this._v;
        if (this._i >= v.length) {
            return { done: true, value: undefined };
        }
        const value = v._t.read(v._r, this._p);
        this._i++;
        this._p += v._t.size;
        return { done: false, value };
    }
}

/** Points to the vector offset of a field, from where a vector can be allocated. */
export class BlitzVectorPointer<Raw, View, Builder> {
    readonly _b: BlitzBackend;
    readonly _o: number;
    readonly _t: BlitzType<Raw, View, Builder>;

    constructor(b: BlitzBackend, pos: number, t: BlitzType<Raw, View, Builder>) {
        this._b = b;
        this._o = pos;
        this._t = t;
    }

    /** Allocates a vector of the given length, and returns a writer for its elements. */
    insert(length: number): BlitzVectorWriter<Raw, View, Builder> {
        return blitzInsertVector(this._b, this._o, length, this._t);
    }

    /** Copies all the raw values into a newly allocated vector. */
    copy_from(values: Raw[]): void {
        blitzWriteVector(this._b, this._o, this._t, values);
    }
}

/** Writer for the elements of an allocated vector. */
export class BlitzVectorWriter<Raw, View, Builder> implements Iterable<Builder> {
    readonly length: number;
    readonly _b: BlitzBackend;
    readonly _s: number;
    readonly _t: BlitzType<Raw, View, Builder>;

    constructor(b: BlitzBackend, start: number, length: number, t: BlitzType<Raw, View, Builder>) {
        this._b = b;
        this._s = start;
        this.length = length;
        this._t = t;
    }

    /** Gets a builder for the element at the given index. */
    get(index: number): Builder {
        if (index < 0 || index >= this.length) {
            throw new RangeError(`Index ${index} is out of bounds for vector of length ${this.length}.`);
        }
        return this._t.builder(this._b, this._s + index * this._t.size);
    }

    /** Sets the element at the given index to the raw value. */
    set(index: number, value: Raw): void {
        if (index < 0 || index >= this.length) {
            throw new RangeError(`Index ${index} is out of bounds for vector of length ${this.length}.`);
        }
        this._t.write(this._b, this._s + index * this._t.size, value);
    }

    /** Calls the function with a builder for each element. */
    forEach(fn: (builder: Builder, index: number) => void): void {
        const t = this._t;
        const b = this._b;
        const size = t.size;
        let pos = this._s;
        for (let i = 0; i < this.length; i++) {
            fn(t.builder(b, pos), i);
            pos += size;
        }
    }

    [Symbol.iterator](): Iterator<Builder> {
        let index = 0;
        let pos = this._s;
        const t = this._t;
        const b = this._b;
        const length = this.length;
        return {
            next(): IteratorResult<Builder> {
                if (index >= length) {
                    return { done: true, value: undefined };
                }
                const value = t.builder(b, pos);
                index++;
                pos += t.size;
                return { done: false, value };
            },
        };
    }
}

/** Allocates a vector, sets the vector offset at the given position and returns a writer for its elements. */
export function blitzInsertVector<Raw, View, Builder>(b: BlitzBackend, p: number, length: number, t: BlitzType<Raw, View, Builder>): BlitzVectorWriter<Raw, View, Builder> {
    if (length === 0) {
        b.view.setUint32(p, 0, true);
        return new BlitzVectorWriter(b, 0, 0, t);
    }
    const start = b.alloc(4 + length * t.size);
    const view = b.view;
    view.setUint32(p, start - p, true);
    view.setUint32(start, length, true);
    return new BlitzVectorWriter(b, start + 4, length, t);
}

/** Allocates a vector with the given values, and sets the vector offset at the given position. */
export function blitzWriteVector<Raw>(b: BlitzBackend, p: number, t: BlitzType<Raw, any, any>, values: Raw[]): void {
    const length = values.length;
    if (length === 0) {
        b.view.setUint32(p, 0, true);
        return;
    }
    const size = t.size;
    const start = b.alloc(4 + length * size);
    const view = b.view;
    view.setUint32(p, start - p, true);
    view.setUint32(start, length, true);
    let pos = start + 4;
    for (let i = 0; i < length; i++) {
        t.write(b, pos, values[i]);
        pos += size;
    }
}

export function blitzCheckVector(r: BlitzReader, p: number, t: BlitzType<any, any, any>): string | undefined {
    const len = r.bytes.length;
    if (p + 4 > len) {
        return "Expected buffer to be big enough to contain offset to vector";
    }
    const rel = r.u32(p);
    if (rel === 0) {
        return undefined;
    }
    const start = p + rel;
    if (start + 4 > len) {
        return `Expected buffer to be minimum ${start + 4} bytes, but it was only ${len} bytes.`;
    }
    const count = r.u32(start);
    const size = t.size;
    const entriesSize = count * size;
    if (start + 4 + entriesSize > len) {
        return `Expected vector to contain ${count} entries (${entriesSize} bytes), but it can only contain ${len - start - 4} bytes.`;
    }
    let pos = start + 4;
    for (let i = 0; i < count; i++) {
        const err = t.check(r, pos);
        if (err !== undefined) {
            return `[index ${i}] ${err}`;
        }
        pos += size;
    }
    return undefined;
}

export function blitzVectorType<Raw, View, Builder>(t: BlitzType<Raw, View, Builder>): BlitzType<Raw[], BlitzVector<View>, BlitzVectorPointer<Raw, View, Builder>> {
    return {
        size: 4,
        read: (r, p) => new BlitzVector(r, p, t),
        builder: (b, p) => new BlitzVectorPointer(b, p, t),
        write: (b, p, v) => blitzWriteVector(b, p, t, v),
        extra(v) {
            const length = v.length;
            if (length === 0) {
                return 0;
            }
            let size = 4 + length * t.size;
            for (let i = 0; i < length; i++) {
                size += t.extra(v[i]);
            }
            return size;
        },
        check: (r, p) => blitzCheckVector(r, p, t),
        toRaw: (v) => v.map((e) => t.toRaw(e)),
    };
}

// endregion: Vectors

// region: Root helpers

export function blitzNewOn<Builder>(t: BlitzType<any, any, Builder>, backend: BlitzBackend): Builder {
    return t.builder(backend, backend.alloc(t.size));
}

export function blitzCopyOnto<Raw>(t: BlitzType<Raw, any, any>, backend: BlitzBackend, value: Raw): void {
    t.write(backend, backend.alloc(t.size), value);
}

// Reused by `blitzEncode`, since allocating a new backend (and its DataView) for every call is relatively expensive.
let BLITZ_ENCODE_BACKEND: BlitzBackend | undefined;
const BLITZ_ENCODE_BACKEND_MAX_CAPACITY = 1 << 20;

/** Encodes the raw value into a new, exactly sized buffer. */
export function blitzEncode<Raw>(t: BlitzType<Raw, any, any>, value: Raw): Uint8Array {
    const backend = (BLITZ_ENCODE_BACKEND ??= new BlitzBackend(4096));
    // Cleared before use as well, in case a previous call threw halfway through.
    backend.clear();
    t.write(backend, backend.alloc(t.size), value);
    const out = backend.build();
    if (backend.bytes.length > BLITZ_ENCODE_BACKEND_MAX_CAPACITY) {
        // Don't keep holding on to a large buffer
        BLITZ_ENCODE_BACKEND = undefined;
    } else {
        backend.clear();
    }
    return out;
}

export function blitzView<View>(t: BlitzType<any, View, any>, data: Uint8Array | ArrayBuffer): View {
    const r = new BlitzReader(data);
    const err = t.check(r, 0);
    if (err !== undefined) {
        throw new Error(err);
    }
    return t.read(r, 0);
}

export function blitzViewUnchecked<View>(t: BlitzType<any, View, any>, data: Uint8Array | ArrayBuffer): View {
    return t.read(new BlitzReader(data), 0);
}

export function blitzDecode<Raw, View>(t: BlitzType<Raw, View, any>, data: Uint8Array | ArrayBuffer): Raw {
    return t.toRaw(blitzView(t, data));
}

// endregion: Root helpers

// endregion: blitzbuffers runtime
