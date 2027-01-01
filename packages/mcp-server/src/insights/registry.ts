/**
 * The insight registry (docs/insights.md): every batch's insights, the authority gate, the argument check, the deadline and the row
 * bound and redaction every answer passes through. `insight_list`, `insight_run`, `GET /insights` and the CLI all come through here.
 */
import { z } from "zod";
import { redact } from "../redact.ts";
import { BATCH1 } from "./batch1.ts";
import { BATCH2 } from "./batch2.ts";
import { BATCH3 } from "./batch3.ts";
import { BATCH4 } from "./batch4.ts";
import { BATCH5 } from "./batch5.ts";
import { BATCH6 } from "./batch6.ts";
import type { InsightCaller, InsightSources } from "./sources.ts";
import type { Insight, InsightAuthority, InsightOutput, Row } from "./types.ts";
import type { Surface } from "../types.ts";

export const MAX_INSIGHT_ROWS = 50;
export const DEFAULT_INSIGHT_ROWS = 20;
export const INSIGHT_TIMEOUT_MS = 15_000;
const CELL_MAX = 300;

export const INSIGHTS: readonly Insight[] = [...BATCH1, ...BATCH2, ...BATCH3, ...BATCH4, ...BATCH5, ...BATCH6];

const argsSchema = z.strictObject({
	repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).optional(),
	scope: z.string().min(1).max(200).optional(),
	ref: z.string().min(1).max(128).optional(),
	graph_id: z.string().min(1).max(128).optional(),
	pr_url: z.string().min(1).max(300).optional(),
	limit: z.coerce.number().int().min(1).max(MAX_INSIGHT_ROWS).default(DEFAULT_INSIGHT_ROWS),
});

export interface InsightSummary {
	id: string;
	title: string;
	sources: readonly string[];
	requires: InsightAuthority;
	/** Whether this caller holds the authority to run it. */
	allowed: boolean;
}

const refusedBy = (requires: InsightAuthority, caller: InsightCaller): "unauthenticated" | "operator-required" | null =>
	caller.surface === null ? "unauthenticated" : requires === "operator" && !caller.isOperator ? "operator-required" : null;

export function listInsights(caller: InsightCaller, insights: readonly Insight[] = INSIGHTS): InsightSummary[] {
	return insights.map(({ id, title, sources, requires }) => ({ id, title, sources, requires, allowed: refusedBy(requires, caller) === null }));
}

export type InsightAnswer =
	| (InsightOutput & { ok: true; id: string; title: string; sources: readonly string[]; truncated: boolean })
	| { ok: false; status: 400 | 401 | 403 | 404; reason: "unknown-insight" | "unauthenticated" | "operator-required" | "repo-not-granted" | "invalid-args"; problem: string };

export interface InsightRunDeps {
	caller: InsightCaller;
	/** Builds the ports for an authenticated caller; never called for a refused one. `deadline` aborts when the run times out. */
	sources: (caller: InsightCaller & { surface: Surface }, deadline: AbortSignal) => InsightSources;
	now?: number;
	timeoutMs?: number;
	insights?: readonly Insight[];
}

/** Redacts and caps every text cell. Redaction runs first: cutting first could leave a secret's prefix that no pattern matches. */
function cleanRow(row: Row): Row {
	return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === "string" ? redact(value).slice(0, CELL_MAX) : value]));
}

export async function runInsight(id: string, rawArgs: unknown, deps: InsightRunDeps): Promise<InsightAnswer> {
	const insight = (deps.insights ?? INSIGHTS).find((candidate) => candidate.id === id);
	if (insight === undefined) return { ok: false, status: 404, reason: "unknown-insight", problem: "no insight has that id; insight_list names them" };
	const { surface, isOperator } = deps.caller;
	const refusal = refusedBy(insight.requires, deps.caller);
	if (surface === null || refusal !== null) {
		return refusal === "operator-required"
			? { ok: false, status: 403, reason: refusal, problem: `${insight.id} reads an operator-only source, so it needs an operator token` }
			: { ok: false, status: 401, reason: "unauthenticated", problem: "insights are read under an authenticated surface" };
	}
	const args = argsSchema.safeParse(rawArgs ?? {});
	if (!args.success) return { ok: false, status: 400, reason: "invalid-args", problem: args.error.issues.map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`).join("; ") };
	const deadline = new AbortController();
	const sources = deps.sources({ surface, isOperator }, deadline.signal);
	if (args.data.repo !== undefined && (await sources.repoRefusal(args.data.repo)) !== null) {
		return { ok: false, status: 403, reason: "repo-not-granted", problem: "that repository is not granted to this surface" };
	}
	const failed = (reason: string): InsightOutput => ({ state: "unavailable", reason, columns: [], rows: [], summary: "The insight did not finish." });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<InsightOutput>((resolve) => {
		timer = setTimeout(() => {
			deadline.abort();
			resolve(failed("timeout"));
		}, deps.timeoutMs ?? INSIGHT_TIMEOUT_MS);
	});
	let output: InsightOutput;
	try {
		output = await Promise.race([insight.run({ sources, now: deps.now ?? Date.now() }, args.data), late]);
	} catch (cause) {
		output = failed(cause instanceof Error ? cause.message : String(cause));
	} finally {
		clearTimeout(timer);
	}
	return {
		ok: true,
		id: insight.id,
		title: insight.title,
		sources: insight.sources,
		state: output.state,
		...(output.reason === undefined ? {} : { reason: redact(output.reason).slice(0, CELL_MAX) }),
		columns: output.columns,
		rows: output.rows.slice(0, args.data.limit).map(cleanRow),
		summary: redact(output.summary).slice(0, CELL_MAX),
		truncated: output.rows.length > args.data.limit,
	};
}
