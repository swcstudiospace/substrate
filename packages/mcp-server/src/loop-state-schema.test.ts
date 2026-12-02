/**
 * `loop-state-schema`: state schema versioning and migration (C9).
 *
 * Proved here: the current schema is 1.0.0 and same-major versions pass
 * `checkSchemaVersion`; an unknown major — and any version that does not parse
 * as strict x.y.z — throws a typed SchemaVersionError and is quarantined, never
 * migrated; `migrateV1ToV2` maps the v1 shape onto the v2 shape exactly, is
 * idempotent (migrating twice equals migrating once, and v2 input passes
 * through), never mutates its input, and refuses unknown-major or malformed
 * state instead of guessing.
 */
import { describe, expect, test } from "bun:test";
import {
	checkSchemaVersion,
	CURRENT_STATE_SCHEMA,
	migrateV1ToV2,
	STATE_SCHEMA_V2,
	SchemaVersionError,
	type LoopStateV1,
	type LoopStateV2,
} from "./loop-state-schema.ts";

function v1(overrides: Partial<LoopStateV1> = {}): LoopStateV1 {
	return {
		schemaVersion: CURRENT_STATE_SCHEMA,
		nodeState: { a: "discuss", b: "plan" },
		lastSeq: 3,
		...overrides,
	};
}

describe("checkSchemaVersion", () => {
	test("the current schema version is 1.0.0", () => {
		expect(CURRENT_STATE_SCHEMA).toBe("1.0.0");
	});

	test("same-major versions pass the gate", () => {
		expect(() => checkSchemaVersion("1.0.0")).not.toThrow();
		expect(() => checkSchemaVersion("1.9.3")).not.toThrow();
	});

	test("an unknown major is rejected with SchemaVersionError", () => {
		expect(() => checkSchemaVersion("2.0.0")).toThrow(SchemaVersionError);
		expect(() => checkSchemaVersion("0.9.0")).toThrow(SchemaVersionError);
		expect(() => checkSchemaVersion("10.0.0")).toThrow(SchemaVersionError);
	});

	test("a version that does not parse as x.y.z is rejected", () => {
		expect(() => checkSchemaVersion("")).toThrow(SchemaVersionError);
		expect(() => checkSchemaVersion("1")).toThrow(SchemaVersionError);
		expect(() => checkSchemaVersion("1.0")).toThrow(SchemaVersionError);
		expect(() => checkSchemaVersion("v1.0.0")).toThrow(SchemaVersionError);
		expect(() => checkSchemaVersion("current")).toThrow(SchemaVersionError);
	});

	test("SchemaVersionError carries the offending version", () => {
		let caught: unknown;
		try {
			checkSchemaVersion("2.0.0");
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(SchemaVersionError);
		expect((caught as SchemaVersionError).version).toBe("2.0.0");
		expect((caught as SchemaVersionError).code).toBe("unknown-schema-version");
	});
});

describe("migrateV1ToV2", () => {
	test("a v1 object becomes the exact v2 shape", () => {
		expect(migrateV1ToV2(v1())).toEqual({
			schemaVersion: STATE_SCHEMA_V2,
			phases: { a: "discuss", b: "plan" },
			cursor: 3,
		});
	});

	test("migration is idempotent: migrating twice equals migrating once", () => {
		const once = migrateV1ToV2(v1());
		expect(migrateV1ToV2(once)).toEqual(once);
		expect(migrateV1ToV2(migrateV1ToV2(v1()))).toEqual(migrateV1ToV2(v1()));
	});

	test("already-v2 input passes through unchanged", () => {
		const v2: LoopStateV2 = { schemaVersion: STATE_SCHEMA_V2, phases: { a: "execute" }, cursor: 7 };
		expect(migrateV1ToV2(v2)).toEqual(v2);
	});

	test("migration does not mutate its input", () => {
		const original = v1();
		const before = JSON.stringify(original);
		const migrated = migrateV1ToV2(original);
		migrated.phases.a = "mutated";
		expect(JSON.stringify(original)).toBe(before);
		expect(original.nodeState).toEqual({ a: "discuss", b: "plan" });
	});

	test("an unknown major is quarantined, never migrated", () => {
		expect(() => migrateV1ToV2(v1({ schemaVersion: "3.0.0" }))).toThrow(SchemaVersionError);
		expect(() => migrateV1ToV2(v1({ schemaVersion: "0.1.0" }))).toThrow(SchemaVersionError);
		expect(() => migrateV1ToV2(v1({ schemaVersion: "tomorrow" }))).toThrow(SchemaVersionError);
	});

	test("state with no readable version is quarantined, never migrated", () => {
		expect(() => migrateV1ToV2({ nodeState: {}, lastSeq: 0 })).toThrow(SchemaVersionError);
		expect(() => migrateV1ToV2(null)).toThrow(SchemaVersionError);
		expect(() => migrateV1ToV2("1.0.0")).toThrow(SchemaVersionError);
		expect(() => migrateV1ToV2([])).toThrow(SchemaVersionError);
	});

	test("a malformed v1 object is quarantined, never migrated", () => {
		expect(() => migrateV1ToV2(v1({ lastSeq: 1.5 }))).toThrow(SchemaVersionError);
		expect(() => migrateV1ToV2(v1({ nodeState: { a: 1 as unknown as string } }))).toThrow(SchemaVersionError);
	});

	test("a malformed v2 object is rejected instead of passing through", () => {
		expect(() => migrateV1ToV2({ schemaVersion: STATE_SCHEMA_V2, phases: { a: 1 }, cursor: 0 })).toThrow(
			SchemaVersionError,
		);
		expect(() => migrateV1ToV2({ schemaVersion: STATE_SCHEMA_V2, phases: {}, cursor: "0" })).toThrow(
			SchemaVersionError,
		);
	});
});
