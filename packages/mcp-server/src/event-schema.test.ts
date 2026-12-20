import { describe, expect, test } from "bun:test";
import { checkPayload, describeSchemas, parseEventSchemaMode, PAYLOAD_SCHEMAS, schemaDefectPayload, schemaDigest, schemaRefusalText, schemaRefuses } from "./event-schema.ts";
import { EVENT_SOURCES } from "./event-sources.ts";
import type { EventInput } from "./types.ts";

/**
 * Pinned digests. A schema change changes its digest and fails this test; the fix is to bump the entry's `version`, update the pin here, and tell the consumers that read it.
 * Never update a pin without bumping the version.
 */
const PINS: Record<string, string> = {
	"tool.call:click@1": "d5bceb9517554485d749354f870a1038a1b83c7b5408ce6fcf3da9131c35de76",
	"tool.call:type@1": "9cca2604cca37be4931b17fedb2c3d37eab8cc0e5a0924b830e079f8aae36e68",
	"tool.call:key@1": "805a84fbbdbb06023f5f81d92640edd686ebaed0aa44b16cc0afeab042886ddf",
	"tool.call:screenshot@1": "f39fb40b5f13508b20048762613a2a7c77200cecb77247074f75b1d99dbb10cd",
	"note:docs.sync@1": "d3811e482f3ba6c5ee4d09a04d0020453be5af6c028871d44400e8f695f0355d",
};

const input = (kind: EventInput["kind"], payload: Record<string, unknown>): EventInput => ({ surface: "claude-code", kind, summary: "s", session_id: "s-1", payload });

describe("the registry as a contract", () => {
	test("every entry accepts its own example, and every key is unique", () => {
		expect(new Set(PAYLOAD_SCHEMAS.map((entry) => entry.id)).size).toBe(PAYLOAD_SCHEMAS.length);
		for (const entry of PAYLOAD_SCHEMAS) expect({ id: entry.id, ok: checkPayload(input(entry.kind, entry.example)).ok }).toEqual({ id: entry.id, ok: true });
	});

	test("the registered docs.sync and desktop screenshot shapes accept what the documented event sources emit", () => {
		for (const id of ["docs.sync", "desktop.action"]) {
			const source = EVENT_SOURCES.find((row) => row.id === id);
			expect(source).toBeDefined();
			const sample = source?.sample() as EventInput;
			expect({ id, verdict: checkPayload(sample) }).toMatchObject({ verdict: { registered: true, ok: true } });
		}
	});

	test("each schema's digest is pinned to its version (change the shape, bump the version, update the pin)", () => {
		const actual = Object.fromEntries(PAYLOAD_SCHEMAS.map((entry) => [`${entry.id}@${entry.version}`, schemaDigest(entry)]));
		expect(actual).toEqual(PINS);
	});
});

describe("checkPayload", () => {
	test("an unregistered pair, a missing action and a non-object payload pass untouched", () => {
		expect(checkPayload(input("note", { action: "something.else" }))).toMatchObject({ registered: false, ok: true });
		expect(checkPayload(input("note", {}))).toMatchObject({ registered: false, ok: true });
		expect(checkPayload({ surface: "omp", kind: "note", summary: "s" } as EventInput)).toMatchObject({ registered: false, ok: true });
		// The same action under another kind is not this pair.
		expect(checkPayload(input("warning", { action: "docs.sync" }))).toMatchObject({ registered: false });
	});

	test("a registered pair with a wrong shape reports paths and codes, never the value", () => {
		const bad = checkPayload(input("tool.call", { tool: "desktop_run", action: "type", run_id: "r", i: 0, ok: true, ms: 1, text_len: 5, text_sha256: "TYPED-SECRET-TEXT" }));
		expect(bad).toMatchObject({ registered: true, ok: false, id: "tool.call:type", version: 1 });
		expect(bad.issues).toEqual(["text_sha256: invalid_format"]);
		expect(JSON.stringify(bad)).not.toContain("TYPED-SECRET-TEXT");
	});

	test("key carries the verbatim keys or the length with the digest, not both and not neither", () => {
		const base = { tool: "desktop_run", action: "key", run_id: "r", i: 0, ok: true, ms: 1 };
		expect(checkPayload(input("tool.call", { ...base, keys: "ctrl+c" })).ok).toBe(true);
		expect(checkPayload(input("tool.call", { ...base, keys_len: 3, keys_sha256: "b".repeat(64) })).ok).toBe(true);
		expect(checkPayload(input("tool.call", { ...base })).ok).toBe(false);
		expect(checkPayload(input("tool.call", { ...base, keys: "ctrl+c", keys_len: 3, keys_sha256: "b".repeat(64) })).ok).toBe(false);
		expect(checkPayload(input("tool.call", { ...base, keys_len: 3 })).ok).toBe(false);
	});

	test("the issue list is bounded", () => {
		expect(checkPayload(input("note", { action: "docs.sync" })).issues.length).toBeLessThanOrEqual(10);
	});
});

describe("modes", () => {
	test("only enforce refuses, and only a registered mismatch; anything unknown is off", () => {
		const bad = checkPayload(input("note", { action: "docs.sync" }));
		expect(schemaRefuses("enforce", bad)).toBe(true);
		expect(schemaRefuses("shadow", bad)).toBe(false);
		expect(schemaRefuses("off", bad)).toBe(false);
		expect(schemaRefuses("enforce", checkPayload(input("note", { action: "nothing" })))).toBe(false);
		expect(parseEventSchemaMode(" ENFORCE ")).toBe("enforce");
		expect(parseEventSchemaMode("shadow")).toBe("shadow");
		expect(parseEventSchemaMode("on")).toBe("off");
		expect(parseEventSchemaMode(undefined)).toBe("off");
	});

	test("the refusal text and the defect payload name the schema and the paths, not the event's content", () => {
		const event = input("note", { action: "docs.sync", repo: "SECRET-REPO-NAME" });
		const verdict = checkPayload(event);
		expect(schemaRefusalText(verdict)).toContain("note:docs.sync v1");
		const defect = schemaDefectPayload("enforce", verdict, event);
		expect(defect).toMatchObject({ action: "event.schema.refused", outcome: "refused", schema: "note:docs.sync", schema_version: 1, event_session_id: "s-1" });
		expect(JSON.stringify(defect)).not.toContain("SECRET-REPO-NAME");
	});

	test("describeSchemas lists every entry with its digest", () => {
		const listed = describeSchemas();
		expect(listed.map((row) => row.id)).toEqual(PAYLOAD_SCHEMAS.map((entry) => entry.id));
		expect(listed.every((row) => /^[0-9a-f]{64}$/.test(row.digest))).toBe(true);
	});
});
