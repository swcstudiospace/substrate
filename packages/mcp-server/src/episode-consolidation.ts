/**
 * Episodic-to-semantic consolidation (v1.18 phase 121, NF17). Groups recent memory entries whose vectors are alike, composes
 * ONE summary per group client-side (the Hindsight 0.9.1 API has no reflect endpoint, so nothing is asked of it), and observes the
 * summary to the Cognitive Nexus when the mode is `enforce`.
 *
 * Safety: a summary names the ids of the entries it came from (provenance) or it is not made; an observe is keyed by a hash of the
 * member ids and the surface's space, so a rerun over the same group is the same idempotent observe; a group needs at least
 * `minMembers` entries; shadow plans but writes nothing. This is the only v1.18 feature that writes to the Nexus.
 */
import { createHash } from "node:crypto";
import type { NexusPort } from "./anda/port.ts";
import { redact } from "./redact.ts";
import { cosine } from "./recall-enhance.ts";

export interface EpisodeEntry {
	id: string;
	text: string;
	vector: readonly number[];
	createdAt: string;
}

export interface EpisodeGroup {
	members: EpisodeEntry[];
}

export interface ClusterOptions {
	/** Cosine at or above which an entry joins a group (against the group's first member). Default 0.9. */
	threshold?: number | undefined;
	minMembers?: number | undefined;
	maxMembers?: number | undefined;
}

/** Greedy single-pass clustering in input order against each group's seed. Deterministic. Groups under `minMembers` are dropped. */
export function clusterEpisodes(entries: readonly EpisodeEntry[], options: ClusterOptions = {}): EpisodeGroup[] {
	const threshold = options.threshold ?? 0.9;
	const min = options.minMembers ?? 3;
	const max = options.maxMembers ?? 8;
	const groups: EpisodeGroup[] = [];
	for (const entry of entries) {
		const home = groups.find((g) => g.members.length < max && cosine((g.members[0] as EpisodeEntry).vector, entry.vector) >= threshold);
		if (home === undefined) groups.push({ members: [entry] });
		else home.members.push(entry);
	}
	return groups.filter((g) => g.members.length >= min);
}

export const SUMMARY_MAX_CHARS = 900;

export interface ComposedSummary {
	text: string;
	memberIds: string[];
	idempotencyKey: string;
}

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/**
 * One summary per group: the member sentences, oldest first, cut to a budget, followed by the member ids. Returns null when the
 * group has no provenance to name (no ids) or when composing leaves no text.
 */
export function composeSummary(group: EpisodeGroup, space: string): ComposedSummary | null {
	const ordered = [...group.members].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
	const ids = ordered.map((m) => m.id).filter((id) => id !== "");
	if (ids.length === 0) return null;
	const each = Math.max(60, Math.floor((SUMMARY_MAX_CHARS - 80) / ordered.length));
	const body = ordered.map((m) => clip(m.text.replace(/\s+/g, " ").trim(), each)).filter((t) => t !== "").join(" | ");
	if (body === "") return null;
	const text = `Consolidated from ${ids.length} similar memories: ${body} [sources: ${ids.join(", ")}]`;
	const key = `consolidate:${createHash("sha256").update(`${space}\u0000${[...ids].sort().join(",")}`).digest("hex").slice(0, 32)}`;
	// The text of a standing entry was redacted when it was written; the summary is redacted again, because it leaves for another store.
	return { text: redact(clip(text, SUMMARY_MAX_CHARS + 200)), memberIds: ids, idempotencyKey: key };
}

export type ConsolidationMode = "off" | "shadow" | "enforce";

export interface ConsolidationReport {
	groups: number;
	planned: number;
	observed: number;
	refused: number;
	failed: number;
}

/**
 * One consolidation round over `entries`. Off does nothing. Shadow plans every summary and writes none. Enforce observes each one
 * through the port and counts the nexus's answer; it never throws and stops at the first `breaker-open`.
 */
export async function runConsolidation(input: { mode: ConsolidationMode; entries: readonly EpisodeEntry[]; space: string; actor: string; port: Pick<NexusPort, "observe">; options?: ClusterOptions }): Promise<ConsolidationReport> {
	const report: ConsolidationReport = { groups: 0, planned: 0, observed: 0, refused: 0, failed: 0 };
	if (input.mode === "off") return report;
	const groups = clusterEpisodes(input.entries, input.options);
	report.groups = groups.length;
	for (const group of groups) {
		const summary = composeSummary(group, input.space);
		if (summary === null) continue;
		report.planned += 1;
		if (input.mode === "shadow") continue;
		const result = await input.port.observe({ space: input.space, text: summary.text, actor: input.actor, idempotencyKey: summary.idempotencyKey });
		if (result.ok) report.observed += 1;
		else if (result.reason === "input-refused" || result.reason === "space-refused" || result.reason === "not-configured") report.refused += 1;
		else {
			report.failed += 1;
			if (result.reason === "breaker-open") break;
		}
	}
	return report;
}
