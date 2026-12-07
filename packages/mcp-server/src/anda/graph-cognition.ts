/**
 * Graph-state cognition mappers/planners for the Cognitive Nexus (Anda Brain) integration.
 *
 * Pure functions only: no I/O, no port calls. Each mapper turns caller-owned facts into the
 * nexus's own input shapes ({@link ObserveInput}) or into small deterministic candidate records
 * a caller can act on. Invalid input is skipped or answered with `null` / an empty list —
 * never thrown, never guessed into a fallback space.
 *
 * - F6 (docs formation): {@link docObserveInputs} maps document references to observations in
 *   the surface's own space, keyed by {@link docJoinKey} so a re-formed document replays.
 * - F7 (graph-state cognition): {@link graphEventObserve} maps graph claim/complete/release
 *   events to Commitment observations (open / done / released).
 * - F8 (attention → steering): {@link attentionDirectives} ranks attention items into steering
 *   candidates, overdue first, capped.
 * - F15 (steering cognition): {@link steeringObserveInput} records a directive against the
 *   existing steering-state vocabulary; {@link recallQueryForDirective} and
 *   {@link summarizeDirectiveOutcomes} fetch and summarise outcomes of similar past directives.
 */
import { createHash } from "node:crypto";
import { spaceForSurface, type AttentionKind, type AttentionItem, type ObserveInput, type RecallHit } from "./port.ts";

/** Longest observation text these mappers ever form; excerpts/summaries are truncated to fit. */
const TEXT_MAX_CHARS = 20_000;
/** Longest recall query {@link recallQueryForDirective} ever forms. */
const QUERY_MAX_CHARS = 2_000;
/** Most steering candidates {@link attentionDirectives} ever returns. */
const DIRECTIVES_MAX = 20;
/** A content hash must be exactly 64 hex characters before a document may be formed from it. */
const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

/** One string on one line: every CR/LF run becomes a single space. */
function singleLine(text: string): string {
	return text.replace(/[\r\n]+/g, " ");
}

/** `prefix + body`, with `body` (and, if it alone overflows, `prefix`) truncated so the result fits `cap`. */
function fitText(prefix: string, body: string, cap: number): string {
	if (prefix.length >= cap) return prefix.slice(0, cap);
	return prefix + body.slice(0, cap - prefix.length);
}

// ---------------------------------------------------------------------------
// F6: docs formation
// ---------------------------------------------------------------------------

/** One document reference to form into memory: where it lives, what it hashes to, and how it reads. */
export interface DocReference {
	path: string;
	contentSha256: string;
	title: string;
	excerpt: string;
}

/** The join key of one document revision: SHA-256 hex over `path + contentSha256`. */
export function docJoinKey(path: string, contentSha256: string): string {
	return createHash("sha256").update(`${path}${contentSha256}`).digest("hex");
}

/**
 * Form document references into observations for `surface`'s space. A null or invalid surface
 * yields `[]` (no space, no fallback). A reference whose `contentSha256` is not 64 hex chars is
 * skipped; duplicate `(path, contentSha256)` references are deduped, first wins. Each text is one
 * line — `doc <path> sha256:<hash> — <title>: <excerpt>` — capped at 20,000 chars with the
 * excerpt truncated to fit, and each observation replays under `doc:<docJoinKey>`.
 */
export function docObserveInputs(docs: readonly DocReference[], surface: string | null): ObserveInput[] {
	if (!Array.isArray(docs) || typeof surface !== "string") return [];
	const space = spaceForSurface(surface);
	if (space === null) return [];
	const seen = new Set<string>();
	const inputs: ObserveInput[] = [];
	for (const doc of docs) {
		if (doc === null || typeof doc !== "object") continue;
		const { path, contentSha256, title, excerpt } = doc;
		if (typeof path !== "string" || typeof title !== "string" || typeof excerpt !== "string") continue;
		if (typeof contentSha256 !== "string" || !SHA256_HEX_PATTERN.test(contentSha256)) continue;
		const joinKey = docJoinKey(path, contentSha256);
		if (seen.has(joinKey)) continue;
		seen.add(joinKey);
		const prefix = `doc ${singleLine(path)} sha256:${contentSha256} — ${singleLine(title)}: `;
		inputs.push({
			space,
			text: fitText(prefix, singleLine(excerpt), TEXT_MAX_CHARS),
			actor: surface,
			idempotencyKey: `doc:${joinKey}`,
		});
	}
	return inputs;
}

// ---------------------------------------------------------------------------
// F7: graph-state cognition
// ---------------------------------------------------------------------------

/** The graph events that move a Commitment in memory. Closed. */
export type GraphEventKind = "graph_claim" | "graph_complete" | "graph_release";

/** One graph-state event: a node claimed, completed, or released by one surface. */
export interface GraphEvent {
	kind: GraphEventKind;
	graphId: string;
	nodeId: string;
	surface: string;
	summary: string;
}

const COMMITMENT_MARK: Readonly<Record<GraphEventKind, string>> = {
	graph_claim: "commitment open",
	graph_complete: "commitment done",
	graph_release: "commitment released",
};

/**
 * Map one graph event to the Commitment observation it forms in the surface's space:
 * `commitment open|done|released graph <g> node <n> by <surface>: <summary>` (one line, capped
 * at 20,000 chars). Returns null on an invalid surface, an unknown kind, or an empty graph/node
 * id. Replays under `graph:<kind>:<graphId>:<nodeId>`.
 */
export function graphEventObserve(event: GraphEvent): ObserveInput | null {
	if (event === null || typeof event !== "object") return null;
	const { kind, graphId, nodeId, surface, summary } = event;
	if (typeof surface !== "string") return null;
	const space = spaceForSurface(surface);
	if (space === null) return null;
	if (typeof graphId !== "string" || graphId.trim() === "") return null;
	if (typeof nodeId !== "string" || nodeId.trim() === "") return null;
	if (typeof summary !== "string") return null;
	const mark: string | undefined = COMMITMENT_MARK[kind];
	if (mark === undefined) return null;
	const prefix = `${mark} graph ${singleLine(graphId)} node ${singleLine(nodeId)} by ${surface}: `;
	return {
		space,
		text: fitText(prefix, singleLine(summary), TEXT_MAX_CHARS),
		actor: surface,
		idempotencyKey: `graph:${kind}:${graphId}:${nodeId}`,
	};
}

// ---------------------------------------------------------------------------
// F8: attention → steering
// ---------------------------------------------------------------------------

/** One steering candidate ranked from an attention item: what to steer on, and whether it is due. */
export interface AttentionDirective {
	id: string;
	kind: AttentionKind;
	text: string;
	due: boolean;
}

/**
 * Rank attention items into steering candidates. An item is `due` when its `dueAt` parses and
 * lands at or before `nowMs + horizonMs`. Ordering: dated items first by `dueAt` ascending — so
 * overdue items lead, then due-soon, then future — with input order breaking ties; items whose
 * `dueAt` is null or unparseable are not due and are retained last, in input order. Duplicates
 * by `id` are deduped (first wins) and the result is capped at 20.
 */
export function attentionDirectives(
	items: readonly AttentionItem[],
	opts: { nowMs: number; horizonMs: number },
): AttentionDirective[] {
	if (!Array.isArray(items)) return [];
	const nowMs = typeof opts?.nowMs === "number" && Number.isFinite(opts.nowMs) ? opts.nowMs : 0;
	const horizonMs = typeof opts?.horizonMs === "number" && Number.isFinite(opts.horizonMs) ? opts.horizonMs : 0;
	const dueByMs = nowMs + horizonMs;
	const seen = new Set<string>();
	const dated: { directive: AttentionDirective; dueAtMs: number; index: number }[] = [];
	const undated: AttentionDirective[] = [];
	items.forEach((item, index) => {
		if (item === null || typeof item !== "object") return;
		if (typeof item.id !== "string" || typeof item.kind !== "string" || typeof item.text !== "string") return;
		if (seen.has(item.id)) return;
		seen.add(item.id);
		const dueAtMs = typeof item.dueAt === "string" ? Date.parse(item.dueAt) : Number.NaN;
		if (Number.isNaN(dueAtMs)) {
			undated.push({ id: item.id, kind: item.kind, text: item.text, due: false });
			return;
		}
		dated.push({
			directive: { id: item.id, kind: item.kind, text: item.text, due: dueAtMs <= dueByMs },
			dueAtMs,
			index,
		});
	});
	dated.sort((a, b) => a.dueAtMs - b.dueAtMs || a.index - b.index);
	return [...dated.map((entry) => entry.directive), ...undated].slice(0, DIRECTIVES_MAX);
}

// ---------------------------------------------------------------------------
// F15: steering cognition
// ---------------------------------------------------------------------------

/** The existing steering-state vocabulary (same closed set the steering sessions carry). */
export const STEERING_STATES = ["ACTIVE", "CONTEXT_REFRESH", "PAUSED", "RESUMED"] as const;
export type SteeringState = (typeof STEERING_STATES)[number];

/**
 * Record one directive against a steering state in the surface's space:
 * `steering <state> directive <id> by <surface>: <text>` (one line, capped at 20,000 chars).
 * Returns null on an invalid surface, a state outside {@link STEERING_STATES}, or an empty
 * directive id/text. Replays under `steering:<state>:<id>`.
 */
export function steeringObserveInput(
	state: SteeringState,
	directive: { id: string; text: string },
	surface: string,
): ObserveInput | null {
	if (!(STEERING_STATES as readonly string[]).includes(state)) return null;
	if (directive === null || typeof directive !== "object") return null;
	if (typeof directive.id !== "string" || directive.id.trim() === "") return null;
	if (typeof directive.text !== "string" || directive.text.trim() === "") return null;
	if (typeof surface !== "string") return null;
	const space = spaceForSurface(surface);
	if (space === null) return null;
	const prefix = `steering ${state} directive ${singleLine(directive.id)} by ${surface}: `;
	return {
		space,
		text: fitText(prefix, singleLine(directive.text), TEXT_MAX_CHARS),
		actor: surface,
		idempotencyKey: `steering:${state}:${directive.id}`,
	};
}

/**
 * The recall query for fetching outcomes of directives similar to `text`: trimmed, interior
 * whitespace collapsed to single spaces, capped at 2,000 chars. Non-string input yields `""`.
 */
export function recallQueryForDirective(text: string): string {
	if (typeof text !== "string") return "";
	return text.trim().replace(/\s+/g, " ").slice(0, QUERY_MAX_CHARS).trimEnd();
}

/** The outcome tally of past-directive recall hits: how many, and how many per asserting actor. */
export interface DirectiveOutcomeSummary {
	total: number;
	byActor: Record<string, number>;
}

/**
 * Summarise recall hits for similar past directives. `total` counts every hit; `byActor` counts
 * hits per actor (a hit with no actor counts under `"unknown"`, so the counts always sum to
 * `total`), with keys in deterministic sorted order.
 */
export function summarizeDirectiveOutcomes(hits: readonly RecallHit[]): DirectiveOutcomeSummary {
	if (!Array.isArray(hits)) return { total: 0, byActor: {} };
	const counts = new Map<string, number>();
	let total = 0;
	for (const hit of hits) {
		if (hit === null || typeof hit !== "object") continue;
		total += 1;
		const actor = typeof hit.actor === "string" && hit.actor !== "" ? hit.actor : "unknown";
		counts.set(actor, (counts.get(actor) ?? 0) + 1);
	}
	const byActor: Record<string, number> = {};
	for (const actor of [...counts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
		byActor[actor] = counts.get(actor) as number;
	}
	return { total, byActor };
}
