import { describe, expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import { type AvroSchema, type Column, decodeAvro, decodeParquet, encodeAvro, encodeParquet, IcebergFormatError, type Row } from "./iceberg-format.ts";

const COLUMNS: Column[] = [
	{ id: 1, name: "name", type: "string", required: true },
	{ id: 2, name: "n", type: "long", required: false },
	{ id: 3, name: "at", type: "timestamptz", required: false },
	{ id: 4, name: "note", type: "string", required: false },
];

describe("Parquet round trip", () => {
	test("text, whole numbers, instants and nulls come back as they went in", () => {
		const rows: Row[] = Array.from({ length: 1_000 }, (_, i) => ({ name: `é-${i}`, n: i % 3 === 0 ? null : (i - 500) * 1_000_003, at: i % 5 === 0 ? null : new Date(1_700_000_000_000 + i).toISOString(), note: i < 700 ? null : "" }));
		expect(decodeParquet(COLUMNS, encodeParquet(COLUMNS, rows))).toEqual(rows);
		expect(decodeParquet(COLUMNS, encodeParquet(COLUMNS, []))).toEqual([]);
	});
	test("a nullable column the file predates reads as null, by column id", () => {
		const old = encodeParquet(COLUMNS.slice(0, 2), [{ name: "a", n: 1 }]);
		expect(decodeParquet([...COLUMNS].reverse(), old)).toEqual([{ note: null, at: null, n: 1, name: "a" }]);
		expect(() => decodeParquet([...COLUMNS, { id: 9, name: "must", type: "long", required: true }], old)).toThrow("must");
	});
	test("a missing required value, a wrong type and an unsafe number are refused, and the message quotes no value", () => {
		for (const row of [{ name: null }, { name: 7 }, { name: "secret", n: 1.5 }, { name: "secret", n: 2 ** 60 }, { name: "secret", at: "not a time" }] as Row[]) {
			expect(() => encodeParquet(COLUMNS, [row])).toThrow(IcebergFormatError);
			expect(() => encodeParquet(COLUMNS, [row])).not.toThrow("secret");
		}
	});
	test("a damaged file and a file from another writer are refused", () => {
		const good = encodeParquet(COLUMNS, [{ name: "a", n: 1, at: null, note: null }]);
		expect(() => decodeParquet(COLUMNS, good.slice(0, 40))).toThrow("not Parquet");
		const other = Buffer.from(good);
		other.write("x", other.indexOf("agent-substrate"));
		expect(() => decodeParquet(COLUMNS, other)).toThrow("another engine");
	});
	test("corrupt UTF-8 and a corrupt gzip page are format errors, not raw decode or zlib errors", () => {
		const good = encodeParquet(COLUMNS, [{ name: "a", n: 1, at: null, note: null }]);
		const badText = Buffer.from(good);
		badText[badText.indexOf("agent-substrate")] = 0xff;
		expect(() => decodeParquet(COLUMNS, badText)).toThrow(IcebergFormatError);
		const badGzip = Buffer.from(good);
		badGzip[badGzip.indexOf(Buffer.from([0x1f, 0x8b])) + 1] = 0x00;
		expect(() => decodeParquet(COLUMNS, badGzip)).toThrow(IcebergFormatError);
	});
});

describe("Avro object containers", () => {
	const schema: AvroSchema = {
		type: "record",
		name: "r",
		fields: [
			{ name: "id", type: "long", "field-id": 1 },
			{ name: "maybe", type: ["null", "string"], "field-id": 2 },
			{ name: "list", type: ["null", { type: "array", items: "long" }], "field-id": 3 },
			{ name: "plain", type: "boolean" },
		],
	};
	const records = [
		{ "1": 9_223_372_036_854_775_807n, "2": null, "3": [1n, -2n], plain: true },
		{ "1": -9_223_372_036_854_775_808n, "2": "x", "3": null, plain: false },
	];
	test("64-bit numbers, unions and lists come back, keyed by field id where there is one", () => {
		expect(decodeAvro(encodeAvro(schema, records))).toEqual(records);
		expect(decodeAvro(encodeAvro(schema, []))).toEqual([]);
	});
	test("a deflate file from another writer is read, and an unknown codec is refused by name", () => {
		// One record block, rebuilt with the codec Java writers use by default.
		const plain = Buffer.from(encodeAvro(schema, [{ "1": 5n, "2": "y", "3": null, plain: true }]));
		const sync = plain.subarray(plain.length - 16);
		const start = plain.indexOf(sync) + 16;
		const body = plain.subarray(start + 2, plain.length - 16);
		const deflated = deflateRawSync(body);
		const header = Buffer.from(plain.subarray(0, start));
		const recoded = (codec: string): Buffer => {
			const at = header.indexOf("avro.codec") + "avro.codec".length;
			return Buffer.concat([header.subarray(0, at), Buffer.from([codec.length * 2]), Buffer.from(codec), header.subarray(at + 5), Buffer.from([2, deflated.length * 2]), deflated, sync]);
		};
		expect(decodeAvro(recoded("deflate"))).toEqual([{ "1": 5n, "2": "y", "3": null, plain: true }]);
		expect(() => decodeAvro(recoded("snappy"))).toThrow("snappy");
	});
	test("a deflate block expanding past the cap is a format error", () => {
		const plain = Buffer.from(encodeAvro(schema, [{ "1": 5n, "2": "y", "3": null, plain: true }]));
		const sync = plain.subarray(plain.length - 16);
		const start = plain.indexOf(sync) + 16;
		const header = Buffer.from(plain.subarray(0, start));
		const at = header.indexOf("avro.codec") + "avro.codec".length;
		const bomb = deflateRawSync(Buffer.alloc(65 * 1024 * 1024));
		const zigzag = (value: number): Buffer => {
			const out: number[] = [];
			let rest = value * 2;
			while (rest >= 0x80) {
				out.push((rest % 0x80) | 0x80);
				rest = Math.floor(rest / 0x80);
			}
			out.push(rest);
			return Buffer.from(out);
		};
		const file = Buffer.concat([header.subarray(0, at), Buffer.from([14]), Buffer.from("deflate"), header.subarray(at + 5), zigzag(1), zigzag(bomb.length), bomb, sync]);
		expect(() => decodeAvro(file)).toThrow(IcebergFormatError);
	});
	test("a truncated file is refused", () => {
		const file = encodeAvro(schema, records);
		expect(() => decodeAvro(file.slice(0, file.length - 3))).toThrow(IcebergFormatError);
		expect(() => decodeAvro(new TextEncoder().encode("nope, not avro"))).toThrow("not an Avro");
	});
	test("a corrupt schema, corrupt UTF-8 and a corrupt deflate block are format errors, not raw parse, decode or zlib errors", () => {
		const badSchema = Buffer.from(encodeAvro(schema, records));
		badSchema[badSchema.indexOf('{"type"')] = 0x21;
		expect(() => decodeAvro(badSchema)).toThrow(IcebergFormatError);
		const badText = Buffer.from(encodeAvro(schema, [{ "1": 5n, "2": "hello-unique", "3": null, plain: true }]));
		badText[badText.indexOf("hello-unique")] = 0xff;
		expect(() => decodeAvro(badText)).toThrow(IcebergFormatError);
		const plain = Buffer.from(encodeAvro(schema, [{ "1": 5n, "2": "y", "3": null, plain: true }]));
		const sync = plain.subarray(plain.length - 16);
		const start = plain.indexOf(sync) + 16;
		const header = plain.subarray(0, start);
		const at = header.indexOf("avro.codec") + "avro.codec".length;
		const corrupt = Buffer.from([0xff, 0xff, 0xff]);
		const badDeflate = Buffer.concat([header.subarray(0, at), Buffer.from([14]), Buffer.from("deflate"), header.subarray(at + 5), Buffer.from([2, corrupt.length * 2]), corrupt, sync]);
		expect(() => decodeAvro(badDeflate)).toThrow(IcebergFormatError);
	});
});
