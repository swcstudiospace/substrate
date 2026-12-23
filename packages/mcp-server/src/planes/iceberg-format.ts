/**
 * The two file formats an Iceberg table is made of (v1.19 phase 130): Avro object containers for manifests and manifest lists, and
 * Parquet for rows. Pure: bytes in, bytes out.
 *
 * Written here because the repo has no Iceberg, Avro or Parquet dependency and the lakehouse needs very little of either format:
 * - Avro: any schema can be read (another engine may have written a manifest), with codec `null` or `deflate`. Record fields are
 *   keyed by their Iceberg `field-id` when they have one, since writers disagree on the names and the ids are the specification.
 * - Parquet: one row group, one PLAIN gzip page per column, for three flat types. The reader reads what this writer wrote and
 *   refuses anything else by name; ClickHouse and Databend read these files too (`iceberg-lakehouse.twin.test.ts`).
 */
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib";

/** A file this module cannot read, or a value it cannot write. The message names the reason, never a row's content. */
export class IcebergFormatError extends Error {
	override name = "IcebergFormatError";
}

const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });

class Writer {
	private readonly parts: Uint8Array[] = [];
	length = 0;
	bytes(part: Uint8Array): void {
		this.parts.push(part);
		this.length += part.byteLength;
	}
	byte(value: number): void {
		this.bytes(Uint8Array.of(value));
	}
	uvarint(value: bigint): void {
		const out: number[] = [];
		let rest = value;
		for (; rest > 0x7fn; rest >>= 7n) out.push(Number(rest & 0x7fn) | 0x80);
		out.push(Number(rest));
		this.bytes(Uint8Array.from(out));
	}
	/** Zigzag varint: Avro's int and long, and Thrift compact's integers. */
	long(value: bigint | number): void {
		const v = BigInt(value);
		this.uvarint(BigInt.asUintN(64, (v << 1n) ^ (v >> 63n)));
	}
	done(): Uint8Array {
		return Buffer.concat(this.parts);
	}
}

class Reader {
	private at = 0;
	private readonly buf: Uint8Array;
	constructor(buf: Uint8Array, at = 0) {
		this.buf = buf;
		this.at = at;
	}
	get position(): number {
		return this.at;
	}
	get ended(): boolean {
		return this.at >= this.buf.byteLength;
	}
	bytes(length: number): Uint8Array {
		if (!Number.isSafeInteger(length) || length < 0 || this.at + length > this.buf.byteLength) throw new IcebergFormatError("the file is truncated or damaged");
		this.at += length;
		return this.buf.subarray(this.at - length, this.at);
	}
	byte(): number {
		return this.bytes(1)[0] ?? 0;
	}
	uvarint(): bigint {
		let value = 0n;
		for (let shift = 0n; shift < 70n; shift += 7n) {
			const b = this.byte();
			value |= BigInt(b & 0x7f) << shift;
			if (b < 0x80) return value;
		}
		throw new IcebergFormatError("the file holds an integer of more than 64 bits");
	}
	long(): bigint {
		const v = this.uvarint();
		return (v >> 1n) ^ -(v & 1n);
	}
	size(): number {
		return Number(this.long());
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// Avro

export type AvroSchema = string | readonly AvroSchema[] | AvroComplex;
interface AvroComplex {
	readonly type: AvroSchema;
	readonly name?: string;
	readonly fields?: readonly AvroField[];
	readonly items?: AvroSchema;
	readonly values?: AvroSchema;
	readonly symbols?: readonly string[];
	readonly size?: number;
	readonly [attribute: string]: unknown;
}
export interface AvroField {
	readonly name: string;
	readonly type: AvroSchema;
	readonly "field-id"?: number;
	readonly [attribute: string]: unknown;
}
/** A record's values, keyed by field id (as text), or by name for a field without one. A long is a bigint. */
export interface AvroRecord {
	[key: string]: unknown;
}

const MAGIC = Uint8Array.of(0x4f, 0x62, 0x6a, 0x01);
/** Damaged-input cap shared with the Parquet reader: a deflate block must not expand a small stored block into an unbounded allocation. */
const MAX_BLOCK_BYTES = 64 * 1024 * 1024;
const fieldKey = (field: AvroField): string => String(field["field-id"] ?? field.name);
const isRecord = (value: unknown): value is AvroRecord => typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array);

function readDatum(r: Reader, schema: AvroSchema, named: Map<string, AvroComplex>): unknown {
	if (Array.isArray(schema)) {
		const branch: AvroSchema | undefined = schema[r.size()];
		if (branch === undefined) throw new IcebergFormatError("the Avro file names a union branch its schema lacks");
		return readDatum(r, branch, named);
	}
	if (typeof schema === "string") {
		switch (schema) {
			case "null":
				return null;
			case "boolean":
				return r.byte() === 1;
			case "int":
				return r.size();
			case "long":
				return r.long();
			case "float":
				return Buffer.from(r.bytes(4)).readFloatLE(0);
			case "double":
				return Buffer.from(r.bytes(8)).readDoubleLE(0);
			case "bytes":
				return r.bytes(r.size()).slice();
			case "string":
				return text.decode(r.bytes(r.size()));
		}
		const target = named.get(schema);
		if (target === undefined) throw new IcebergFormatError("the Avro schema names a type it does not define");
		return readDatum(r, target, named);
	}
	const complex = schema as AvroComplex;
	if (complex.name !== undefined) named.set(complex.name, complex);
	const blocks = (each: () => void): void => {
		for (let count = r.size(); count !== 0; count = r.size()) {
			if (count < 0) r.long();
			for (let i = 0; i < Math.abs(count); i++) each();
		}
	};
	switch (complex.type) {
		case "record": {
			const out: AvroRecord = {};
			for (const field of complex.fields ?? []) out[fieldKey(field)] = readDatum(r, field.type, named);
			return out;
		}
		case "array": {
			const out: unknown[] = [];
			blocks(() => out.push(readDatum(r, complex.items ?? "null", named)));
			return out;
		}
		case "map": {
			const out: AvroRecord = {};
			blocks(() => {
				const key = text.decode(r.bytes(r.size()));
				out[key] = readDatum(r, complex.values ?? "null", named);
			});
			return out;
		}
		case "fixed":
			return r.bytes(complex.size ?? 0).slice();
		case "enum":
			return complex.symbols?.[r.size()] ?? null;
		default:
			return readDatum(r, complex.type, named);
	}
}

function writeDatum(w: Writer, schema: AvroSchema, value: unknown): void {
	const bytes = (part: Uint8Array): void => {
		w.long(part.byteLength);
		w.bytes(part);
	};
	if (Array.isArray(schema)) {
		// Every union the lakehouse writes is [null, T].
		const empty = value === null || value === undefined;
		const index = schema.findIndex((branch: AvroSchema) => (branch === "null") === empty);
		const branch: AvroSchema | undefined = schema[index];
		if (branch === undefined) throw new IcebergFormatError("a value fits no branch of its Avro union");
		w.long(index);
		writeDatum(w, branch, value);
		return;
	}
	if (schema === "null") return;
	const complex = typeof schema === "object" ? (schema as AvroComplex) : null;
	if ((schema === "int" || schema === "long") && (typeof value === "number" || typeof value === "bigint")) w.long(value);
	else if (schema === "boolean" && typeof value === "boolean") w.byte(value ? 1 : 0);
	else if (schema === "string" && typeof value === "string") bytes(utf8.encode(value));
	else if (schema === "bytes" && value instanceof Uint8Array) bytes(value);
	else if (complex?.type === "record" && isRecord(value)) for (const field of complex.fields ?? []) writeDatum(w, field.type, value[fieldKey(field)]);
	else if (complex?.type === "array" && Array.isArray(value)) {
		if (value.length > 0) w.long(value.length);
		for (const item of value) writeDatum(w, complex.items ?? "null", item);
		w.long(0);
	} else throw new IcebergFormatError("a value does not fit its Avro type");
}

/** One Avro object container holding `records` in one block. `meta` joins the file header. */
export function encodeAvro(schema: AvroSchema, records: readonly AvroRecord[], meta: Readonly<Record<string, string>> = {}): Uint8Array {
	const sync = crypto.getRandomValues(new Uint8Array(16));
	const w = new Writer();
	w.bytes(MAGIC);
	const header = Object.entries({ ...meta, "avro.schema": JSON.stringify(schema), "avro.codec": "null" });
	w.long(header.length);
	for (const [key, value] of header) {
		writeDatum(w, "string", key);
		writeDatum(w, "bytes", utf8.encode(value));
	}
	w.long(0);
	w.bytes(sync);
	if (records.length > 0) {
		const block = new Writer();
		for (const record of records) writeDatum(block, schema, record);
		w.long(records.length);
		w.long(block.length);
		w.bytes(block.done());
		w.bytes(sync);
	}
	return w.done();
}

/** Every record of an Avro object container, read with the schema the file carries. Corrupt input is a format error, never a raw parse, decode or zlib error. */
export function decodeAvro(file: Uint8Array): AvroRecord[] {
	try {
		return readAvro(file);
	} catch (cause) {
		if (cause instanceof IcebergFormatError) throw cause;
		throw new IcebergFormatError("the Avro file is truncated or damaged");
	}
}

function readAvro(file: Uint8Array): AvroRecord[] {
	const r = new Reader(file);
	if (Buffer.compare(r.bytes(4), MAGIC) !== 0) throw new IcebergFormatError("the file is not an Avro object container");
	const meta = new Map<string, Uint8Array>();
	for (let count = r.size(); count !== 0; count = r.size()) {
		if (count < 0) r.long();
		for (let i = 0; i < Math.abs(count); i++) {
			const key = text.decode(r.bytes(r.size()));
			meta.set(key, r.bytes(r.size()));
		}
	}
	const sync = r.bytes(16);
	const codec = text.decode(meta.get("avro.codec") ?? utf8.encode("null"));
	if (codec !== "null" && codec !== "deflate") throw new IcebergFormatError(`the Avro codec ${codec} is not supported`);
	const schema: AvroSchema = JSON.parse(text.decode(meta.get("avro.schema") ?? utf8.encode('"null"')));
	const out: AvroRecord[] = [];
	while (!r.ended) {
		const count = r.size();
		const raw = r.bytes(r.size());
		const block = new Reader(codec === "deflate" ? inflateRawSync(raw, { maxOutputLength: MAX_BLOCK_BYTES }) : raw);
		for (let i = 0; i < count; i++) {
			const record = readDatum(block, schema, new Map());
			if (!isRecord(record)) throw new IcebergFormatError("the Avro file does not hold records");
			out.push(record);
		}
		if (Buffer.compare(r.bytes(16), sync) !== 0) throw new IcebergFormatError("the Avro file has a damaged block");
	}
	return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Parquet

export type ColumnType = "string" | "long" | "timestamptz";
export interface Column {
	readonly id: number;
	readonly name: string;
	readonly type: ColumnType;
	readonly required: boolean;
}
/** A cell: text, a whole number, an ISO instant (for `timestamptz`), or null in an optional column. */
export type Cell = string | number | null;
export type Row = Readonly<Record<string, Cell>>;

const PARQUET_MAGIC = utf8.encode("PAR1");
const CREATED_BY = "agent-substrate iceberg-format";
const INT64 = 2;
const BYTE_ARRAY = 6;
const GZIP = 2;
const PLAIN = 0;
const RLE = 3;
/** Damaged-input caps: a footer, page header or RLE run must not expand a small stored file into an unbounded allocation. The per-byte allowance covers gzip and RLE expansion of honest files. */
const MAX_ROWS = 10_000_000;
const MAX_PAGE_BYTES = 64 * 1024 * 1024;
const MAX_ROWS_PER_STORED_BYTE = 1024;

/** Thrift compact protocol: just the types Parquet's footer uses. */
type Thrift = { t: "i32" | "i64"; v: number } | { t: "str"; v: string } | { t: "bool"; v: boolean } | { t: "list"; of: Thrift[] } | { t: "struct"; f: ReadonlyArray<readonly [number, Thrift]> };
const i32 = (v: number): Thrift => ({ t: "i32", v });
const i64 = (v: number): Thrift => ({ t: "i64", v });
const str = (v: string): Thrift => ({ t: "str", v });
const list = (of: Thrift[]): Thrift => ({ t: "list", of });
const struct = (...f: (readonly [number, Thrift])[]): Thrift => ({ t: "struct", f });
const thriftType = (v: Thrift): number => (v.t === "bool" ? (v.v ? 1 : 2) : { i32: 5, i64: 6, str: 8, list: 9, struct: 12 }[v.t]);

function writeThrift(w: Writer, value: Thrift): void {
	switch (value.t) {
		case "i32":
		case "i64":
			w.long(value.v);
			return;
		case "str": {
			const bytes = utf8.encode(value.v);
			w.uvarint(BigInt(bytes.byteLength));
			w.bytes(bytes);
			return;
		}
		case "bool":
			return;
		case "list": {
			const type = value.of[0] === undefined ? 12 : thriftType(value.of[0]);
			if (value.of.length < 15) w.byte((value.of.length << 4) | type);
			else {
				w.byte(0xf0 | type);
				w.uvarint(BigInt(value.of.length));
			}
			for (const item of value.of) writeThrift(w, item);
			return;
		}
		case "struct": {
			let last = 0;
			// Every field id here is ascending with gaps under 16, so the short header always fits.
			for (const [id, field] of value.f) {
				w.byte(((id - last) << 4) | thriftType(field));
				writeThrift(w, field);
				last = id;
			}
			w.byte(0);
		}
	}
}

type ThriftValue = bigint | boolean | Uint8Array | ThriftValue[] | Map<number, ThriftValue>;

function readThrift(r: Reader, type: number): ThriftValue {
	switch (type) {
		case 1:
			return true;
		case 2:
			return false;
		case 3:
			return BigInt(r.byte());
		case 4:
		case 5:
		case 6:
			return r.long();
		case 7:
			return r.bytes(8);
		case 8:
			return r.bytes(Number(r.uvarint()));
		case 9:
		case 10: {
			const head = r.byte();
			const count = head >> 4 === 15 ? Number(r.uvarint()) : head >> 4;
			const out: ThriftValue[] = [];
			// A boolean in a list is its own byte; elsewhere it is the field header.
			for (let i = 0; i < count; i++) out.push((head & 15) <= 2 ? r.byte() === 1 : readThrift(r, head & 15));
			return out;
		}
		case 12: {
			const out = new Map<number, ThriftValue>();
			let id = 0;
			for (let head = r.byte(); head !== 0; head = r.byte()) {
				id = head >> 4 === 0 ? Number(r.long()) : id + (head >> 4);
				out.set(id, readThrift(r, head & 15));
			}
			return out;
		}
	}
	throw new IcebergFormatError("the Parquet footer holds an unsupported type");
}

const damaged = (): IcebergFormatError => new IcebergFormatError("the Parquet footer is not one this reader supports");
function structOf(value: ThriftValue | undefined): Map<number, ThriftValue> {
	if (!(value instanceof Map)) throw damaged();
	return value;
}
function listOf(value: ThriftValue | undefined): ThriftValue[] {
	if (!Array.isArray(value)) throw damaged();
	return value;
}
function numberOf(value: ThriftValue | undefined): number {
	if (typeof value !== "bigint") throw damaged();
	return Number(value);
}

function schemaElement(column: Column): Thrift {
	const annotation: (readonly [number, Thrift])[] =
		column.type === "string"
			? [[6, i32(0)], [9, i32(column.id)], [10, struct([1, struct()])]]
			: column.type === "timestamptz"
				? [[6, i32(10)], [9, i32(column.id)], [10, struct([8, struct([1, { t: "bool", v: true }], [2, struct([2, struct()])])])]]
				: [[9, i32(column.id)]];
	return struct([1, i32(column.type === "string" ? BYTE_ARRAY : INT64)], [3, i32(column.required ? 0 : 1)], [4, str(column.name)], ...annotation);
}

/** One column's page body: definition levels for an optional column, then the present values, PLAIN. */
function encodeColumn(column: Column, rows: readonly Row[]): Uint8Array {
	const w = new Writer();
	const cells = rows.map((row) => row[column.name] ?? null);
	if (column.required) {
		if (cells.includes(null)) throw new IcebergFormatError(`column ${column.name} is required and a row has no value for it`);
	} else {
		const levels = new Writer();
		for (let from = 0; from < cells.length; ) {
			let to = from + 1;
			while (to < cells.length && (cells[to] === null) === (cells[from] === null)) to++;
			levels.uvarint(BigInt(to - from) << 1n);
			levels.byte(cells[from] === null ? 0 : 1);
			from = to;
		}
		w.bytes(uint32(levels.length));
		w.bytes(levels.done());
	}
	for (const cell of cells) {
		if (cell === null) continue;
		if (column.type === "string") {
			if (typeof cell !== "string") throw new IcebergFormatError(`column ${column.name} holds a value that is not text`);
			const bytes = utf8.encode(cell);
			w.bytes(uint32(bytes.byteLength));
			w.bytes(bytes);
			continue;
		}
		const value = column.type === "long" ? cell : typeof cell === "string" ? Date.parse(cell) * 1000 : Number.NaN;
		if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new IcebergFormatError(`column ${column.name} holds a value that is not a ${column.type}`);
		const out = Buffer.alloc(8);
		out.writeBigInt64LE(BigInt(value));
		w.bytes(out);
	}
	return w.done();
}

function uint32(value: number): Uint8Array {
	const out = Buffer.alloc(4);
	out.writeUInt32LE(value);
	return out;
}

/** `rows` as one Parquet file. Column ids go into the footer: Iceberg readers match columns by id. */
export function encodeParquet(columns: readonly Column[], rows: readonly Row[]): Uint8Array {
	const file = new Writer();
	file.bytes(PARQUET_MAGIC);
	const chunks: Thrift[] = [];
	let total = 0;
	for (const column of columns) {
		const raw = encodeColumn(column, rows);
		const body = gzipSync(raw);
		const header = new Writer();
		writeThrift(header, struct([1, i32(0)], [2, i32(raw.byteLength)], [3, i32(body.byteLength)], [5, struct([1, i32(rows.length)], [2, i32(PLAIN)], [3, i32(RLE)], [4, i32(RLE)])]));
		const offset = file.length;
		file.bytes(header.done());
		file.bytes(body);
		total += header.length + raw.byteLength;
		chunks.push(
			struct(
				[2, i64(offset)],
				[3, struct([1, i32(column.type === "string" ? BYTE_ARRAY : INT64)], [2, list([i32(PLAIN), i32(RLE)])], [3, list([str(column.name)])], [4, i32(GZIP)], [5, i64(rows.length)], [6, i64(header.length + raw.byteLength)], [7, i64(header.length + body.byteLength)], [9, i64(offset)])],
			),
		);
	}
	const footer = new Writer();
	writeThrift(
		footer,
		struct([1, i32(1)], [2, list([struct([4, str("table")], [5, i32(columns.length)]), ...columns.map(schemaElement)])], [3, i64(rows.length)], [4, list([struct([1, list(chunks)], [2, i64(total)], [3, i64(rows.length)])])], [6, str(CREATED_BY)]),
	);
	file.bytes(footer.done());
	file.bytes(uint32(footer.length));
	file.bytes(PARQUET_MAGIC);
	return file.done();
}

function decodeColumn(column: Column, page: Uint8Array, count: number): Cell[] {
	if (!Number.isSafeInteger(count) || count < 0 || count > MAX_ROWS) throw new IcebergFormatError("the Parquet file claims more rows than the page holds");
	const r = new Reader(page);
	const value = (): Cell => {
		if (column.type === "string") return text.decode(r.bytes(Buffer.from(r.bytes(4)).readUInt32LE(0)));
		const held = Number(Buffer.from(r.bytes(8)).readBigInt64LE(0));
		if (!Number.isSafeInteger(held)) throw new IcebergFormatError(`column ${column.name} holds a number past 2^53`);
		return column.type === "long" ? held : new Date(held / 1000).toISOString();
	};
	if (column.required) {
		// Every present value costs at least its length prefix (string) or eight bytes, so the page itself bounds the row count.
		const minCell = column.type === "string" ? 4 : 8;
		if (count > page.byteLength / minCell) throw new IcebergFormatError("the Parquet file claims more rows than the page holds");
		const cells: Cell[] = [];
		for (let i = 0; i < count; i++) cells.push(value());
		return cells;
	}
	const levels = new Reader(r.bytes(Buffer.from(r.bytes(4)).readUInt32LE(0)));
	const cells: Cell[] = [];
	let remaining = count;
	while (remaining > 0) {
		const head = levels.uvarint();
		if ((head & 1n) === 1n) throw new IcebergFormatError("the Parquet file packs its null levels in a way this reader does not support");
		const run = head >> 1n;
		// `remaining` derives from the footer count, which readParquet bounds by the stored file size; a run past it is damaged, however the levels header encodes it.
		if (run === 0n || run > BigInt(remaining)) throw new IcebergFormatError("the Parquet file claims more rows than the page holds");
		const present = levels.byte() === 1;
		remaining -= Number(run);
		for (let i = 0; i < Number(run); i++) cells.push(present ? value() : null);
	}
	return cells;
}

/** The rows of a file {@link encodeParquet} wrote, by column id: an optional column the file predates reads as null. Corrupt input is a format error, never a raw decode or zlib error. */
export function decodeParquet(columns: readonly Column[], file: Uint8Array): Row[] {
	try {
		return readParquet(columns, file);
	} catch (cause) {
		if (cause instanceof IcebergFormatError) throw cause;
		throw new IcebergFormatError("the Parquet file is truncated or damaged");
	}
}

function readParquet(columns: readonly Column[], file: Uint8Array): Row[] {
	const tail = Buffer.from(file.subarray(Math.max(0, file.byteLength - 8)));
	if (file.byteLength < 12 || Buffer.compare(tail.subarray(4), PARQUET_MAGIC) !== 0) throw new IcebergFormatError("the file is not Parquet");
	const footer = structOf(readThrift(new Reader(file, Math.max(0, file.byteLength - 8 - tail.readUInt32LE(0))), 12));
	const by = footer.get(6);
	if (!(by instanceof Uint8Array) || text.decode(by) !== CREATED_BY) throw new IcebergFormatError("the Parquet file was written by another engine; this reader reads only the substrate's own files");
	const count = numberOf(footer.get(3));
	if (!Number.isSafeInteger(count) || count < 0 || count > MAX_ROWS || count > file.byteLength * MAX_ROWS_PER_STORED_BYTE)
		throw new IcebergFormatError("the Parquet footer claims more rows than the file holds");
	const chunks = listOf(structOf(listOf(footer.get(4))[0]).get(1));
	const written = new Map(
		listOf(footer.get(2))
			.slice(1)
			.map((element, index) => [numberOf(structOf(element).get(9)), index]),
	);
	const cells = columns.map((column) => {
		const index = written.get(column.id);
		if (index === undefined) {
			if (column.required) throw new IcebergFormatError(`the Parquet file has no required column ${column.name}`);
			return Array.from({ length: count }, (): Cell => null);
		}
		const meta = structOf(structOf(chunks[index]).get(3));
		const r = new Reader(file, numberOf(meta.get(9)));
		const page = structOf(readThrift(r, 12));
		const claimed = page.get(2);
		if (typeof claimed === "bigint" && (claimed < 0n || claimed > BigInt(MAX_PAGE_BYTES)))
			throw new IcebergFormatError("the Parquet page is larger than this reader accepts");
		const compressed = r.bytes(numberOf(page.get(3)));
		let body: Buffer;
		try {
			body = gunzipSync(compressed, { maxOutputLength: MAX_PAGE_BYTES });
		} catch {
			throw new IcebergFormatError("the Parquet page is truncated or damaged");
		}
		return decodeColumn(column, body, count);
	});
	return Array.from({ length: count }, (_, row) => Object.fromEntries(columns.map((column, i) => [column.name, cells[i]?.[row] ?? null])));
}
