/**
 * The standing golden set the MF28 canary reads (v1.17 phase 117). An operator writes it; the substrate never generates one,
 * because the expected ids must be ids the live planes return, and a synthetic set would test nothing. The file is read when a
 * run starts. A file that is missing, too large, not JSON, or not in this shape is `null`: the run is skipped and nothing is guessed.
 *
 *   {
 *     "surface": "substrate",
 *     "rows": [
 *       { "query": "deploy window", "expected": { "anda": ["<concept>"], "hindsight": ["<memory id>"], "lightrag": ["<source url or title>"] } }
 *     ]
 *   }
 *
 * `surface` names the Nexus surface whose space the anda plane is asked; it is required when any row expects an anda id. The id
 * domains are fixed: anda is a hit's `concept`, hindsight a hit's `id`, lightrag a chunk's `sourceUrl`, else its `title`.
 *
 * A row may carry `"intent"`, one of the recall intents. A labelled row's per-plane recall@k is fed to the source bandit under that intent
 * (MF8); a row with no intent is scored and never fed. An intent outside the list refuses the whole set.
 */
import { readFileSync, statSync } from "node:fs";
import { PARITY_STORES } from "./anda/reliability.ts";
import type { RecallIntent } from "./brief-recall-intent.ts";
import { RECALL_INTENTS } from "./brief-recall-intent.ts";
import type { CanaryGoldenRow, CanaryPlane } from "./canary-golden.ts";

/** The largest golden-set file read, in bytes. */
export const GOLDEN_SET_MAX_BYTES = 262_144;
/** The most rows one golden set may hold. */
export const GOLDEN_SET_MAX_ROWS = 200;
/** The most expected ids one row may name for one plane. */
export const GOLDEN_SET_MAX_IDS = 20;
const QUERY_MAX_CHARS = 500;
const ID_MAX_CHARS = 512;
const SURFACE_MAX_CHARS = 64;

export interface GoldenSet {
	/** The Nexus surface the anda plane recalls in; null when no row expects an anda id. */
	surface: string | null;
	rows: CanaryGoldenRow[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isRecallIntent = (value: unknown): value is RecallIntent => typeof value === "string" && (RECALL_INTENTS as readonly string[]).includes(value);

function idList(value: unknown): string[] | null {
	if (!Array.isArray(value) || value.length === 0 || value.length > GOLDEN_SET_MAX_IDS) return null;
	const ids: string[] = [];
	for (const id of value) {
		if (typeof id !== "string") return null;
		const trimmed = id.trim();
		if (trimmed === "" || trimmed.length > ID_MAX_CHARS) return null;
		ids.push(trimmed);
	}
	return ids;
}

/** Validates a parsed golden-set document. A value outside the shape above is `null`; nothing is coerced. */
export function parseGoldenSet(value: unknown): GoldenSet | null {
	if (!isRecord(value) || !Array.isArray(value.rows) || value.rows.length === 0 || value.rows.length > GOLDEN_SET_MAX_ROWS) return null;
	let surface: string | null = null;
	if (value.surface !== undefined) {
		if (typeof value.surface !== "string" || value.surface.trim() === "" || value.surface.trim().length > SURFACE_MAX_CHARS) return null;
		surface = value.surface.trim();
	}
	const rows: CanaryGoldenRow[] = [];
	for (const raw of value.rows) {
		if (!isRecord(raw) || typeof raw.query !== "string") return null;
		const query = raw.query.trim();
		const expectedRaw = raw.expected;
		if (query === "" || query.length > QUERY_MAX_CHARS || !isRecord(expectedRaw)) return null;
		const expected: Partial<Record<CanaryPlane, string[]>> = {};
		for (const [plane, ids] of Object.entries(expectedRaw)) {
			if (!(PARITY_STORES as readonly string[]).includes(plane)) return null;
			const list = idList(ids);
			if (list === null) return null;
			expected[plane as CanaryPlane] = list;
		}
		if (Object.keys(expected).length === 0) return null;
		const intent = raw.intent;
		if (intent !== undefined && !isRecallIntent(intent)) return null;
		rows.push({ query, expected, ...(intent !== undefined ? { intent } : {}) });
	}
	const needsSurface = rows.some((row) => row.expected.anda !== undefined);
	if (needsSurface && surface === null) return null;
	return { surface, rows };
}

/** Reads and parses the golden-set file. Missing, unreadable, larger than {@link GOLDEN_SET_MAX_BYTES}, not JSON, or not the shape: `null`. */
export function loadGoldenSet(path: string): GoldenSet | null {
	try {
		const stat = statSync(path);
		if (!stat.isFile() || stat.size > GOLDEN_SET_MAX_BYTES) return null;
		const buffer = readFileSync(path);
		if (buffer.length > GOLDEN_SET_MAX_BYTES) return null;
		const parsed: unknown = JSON.parse(buffer.toString("utf8"));
		return parseGoldenSet(parsed);
	} catch {
		return null;
	}
}
