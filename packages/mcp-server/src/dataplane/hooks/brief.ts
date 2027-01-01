/**
 * The sessions and insights surfaces in a served brief: the per-request sections (CF-SESSIONS-03, 05, 13 and
 * CF-INSIGHTS-08, 10, 11), its delivery receipt (CF-SESSIONS-09) and the resume delta (10). All of it is inert while
 * those surfaces are not running.
 */
import type { BriefSection, BriefSectionId } from "../../brief-profile.ts";
import { settleWithinMs } from "../../cache-adaptive.ts";
import { DIGEST_LINE_TEXT_MAX } from "../../memory-digest.ts";
import { redact } from "../../redact.ts";
import type { Surface } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { composeFindingNotices, digestBatchFor, ownedBreachLines } from "../features/insights/index.ts";
import { noteBriefServed, resumeBrief } from "../features/sessions/index.ts";
import { sessionNoteLines, sessionsRun } from "./sessions.ts";

export interface BriefReader {
	readonly surface: Surface;
	readonly sessionId: string | null;
	readonly repo: string | null;
	readonly graphId: string | null;
	/** Memory digests are on for this server. */
	readonly digests: boolean;
}

export interface PlaneBrief {
	readonly sections: BriefSection[];
	/** The sections carry the digest, so the 24 hour window is left out. */
	readonly replacesDigest: boolean;
}

const section = (id: BriefSectionId, title: string, lines: readonly string[]): BriefSection => ({ id, lines: ["", title, ...lines], title, items: lines.map((text) => ({ text })) });

/** What the insights reads may take, inside the brief's own deadline (1200 ms by default). */
const INSIGHTS_BUDGET_MS = 500;

export async function planeBrief(engine: FeatureEngine | null, reader: BriefReader, budgetMs = INSIGHTS_BUDGET_MS): Promise<PlaneBrief> {
	const sections: BriefSection[] = [];
	let replacesDigest = false;
	if (engine === null) return { sections, replacesDigest };
	const { surface, sessionId } = reader;
	if (sessionId !== null) {
		const notes = await sessionNoteLines(engine, surface, sessionId);
		if (notes.length > 0) sections.push(section("observed", "This session", notes.map((line) => `- ${line}`)));
	}
	if (!engine.runs("insights")) return { sections, replacesDigest };
	const context = engine.serverContext();
	const until = performance.now() + budgetMs;
	const [notices, breaches, batch] = await Promise.all([
		sessionId === null ? null : composeFindingNotices(context, { surface, sessionId, repo: reader.repo, graphId: reader.graphId }, undefined, budgetMs),
		settleWithinMs(ownedBreachLines(context, surface), budgetMs),
		sessionId === null || !reader.digests ? null : digestBatchFor(context, surface, sessionId, undefined, until),
	]);
	const findings = [...(notices?.lines ?? []), ...(breaches.ok ? breaches.value : [])];
	if (findings.length > 0) sections.push(section("findings", "Findings and objectives", findings.map((line) => `- ${line}`)));
	if (batch === null) return { sections, replacesDigest };
	if (batch.fallback) {
		sections.push(section("digest", "Memory digest", ["- The delivery marks could not be read: the digest entries may repeat earlier ones."]));
	} else {
		replacesDigest = true;
		const lines = batch.entries.map((entry) => `- [${entry.kind}] ${entry.subject === null ? "" : `${entry.subject}: `}${redact(entry.text).replace(/\s+/g, " ").slice(0, DIGEST_LINE_TEXT_MAX)} (${entry.writer}, ${entry.scope})`);
		if (batch.dropped > 0) lines.push(`- ${batch.dropped} older entries were dropped from the backlog.`);
		// Offered means acknowledged by the session's next event: the compact profile must not cut it.
		if (lines.length > 0) sections.push({ ...section("digest", "Memory digest", lines), pinned: true });
	}
	return { sections, replacesDigest };
}

/** The brief sources each section is composed from. */
const SOURCE_SECTIONS: Readonly<Record<string, readonly string[]>> = { graph: ["graph", "nodes"], "recent actions": ["actions"], "open graphs": ["others"], memory: ["decisions", "warnings"] };

export interface ServedSections {
	readonly traceId: string;
	/** The trace id of the brief a resuming session still holds. */
	readonly sinceTraceId?: string | undefined;
	readonly surface: Surface;
	readonly sessionId: string;
	readonly repo: string | null;
	readonly etag: string;
	readonly sections: readonly BriefSection[];
	/** The brief sources that did not answer. */
	readonly failed: readonly string[];
}

export type Resume = { readonly mode: "full" } | { readonly mode: "delta"; readonly text: string };

/**
 * Records the receipt of one served brief. With `sinceTraceId` it answers the delta from that brief, or `full`; without
 * one it does not wait and answers null, as it does while the sessions surface is not running.
 */
export async function briefReceipt(engine: FeatureEngine | null, served: ServedSections): Promise<Resume | null> {
	if (!sessionsRun(engine)) return served.sinceTraceId === undefined ? null : { mode: "full" };
	const context = engine.serverContext();
	const noted = noteBriefServed(context, {
		traceId: served.traceId,
		surface: served.surface,
		sessionId: served.sessionId,
		repo: served.repo,
		etag: served.etag,
		sections: served.sections.map((entry) => ({ id: entry.id, lines: entry.lines, omitted: entry.unlisted ?? 0, memoryIds: entry.memoryIds ?? [] })),
		failed: served.failed.flatMap((source) => SOURCE_SECTIONS[source] ?? []),
	});
	const since = served.sinceTraceId;
	if (since === undefined) return null;
	try {
		await noted;
		const resumed = await resumeBrief(context, served.surface, served.sessionId, since, served.etag);
		if (resumed.mode === "full") return { mode: "full" };
		const moved = await engine.act({ surface: served.surface, isOperator: false, isServer: false }, "CF-SESSIONS-10", `${since}|${served.etag}`, "serve");
		if (!moved.ok) return { mode: "full" };
		return { mode: "delta", text: deltaText(since, resumed.delta, served.sections) };
	} catch {
		return { mode: "full" };
	}
}

function deltaText(since: string, delta: { readonly added: readonly string[]; readonly changed: readonly string[]; readonly removed: readonly string[] }, sections: readonly BriefSection[]): string {
	const lines = [`## Substrate brief: changes since ${since}`];
	const shown = new Set([...delta.added, ...delta.changed]);
	for (const entry of sections) if (shown.has(`section:${entry.id}`)) lines.push(...entry.lines);
	const rest = (label: string, values: readonly string[]): void => {
		if (values.length > 0) lines.push("", `${label}: ${values.join(", ")}`);
	};
	rest("Added", delta.added.filter((value) => !value.startsWith("section:")));
	rest("Changed", delta.changed.filter((value) => !value.startsWith("section:")));
	rest("Removed", delta.removed);
	if (lines.length === 1) lines.push("Nothing changed.");
	return lines.join("\n");
}
