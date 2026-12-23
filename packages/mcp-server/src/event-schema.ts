/**
 * Versioned payload schemas for externally written events (Substrate "Guaranteeing the telling" G11).
 *
 * A consumer that reads `desktop.action` or `docs.sync` events relies on their payload's shape; until now that shape was a paragraph in `docs/event-vocabulary.md`. This registry makes it a
 * contract: each registered `(kind, action)` pair has one current `version` and a zod schema, and a lock test pins every schema's digest to its version, so a shape change cannot ship
 * without a deliberate version bump (and the consumers that read the old one learning of it).
 *
 * Enforcement is opt-in and graded (`SUBSTRATE_EVENT_SCHEMA`): off (default), shadow (a mismatch is noted, the event is stored as before) or enforce (a mismatch is refused). Only registered
 * pairs are ever refused: an event whose kind or action is not in the registry passes untouched, so adding the registry refuses nothing that was accepted before; under shadow/enforce it is
 * counted and named once per pair, so gaps in the registry are visible (the Phase 1 exit gate). A mismatch reports field
 * paths and rule codes, never a value, so the note cannot leak what the payload carried.
 *
 * Not in the registry on purpose: `loop.transition`, whose payload already has its own contract and refusal on the one ingest path (`event.ts`); a second validator there could only disagree.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { EventInput, EventKind } from "./types.ts";

export const EVENT_SCHEMA_ACTION = "event.schema.refused";
/** The discovery note's action for an unregistered pair (stored, never refused). */
export const EVENT_SCHEMA_UNREGISTERED_ACTION = "event.schema.unregistered";
export const EVENT_SCHEMA_MAX_ISSUES = 10;

export type EventSchemaMode = "off" | "shadow" | "enforce";

/** `SUBSTRATE_EVENT_SCHEMA`: off (default), shadow or enforce. Anything else is off, so a typo never starts refusing events. */
export function parseEventSchemaMode(raw: string | undefined): EventSchemaMode {
	const mode = raw?.trim().toLowerCase();
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

export interface PayloadSchemaEntry {
	/** `<kind>:<action>`, the registry key. */
	id: string;
	kind: EventKind;
	action: string;
	/** Bumped, with the pin in the lock test, whenever the schema changes. */
	version: number;
	schema: z.ZodType;
	/** Rules the JSON Schema cannot express (a `refine`), stated in words: part of the pinned digest, so changing one is a version bump too. */
	rules?: readonly string[];
	/** A payload that satisfies the schema: the lock test proves it does, so a schema cannot drift from its own example. */
	example: Record<string, unknown>;
}

const HEX_64 = /^[0-9a-f]{64}$/;
const desktopBase = { tool: z.string().min(1), run_id: z.string().min(1), i: z.number().int().min(0), ok: z.boolean(), ms: z.number().min(0), error: z.string().optional() };
const desktopExample = { tool: "desktop_run", run_id: "dr-20261008T000000Z-abc123", i: 0, ok: true, ms: 120 };
const SHA = "a".repeat(64);

export const PAYLOAD_SCHEMAS: readonly PayloadSchemaEntry[] = [
	{
		id: "tool.call:click",
		kind: "tool.call",
		action: "click",
		version: 1,
		schema: z.object({ ...desktopBase, action: z.literal("click"), x: z.number().int(), y: z.number().int(), button: z.number().int().min(1), double: z.boolean() }),
		example: { ...desktopExample, action: "click", x: 10, y: 20, button: 1, double: false },
	},
	{
		id: "tool.call:type",
		kind: "tool.call",
		action: "type",
		version: 1,
		schema: z.object({ ...desktopBase, action: z.literal("type"), text_len: z.number().int().min(0), text_sha256: z.string().regex(HEX_64) }),
		example: { ...desktopExample, action: "type", text_len: 5, text_sha256: SHA },
	},
	{
		id: "tool.call:key",
		kind: "tool.call",
		action: "key",
		version: 1,
		// Verbatim `keys` only for chords and named keys, otherwise a length and a digest: exactly one of the two forms.
		schema: z
			.object({ ...desktopBase, action: z.literal("key"), keys: z.string().min(1).optional(), keys_len: z.number().int().min(0).optional(), keys_sha256: z.string().regex(HEX_64).optional() })
			.refine((payload) => (payload.keys !== undefined) !== (payload.keys_len !== undefined && payload.keys_sha256 !== undefined) && !(payload.keys !== undefined && (payload.keys_len !== undefined || payload.keys_sha256 !== undefined)), { message: "key carries either `keys` or `keys_len` with `keys_sha256`" }),
		rules: ["exactly one of `keys`, or `keys_len` together with `keys_sha256`"],
		example: { ...desktopExample, action: "key", keys: "ctrl+c" },
	},
	{
		id: "tool.call:screenshot",
		kind: "tool.call",
		action: "screenshot",
		version: 1,
		schema: z.object({ ...desktopBase, action: z.literal("screenshot"), sha256: z.string().regex(HEX_64).optional(), width: z.number().int().min(1).optional(), height: z.number().int().min(1).optional() }),
		example: { ...desktopExample, action: "screenshot", sha256: SHA, width: 1280, height: 800 },
	},
	{
		id: "note:docs.sync",
		kind: "note",
		action: "docs.sync",
		version: 1,
		schema: z.object({
			action: z.literal("docs.sync"),
			runtime: z.string().min(1),
			repo: z.string().min(1),
			trigger: z.string().min(1),
			outcome: z.string().min(1),
			lag_s: z.number().min(0),
			added: z.number().int().min(0),
			changed: z.number().int().min(0),
			updated: z.number().int().min(0),
			tombstoned: z.number().int().min(0),
			refused: z.number().int().min(0),
			failed: z.number().int().min(0),
			duration_ms: z.number().min(0),
		}),
		example: { action: "docs.sync", runtime: "corpus-sync", repo: "owner/name", trigger: "watch", outcome: "ok", lag_s: 12, added: 1, changed: 2, updated: 0, tombstoned: 0, refused: 0, failed: 0, duration_ms: 1840 },
	},
];

/** The digest the lock test pins for an entry: the SHA-256 of its JSON Schema, so any change to the shape changes it. */
export function schemaDigest(entry: PayloadSchemaEntry): string {
	return createHash("sha256").update(JSON.stringify({ schema: z.toJSONSchema(entry.schema, { io: "input", unrepresentable: "any" }), rules: entry.rules ?? [] })).digest("hex");
}

export interface SchemaVerdict {
	/** False when the event's `(kind, action)` pair is not registered: nothing was checked and it passes. */
	registered: boolean;
	ok: boolean;
	id: string | null;
	version: number | null;
	/** Up to {@link EVENT_SCHEMA_MAX_ISSUES} `path: code` strings: field paths and rule codes, never a value. */
	issues: string[];
}

const PASS: SchemaVerdict = { registered: false, ok: true, id: null, version: null, issues: [] };

/** Checks an event against the registry. Only registered pairs are judged; anything else, including an unreadable input, passes. */
export function checkPayload(input: EventInput, registry: readonly PayloadSchemaEntry[] = PAYLOAD_SCHEMAS): SchemaVerdict {
	const payload = input?.payload;
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return PASS;
	const action = (payload as Record<string, unknown>)["action"];
	if (typeof action !== "string") return PASS;
	const entry = registry.find((candidate) => candidate.kind === input.kind && candidate.action === action);
	if (entry === undefined) return PASS;
	const parsed = entry.schema.safeParse(payload);
	if (parsed.success) return { registered: true, ok: true, id: entry.id, version: entry.version, issues: [] };
	const issues = parsed.error.issues.slice(0, EVENT_SCHEMA_MAX_ISSUES).map((issue) => `${issue.path.length === 0 ? "(payload)" : issue.path.join(".")}: ${issue.code}`);
	return { registered: true, ok: false, id: entry.id, version: entry.version, issues };
}

export interface UnregisteredPair {
	surface: string;
	kind: string;
	action: string;
}

/** The (surface, kind, action) an unregistered emit names, or null when it cannot be named safely: bounded strings only, values never copied beyond the pair itself. */
export function unregisteredPair(input: EventInput): UnregisteredPair | null {
	const payload = input?.payload;
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
	const named = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 128 ? value : null);
	const surface = named(input.surface);
	const kind = named(input.kind);
	const action = named((payload as Record<string, unknown>)["action"]);
	return surface === null || kind === null || action === null ? null : { surface, kind, action };
}

export function schemaRefuses(mode: EventSchemaMode, verdict: SchemaVerdict): boolean {
	return mode === "enforce" && verdict.registered && !verdict.ok;
}

export function schemaRefusalText(verdict: SchemaVerdict): string {
	return `event-schema.mismatch: ${verdict.id} v${verdict.version}: ${verdict.issues.join("; ")}; the event was not stored`;
}

/** The defect note's payload: which schema, and the paths and codes that failed, never the values. */
export function schemaDefectPayload(mode: EventSchemaMode, verdict: SchemaVerdict, input: EventInput): Record<string, unknown> {
	const named = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 128 ? value : null);
	return { action: EVENT_SCHEMA_ACTION, mode, outcome: schemaRefuses(mode, verdict) ? "refused" : "stored", schema: verdict.id, schema_version: verdict.version, issues: verdict.issues, event_surface: named(input.surface), event_kind: named(input.kind), event_session_id: named(input.session_id) };
}

/** What `events_schemas` lists: each entry's id, version and digest, and its JSON Schema. */
export function describeSchemas(registry: readonly PayloadSchemaEntry[] = PAYLOAD_SCHEMAS): Array<{ id: string; kind: string; action: string; version: number; digest: string; json_schema: unknown }> {
	return registry.map((entry) => ({ id: entry.id, kind: entry.kind, action: entry.action, version: entry.version, digest: schemaDigest(entry), json_schema: z.toJSONSchema(entry.schema, { io: "input", unrepresentable: "any" }) }));
}
