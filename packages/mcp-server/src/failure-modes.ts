/**
 * The failure-mode library (Substrate 40 F32): every loop failure distilled into a pattern entry, and new loops pre-flighted against the patterns already known.
 *
 * A failure is recorded with its class (stall, churn, gate-fail, budget, infra, conflict, spec, other), where it happened (phase, tool) and what it said. The message is *distilled*: redacted, then
 * normalised (URLs, ids, paths and numbers replaced by placeholders, whitespace collapsed) so two runs of the same failure with different run ids collapse into one pattern. The pattern key is the
 * hash of the class and the normalised message. Each record is one reserved `failure.record` note on the chain `failure-library`; the library is the fold of that chain: per pattern the count, first and
 * last time, how many loops hit it, where (phase and tool histograms), the latest exemplar and the remedies people recorded.
 *
 * Pre-flight is the question a new loop asks before it runs: which known patterns look like what I am about to do (its phase, its tool, its class of work, a description)? Relevance is scored from
 * the phase and tool matches, the word overlap with the pattern and how often it has happened; a pattern must be relevant on its own (a tool match, a phase match it has hit twice or more, or a text
 * overlap), never merely popular. The risk says how loudly to warn.
 *
 * Pure: the input check, the distillation, the fold and the pre-flight.
 */
import { createHash } from "node:crypto";
import { envFlag } from "./env-flag.ts";
import { contentWords, jaccard } from "./gate-precedent.ts";
import { redact } from "./redact.ts";

export const FAILURE_ACTION = "failure.record";
export const FAILURE_SESSION = "failure-library";
export const FAILURE_WINDOW = 500;
export const FAILURE_MESSAGE_MAX = 240;

/** `SUBSTRATE_FAILURE_MODES`: off unless a truthy switch (1, true, yes, on). */
export function failureModesFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export const FAILURE_CLASSES = ["budget", "churn", "conflict", "gate-fail", "infra", "other", "spec", "stall"] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** The message with what varies between runs of the same failure replaced, so the same failure always reads the same. */
export function normaliseMessage(text: string): string {
	return redact(text)
		.toLowerCase()
		.replace(/https?:\/\/\S+/g, "<url>")
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<id>")
		.replace(/\b[0-9a-f]{7,64}\b/g, "<id>")
		.replace(/(?:^|[\s(])(?:\/|\.\/|~\/)?(?:[\w.-]+\/)+[\w.-]+/g, (match) => `${/^[\s(]/.test(match) ? match[0] : ""}<path>`)
		.replace(/\b\d+(?:\.\d+)?\b/g, "<n>")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 160);
}

export const patternKeyOf = (cls: FailureClass, normalised: string): string => createHash("sha256").update(`${cls}|${normalised}`).digest("hex").slice(0, 16);

export interface FailureFields {
	graph_id: string | null;
	node_id: string | null;
	phase: string | null;
	tool: string | null;
	cls: FailureClass;
	message: string;
	remedy: string | null;
	normalised: string;
	pattern: string;
}

export type FailureParse = { ok: true; value: FailureFields } | { ok: false; problem: string };

export function parseFailure(input: { graph_id?: unknown; node_id?: unknown; phase?: unknown; tool?: unknown; class?: unknown; message?: unknown; remedy?: unknown }): FailureParse {
	if (!FAILURE_CLASSES.includes(input.class as FailureClass)) return { ok: false, problem: `class must be one of ${FAILURE_CLASSES.join(", ")}` };
	if (typeof input.message !== "string" || input.message.trim().length < 4) return { ok: false, problem: "message is required (at least 4 characters)" };
	const name = (value: unknown, label: string, re: RegExp): string | null | { problem: string } => {
		if (value === undefined || value === null) return null;
		return typeof value === "string" && re.test(value) ? value : { problem: `${label} is malformed` };
	};
	const graph = name(input.graph_id, "graph_id", ID_RE);
	const node = name(input.node_id, "node_id", /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/);
	const phase = name(input.phase, "phase", NAME_RE);
	const tool = name(input.tool, "tool", NAME_RE);
	for (const value of [graph, node, phase, tool]) if (value !== null && typeof value === "object") return { ok: false, problem: value.problem };
	const message = redact(input.message.trim()).slice(0, FAILURE_MESSAGE_MAX);
	const normalised = normaliseMessage(input.message);
	if (normalised.replace(/<[a-z]+>/g, "").replace(/[^a-z]/g, "").length < 3) return { ok: false, problem: "message says nothing once its ids and numbers are removed" };
	const remedy = typeof input.remedy === "string" && input.remedy.trim() !== "" ? redact(input.remedy.trim()).slice(0, FAILURE_MESSAGE_MAX) : null;
	const cls = input.class as FailureClass;
	return { ok: true, value: { graph_id: graph as string | null, node_id: node as string | null, phase: phase as string | null, tool: tool as string | null, cls, message, remedy, normalised, pattern: patternKeyOf(cls, normalised) } };
}

export interface FailureRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

export interface Pattern {
	pattern: string;
	cls: FailureClass;
	normalised: string;
	exemplar: string;
	count: number;
	/** Loops that hit it. */
	loops: number;
	first_seen: string;
	last_seen: string;
	phases: Record<string, number>;
	tools: Record<string, number>;
	/** Newest first, at most three distinct. */
	remedies: string[];
}

/** Folds the records, oldest first, into the library. The same failure on the same loop and node recorded again (a retry) counts once. */
export function foldLibrary(rows: readonly FailureRow[]): Pattern[] {
	const patterns = new Map<string, Pattern & { graphs: Set<string> }>();
	const seen = new Set<string>();
	for (const row of rows) {
		const p = row.payload;
		if (p["action"] !== FAILURE_ACTION || typeof p["pattern"] !== "string" || !FAILURE_CLASSES.includes(p["class"] as FailureClass) || typeof p["normalised"] !== "string") continue;
		const graph = typeof p["graph_id"] === "string" ? p["graph_id"] : null;
		const node = typeof p["node_id"] === "string" ? p["node_id"] : null;
		const dedupe = `${p["pattern"]}|${graph ?? ""}|${node ?? ""}`;
		if (graph !== null && seen.has(dedupe)) {
			const existing = patterns.get(p["pattern"]);
			const remedy = typeof p["remedy"] === "string" ? p["remedy"] : null;
			if (existing !== undefined && remedy !== null) existing.remedies = [remedy, ...existing.remedies.filter((r) => r !== remedy)].slice(0, 3);
			continue;
		}
		seen.add(dedupe);
		let entry = patterns.get(p["pattern"]);
		if (entry === undefined) {
			entry = { pattern: p["pattern"], cls: p["class"] as FailureClass, normalised: p["normalised"], exemplar: "", count: 0, loops: 0, first_seen: row.ts, last_seen: row.ts, phases: {}, tools: {}, remedies: [], graphs: new Set() };
			patterns.set(p["pattern"], entry);
		}
		entry.count += 1;
		entry.last_seen = row.ts;
		if (typeof p["message"] === "string") entry.exemplar = p["message"];
		if (graph !== null) entry.graphs.add(graph);
		if (typeof p["phase"] === "string") entry.phases[p["phase"]] = (entry.phases[p["phase"]] ?? 0) + 1;
		if (typeof p["tool"] === "string") entry.tools[p["tool"]] = (entry.tools[p["tool"]] ?? 0) + 1;
		if (typeof p["remedy"] === "string") entry.remedies = [p["remedy"], ...entry.remedies.filter((r) => r !== p["remedy"])].slice(0, 3);
	}
	return [...patterns.values()].map(({ graphs, ...entry }) => ({ ...entry, loops: graphs.size })).sort((a, b) => b.count - a.count || b.last_seen.localeCompare(a.last_seen) || a.pattern.localeCompare(b.pattern));
}

export interface Descriptor {
	phase?: string | undefined;
	tool?: string | undefined;
	cls?: FailureClass | undefined;
	text?: string | undefined;
}

export interface Hit {
	pattern: Pattern;
	score: number;
	why: string[];
}

export interface Preflight {
	risk: "high" | "medium" | "low" | "none";
	hits: Hit[];
	considered: number;
}

/** Scores the known patterns against a loop about to run. Returns the five most relevant; a pattern that is merely frequent is never returned. */
export function preflight(descriptor: Descriptor, library: readonly Pattern[]): Preflight {
	const words = descriptor.text === undefined ? new Set<string>() : contentWords(descriptor.text);
	const hits: Hit[] = [];
	for (const pattern of library) {
		const why: string[] = [];
		let score = 0;
		const toolHit = descriptor.tool !== undefined && (pattern.tools[descriptor.tool] ?? 0) > 0;
		const phaseCount = descriptor.phase === undefined ? 0 : (pattern.phases[descriptor.phase] ?? 0);
		const overlap = words.size === 0 ? 0 : jaccard(words, contentWords(`${pattern.normalised} ${pattern.exemplar}`));
		if (toolHit) {
			score += 2;
			why.push(`hit with ${descriptor.tool}`);
		}
		if (phaseCount > 0) {
			score += 2;
			why.push(`hit in ${descriptor.phase} (${phaseCount}x)`);
		}
		if (descriptor.cls !== undefined && pattern.cls === descriptor.cls) {
			score += 1;
			why.push(`class ${descriptor.cls}`);
		}
		if (overlap > 0) {
			score += overlap * 3;
			if (overlap >= 0.4) why.push(`its wording resembles this work (${Math.round(overlap * 100)} %)`);
		}
		const relevant = toolHit || phaseCount >= 2 || overlap >= 0.4;
		if (!relevant) continue;
		score += Math.log2(1 + pattern.count) * 0.5;
		hits.push({ pattern, score: Math.round(score * 1000) / 1000, why });
	}
	hits.sort((a, b) => b.score - a.score || b.pattern.count - a.pattern.count || a.pattern.pattern.localeCompare(b.pattern.pattern));
	const top = hits.slice(0, 5);
	const strong = top.some((hit) => hit.pattern.count >= 3 && ((descriptor.tool !== undefined && (hit.pattern.tools[descriptor.tool] ?? 0) > 0 && descriptor.phase !== undefined && (hit.pattern.phases[descriptor.phase] ?? 0) > 0) || hit.why.some((reason) => reason.startsWith("its wording") && jaccard(words, contentWords(`${hit.pattern.normalised} ${hit.pattern.exemplar}`)) >= 0.6)));
	const risk: Preflight["risk"] = top.length === 0 ? "none" : strong ? "high" : top.some((hit) => hit.pattern.count >= 2) ? "medium" : "low";
	return { risk, hits: top, considered: library.length };
}
