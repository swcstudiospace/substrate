/**
 * Write-admission scoring (MF24, `SUBSTRATE_MEMORY_ADMISSION`), and the near-duplicate key MF25 clusters on.
 *
 * Every new memory write is scored before it is stored: score = novelty × salience × source trust, each in [0, 1].
 * - novelty = 1 − the nearest standing entry's cosine similarity to the new text. The index keeps no vector per memory
 *   entry and TEI has no nearest-neighbour call, so the candidates come from the index's own full-text search over the
 *   same scope, and their TEI vectors are compared with the new text's. No candidate means novelty 1 with no embed
 *   call. A candidate whose normalised text equals the new one ({@link memoryNearKey}) is an exact duplicate: novelty 0,
 *   again with no embed call.
 * - salience = {@link SALIENCE_BY_KIND} for the entry's kind.
 * - source trust = {@link SOURCE_TRUST} for the trust level the write asks for. A level that is not in the table gets
 *   {@link UNKNOWN_SOURCE_TRUST}, below every value in it, so an unknown source is never admitted on the strength of a
 *   default.
 *
 * Decision: a score below {@link REJECT_BELOW} is reject, at or above {@link ADMIT_AT_OR_ABOVE} is admit, and anything
 * between is defer. A read that misses its deadline, a failing index or TEI, or a vector set that does not line up is
 * defer: never admit, never reject. Nothing here throws.
 *
 * Modes, applied by `governMemoryWrite` after the exactly-once claim (so a replayed key is answered from its record and
 * is never scored again):
 * - shadow: the decision is recorded on the reply and in its audit event; the write goes ahead exactly as with the flag off.
 * - enforce: a reject is refused as `denied` with reason `admission.rejected`; admit and defer write exactly as with the
 *   flag off.
 *
 * {@link memoryNearKey} is the key `wh_v_memory_clusters` computes in Databend (MF25): an md5 of the
 * `normalizeAssertion` form of the body. The warehouse view and this prefilter therefore agree on what "the same content"
 * means.
 *
 * Open items (not yet resolved):
 * - The live Databend DDL for `wh_v_memory_clusters` (md5 and the POSIX regexp functions) is unverified against a real warehouse.
 * - The candidate step is the index's full-text search, so a near-duplicate that changes one word may not be a candidate and scores
 *   novelty 1 (a known false-admit path). A vector index on memory entries would fix it; out of scope here.
 * - `memoryDedupeClusters` has no consumer yet. A report surface would be a served tool and needs the four placements in a later phase.
 * - Enforce refuses restatements of standing content in the same scope (an exact duplicate scores 0). This is intended, and off by default.
 */
import { createHash } from "node:crypto";
import type { EmbeddingResult } from "../embed.ts";
import { normalizeAssertion } from "../memory-contradiction.ts";
import type { MemoryKind, Trust } from "../types.ts";

export const WRITE_ADMISSION_MODES = ["off", "shadow", "enforce"] as const;
export type WriteAdmissionMode = (typeof WRITE_ADMISSION_MODES)[number];

/** Anything other than `shadow` or `enforce`, unset included, is off. */
export function parseWriteAdmissionMode(raw: string | undefined): WriteAdmissionMode {
	const mode = raw?.trim().toLowerCase() ?? "";
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

/** A score below this is rejected in enforce mode. */
export const REJECT_BELOW = 0.1;
/** A score at or above this is admitted. Between the two thresholds is defer. */
export const ADMIT_AT_OR_ABOVE = 0.3;
/** Deadline for the index's candidate search, in ms. Past it the decision is defer. */
export const ADMISSION_SEARCH_DEADLINE_MS = 250;
/** Deadline for the TEI embed of the new text and its candidates, in ms. Past it the decision is defer. */
export const ADMISSION_EMBED_DEADLINE_MS = 250;
/** The most standing entries one write is compared with. */
export const ADMISSION_CANDIDATES = 8;

/** Salience per memory kind: how much a standing entry of that kind matters to the next session that reads it. */
export const SALIENCE_BY_KIND: Readonly<Record<MemoryKind, number>> = {
	decision: 0.9,
	warning: 0.9,
	fact: 0.8,
	handoff: 0.7,
	todo: 0.6,
};

/** Source trust per trust level a write asks to be recorded at. The table is the policy; a change to it is a change to admission. */
export const SOURCE_TRUST: Readonly<Record<string, number>> = {
	"verified-by-test": 1,
	"human-confirmed": 0.9,
	"agent-claimed": 0.5,
};
/** The trust of a source kind that is not in {@link SOURCE_TRUST}: below every value in the table. */
export const UNKNOWN_SOURCE_TRUST = 0.25;
/** What the gate records a write at when the caller asks for no trust level. */
const DEFAULT_TRUST = "agent-claimed";

export type AdmissionDecision = "admit" | "defer" | "reject";

/** The decision for one new write, as the reply and the audit event carry it. */
export interface AdmissionRecord {
	mode: Exclude<WriteAdmissionMode, "off">;
	decision: AdmissionDecision;
	/** Null when the score could not be formed, which is always a defer. */
	score: number | null;
	/** Null when the score could not be formed. */
	novelty: number | null;
	salience: number;
	trust: number;
	/** Stable: `scored`, `no-candidates`, `exact-duplicate`, or a `novelty.*` reason for a defer that had no score. */
	reason: string;
}

/** The two reads the decision makes: the index's own search and the TEI door. Both are injected so the decision is testable. */
export interface AdmissionPorts {
	/** Texts of the standing entries in `scope` that the index's full-text search matches for `query`, newest first. */
	candidates(scope: string, query: string, limit: number): Promise<readonly string[]>;
	/** One TEI vector per text, in order. */
	embed(texts: readonly string[]): Promise<EmbeddingResult>;
}

export interface AdmissionInput {
	text: string;
	kind: MemoryKind;
	scope: string;
	/** The trust level the write asks for; undefined means the gate's default. */
	trust: Trust | undefined;
}

/** The near-duplicate key: an md5 of the normalised text, or null when no ASCII survives normalisation. */
export function memoryNearKey(text: string): string | null {
	const normalized = normalizeAssertion(text);
	return normalized === "" ? null : createHash("md5").update(normalized).digest("hex");
}

/** The trust a source kind carries. A kind that is not in the table gets the lowest trust. */
export function sourceTrust(source: string): number {
	const listed = Object.hasOwn(SOURCE_TRUST, source) ? SOURCE_TRUST[source] : undefined;
	return listed ?? UNKNOWN_SOURCE_TRUST;
}

/** novelty × salience × trust. Every factor is already in [0, 1]. */
export function admissionScore(parts: { novelty: number; salience: number; trust: number }): number {
	return parts.novelty * parts.salience * parts.trust;
}

export function decideAdmission(score: number): AdmissionDecision {
	if (score < REJECT_BELOW) return "reject";
	if (score >= ADMIT_AT_OR_ABOVE) return "admit";
	return "defer";
}

/** The cosine similarity of two vectors, clamped to [0, 1]. A zero vector is similar to nothing. */
function cosine(a: Float32Array, b: Float32Array): number {
	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < a.length; i++) {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		dot += x * y;
		normA += x * x;
		normB += y * y;
	}
	if (normA === 0 || normB === 0) return 0;
	return Math.min(1, Math.max(0, dot / Math.sqrt(normA * normB)));
}

type Settled<T> = { ok: true; value: T } | { ok: false };

/** `run` settled within `ms`. A rejection, a throw or a late settle is `ok: false`; the late call itself is not cancelled. */
async function within<T>(ms: number, run: () => Promise<T>): Promise<Settled<T>> {
	const late = Promise.withResolvers<Settled<T>>();
	const timer = setTimeout(() => late.resolve({ ok: false }), ms);
	const answer = Promise.resolve()
		.then(run)
		.then(
			(value): Settled<T> => ({ ok: true, value }),
			(): Settled<T> => ({ ok: false }),
		);
	try {
		return await Promise.race([answer, late.promise]);
	} finally {
		clearTimeout(timer);
	}
}

type Novelty = { ok: true; novelty: number; reason: string } | { ok: false; reason: string };

async function noveltyOf(input: AdmissionInput, ports: AdmissionPorts): Promise<Novelty> {
	const key = memoryNearKey(input.text);
	// Nothing ASCII to search by. An empty query would match every entry in the scope, so this is a defer, never a search.
	if (key === null) return { ok: false, reason: "novelty.unsearchable" };
	const query = normalizeAssertion(input.text);
	const found = await within(ADMISSION_SEARCH_DEADLINE_MS, () => ports.candidates(input.scope, query, ADMISSION_CANDIDATES));
	if (!found.ok) return { ok: false, reason: "novelty.search-unavailable" };
	const texts = found.value;
	if (texts.length === 0) return { ok: true, novelty: 1, reason: "no-candidates" };
	if (texts.some((text) => memoryNearKey(text) === key)) return { ok: true, novelty: 0, reason: "exact-duplicate" };
	const embedded = await within(ADMISSION_EMBED_DEADLINE_MS, () => ports.embed([input.text, ...texts]));
	if (!embedded.ok) return { ok: false, reason: "novelty.embed-unavailable" };
	const answer = embedded.value;
	if (!answer.ok) return { ok: false, reason: "novelty.embed-unavailable" };
	const vectors = answer.vectors;
	const target = vectors[0];
	if (target === undefined || vectors.length !== texts.length + 1) return { ok: false, reason: "novelty.embed-mismatch" };
	let nearest = 0;
	for (const other of vectors.slice(1)) {
		if (other.length !== target.length) return { ok: false, reason: "novelty.embed-mismatch" };
		nearest = Math.max(nearest, cosine(target, other));
	}
	return { ok: true, novelty: 1 - nearest, reason: "scored" };
}

/** Score one new write and say what the gate should do with it. Never throws; a failed read is a defer with no score. */
export async function judgeWrite(
	input: AdmissionInput,
	ports: AdmissionPorts,
	mode: Exclude<WriteAdmissionMode, "off">,
): Promise<AdmissionRecord> {
	const salience = SALIENCE_BY_KIND[input.kind];
	const trust = sourceTrust(input.trust ?? DEFAULT_TRUST);
	const novelty = await noveltyOf(input, ports);
	if (!novelty.ok) return { mode, decision: "defer", score: null, novelty: null, salience, trust, reason: novelty.reason };
	const score = admissionScore({ novelty: novelty.novelty, salience, trust });
	return { mode, decision: decideAdmission(score), score, novelty: novelty.novelty, salience, trust, reason: novelty.reason };
}

/** One row of `wh_v_memory_clusters`, as the dedupe report reads it. */
export interface NearKeyRow {
	entry_id: string;
	content_hash: string;
	near_key: string;
}

/** Entries whose normalised text is the same, so they are one piece of content. */
export interface DedupeCluster {
	near_key: string;
	entry_ids: string[];
	/** Distinct content hashes in the cluster. More than one means the same text was stored under different scopes or writers. */
	content_hashes: string[];
}

/** The clusters of two or more entries, ordered by key; entry ids and hashes sorted. A singleton is not a duplicate and is left out. */
export function memoryDedupeClusters(rows: readonly NearKeyRow[]): DedupeCluster[] {
	const groups = new Map<string, { entry_ids: string[]; hashes: Set<string> }>();
	for (const row of rows) {
		const group = groups.get(row.near_key) ?? { entry_ids: [], hashes: new Set<string>() };
		group.entry_ids.push(row.entry_id);
		group.hashes.add(row.content_hash);
		groups.set(row.near_key, group);
	}
	return [...groups]
		.filter(([, group]) => group.entry_ids.length > 1)
		.map(([near_key, group]) => ({ near_key, entry_ids: [...group.entry_ids].sort(), content_hashes: [...group.hashes].sort() }))
		.sort((a, b) => (a.near_key < b.near_key ? -1 : a.near_key > b.near_key ? 1 : 0));
}
