#!/usr/bin/env bun
/**
 * Scheduled maintenance of the Langfuse project: health, scores, failing-trace
 * dataset curation, prompt hygiene, cost anomaly and retention prune.
 *
 * Dry-run by default: Langfuse is only read. `--apply` writes; `--apply-if-enabled`
 * (the systemd unit) writes only when LANGFUSE_MAINT_APPLY=1. Every run posts one
 * summary event to Substrate with counts and ids, never trace text.
 *
 * Routes follow the server major that `/api/public/health` reports: 4 and later use
 * Observations v2 and Metrics v2, older (self-hosted v3) use the trace, observation
 * and metrics v1 routes. See docs/runbooks/langfuse-maintenance.md.
 */
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { redact, redactValue } from "../packages/mcp-server/src/redact.ts";
import { resolveEmitBearer } from "./docs-golden.ts";
import { createLangfuseClient, isRecord, isSecureTransport, type LangfuseClient, LangfuseError, readLangfuseConfig } from "./langfuse-client.ts";

export const TASKS = ["health", "score", "curate", "prompts", "cost", "prune"] as const;
export type Task = (typeof TASKS)[number];

export const USAGE = `usage: bun scripts/langfuse-maintain.ts [${TASKS.join("|")} ...] [--apply | --apply-if-enabled] [--json]
  [--retention-days 90] [--max-delete 500] [--since-hours 24] [--max-traces 500] [--max-items 50] [--dataset substrate-maint-failures]
needs LANGFUSE_HOST, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY`;

export const KEEP_TAG = "keep";
const DELETE_BATCH = 50;
/** Traces younger than this may still be receiving spans, so they are not scored or curated yet. */
const SETTLE_MS = 15 * 60_000;
/**
 * Langfuse does not require UUIDs: a score id is any string of 1 to 800 characters without a carriage return
 * (`idSchema`), a dataset item id any string of 1 to 255 (`publicApiIdSchema`; unbounded on v3).
 */
const ID_HEX_CHARS = 32;
const DAY_MS = 86_400_000;
const REPORTED_IDS = 20;
/** A Langfuse trace id is any string the SDK chose; the summary event carries at most this much of one. */
const REPORTED_ID_CHARS = 200;
const ITEM_TEXT_MAX = 8_000;
const STALE_PROMPT_DAYS = 180;
const MANY_VERSIONS = 20;
const COST_BASELINE_DAYS = 14;
const COST_ANOMALY_FACTOR = 3;
const COST_ANOMALY_FLOOR_USD = 1;

export interface MaintainOptions {
	tasks: readonly Task[];
	apply: boolean;
	json: boolean;
	retentionDays: number;
	maxDelete: number;
	sinceHours: number;
	maxTraces: number;
	maxItems: number;
	dataset: string;
}

export interface MaintainIo {
	env: Record<string, string | undefined>;
	fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
	sleep: (ms: number) => Promise<void>;
	now: () => Date;
	stdout: (line: string) => void;
	stderr: (line: string) => void;
	/** First line of a token file, or null; the default reads the host's tokens directory. */
	readToken?: (path: string) => string | null;
}

interface Run {
	client: LangfuseClient;
	options: MaintainOptions;
	/** Server major 4 or later. */
	v4: boolean;
	now: Date;
}

interface TraceRow {
	id: string;
	timestamp: string;
	tags: string[];
	hasOutput: boolean;
}

/** Stable across runs, so a rerun upserts instead of adding a second score or dataset item. */
export function hashedId(...parts: string[]): string {
	return createHash("sha256").update(JSON.stringify(["substrate-maint", ...parts])).digest("hex").slice(0, ID_HEX_CHARS);
}

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
}

/**
 * Traces whose start is in [from, to), oldest first on v3 and newest first on v4 (which cannot reorder).
 * A v4 trace is its root observation. `visit` returns false to stop.
 */
async function scanTraces(run: Run, from: Date | null, to: Date, withOutput: boolean, visit: (trace: TraceRow) => boolean) {
	const inRange = (trace: TraceRow) => {
		const at = Date.parse(trace.timestamp);
		// Checked here as well as by the server: a prune must never act on a row outside the window.
		return trace.id !== "" && at < to.getTime() && (from === null || at >= from.getTime());
	};
	const row = (id: unknown, timestamp: unknown, source: Record<string, unknown>): TraceRow => ({
		id: text(id),
		timestamp: text(timestamp),
		tags: strings(source.tags),
		// Only meaningful when the output was asked for: the prune's scan never requests it.
		hasOutput: withOutput && (source.output ?? "") !== "",
	});
	const limit = run.v4 ? "500" : "100";
	const path = run.v4 ? "/api/public/v2/observations" : "/api/public/traces";
	const query: Record<string, string> = run.v4
		? { limit, isRootObservation: "true", toStartTime: to.toISOString(), fields: withOutput ? "core,basic,io,trace_context" : "core,basic,trace_context" }
		: { limit, toTimestamp: to.toISOString(), orderBy: "timestamp.asc", fields: withOutput ? "core,io" : "core" };
	if (from !== null) query[run.v4 ? "fromStartTime" : "fromTimestamp"] = from.toISOString();
	return run.client.scan(
		path,
		query,
		(raw) => {
			const trace = run.v4 ? row(raw.traceId, raw.startTime, raw) : row(raw.id, raw.timestamp, raw);
			return !inRange(trace) || visit(trace);
		},
		run.v4 ? "cursor" : "page",
	);
}

/**
 * The span score and curate work on: it ends one settle period ago. It reaches back one settle period more than
 * `--since-hours`, so the daily timer's start jitter leaves no gap; rescoring is an upsert and curation skips known traces.
 */
function settledWindow(run: Run): { from: Date; to: Date } {
	const to = run.now.getTime() - SETTLE_MS;
	return { from: new Date(to - run.options.sinceHours * 3_600_000 - SETTLE_MS), to: new Date(to) };
}

/** Trace id to its number of ERROR observations that started in [from, to). */
async function scanErrors(run: Run, from: Date, to: Date): Promise<{ errors: Map<string, number>; truncated: boolean }> {
	const errors = new Map<string, number>();
	// GetObservationsV1Query and Observations v2 both take fromStartTime/toStartTime (fromTimestamp is the v1 *trace* list).
	const query: Record<string, string> = { level: "ERROR", fromStartTime: from.toISOString(), toStartTime: to.toISOString(), limit: run.v4 ? "500" : "100" };
	const { truncated } = await run.client.scan(
		run.v4 ? "/api/public/v2/observations" : "/api/public/observations",
		query,
		(raw) => {
			const id = text(raw.traceId);
			const at = Date.parse(text(raw.startTime));
			// Checked here as well as by the server, so a row outside the window is never curated or scored.
			if (id !== "" && raw.level === "ERROR" && at >= from.getTime() && at < to.getTime()) errors.set(id, (errors.get(id) ?? 0) + 1);
			return true;
		},
		run.v4 ? "cursor" : "page",
	);
	return { errors, truncated };
}

/** Every trace id a dataset item points at. Throws on a partial read: the prune must not guess. */
async function datasetTraceIds(run: Run): Promise<Set<string>> {
	const ids = new Set<string>();
	const { truncated } = await run.client.scan("/api/public/dataset-items", { limit: "100" }, (item) => {
		if (typeof item.sourceTraceId === "string") ids.add(item.sourceTraceId);
		return true;
	});
	if (truncated) throw new Error("dataset items exceed the page cap; references are unknown");
	return ids;
}

export interface ScoreReport {
	traces: number;
	scores: number;
	written: number;
	/** The error list was cut off: only traces seen failing got `error_free` (false); no trace was scored true. */
	errorsTruncated: boolean;
}

/** A writing task puts its section in `out` before its first write, so a failure part way still reports what landed. */
async function scoreTask(run: Run, out: MaintainReport): Promise<void> {
	const { from, to } = settledWindow(run);
	const traces = new Map<string, TraceRow>();
	await scanTraces(run, from, to, true, (trace) => {
		if (!traces.has(trace.id)) traces.set(trace.id, trace);
		return traces.size < run.options.maxTraces;
	});
	// Errors up to the start of this run: a settled trace may have failed in a span that started recently.
	const failing = traces.size === 0 ? null : await scanErrors(run, from, run.now);
	const errorsTruncated = failing?.truncated ?? false;
	const report: ScoreReport = { traces: traces.size, scores: 0, written: 0, errorsTruncated };
	out.score = report;
	for (const trace of traces.values()) {
		const values: Array<[string, boolean]> = [["maint.has_output", trace.hasOutput]];
		// A failure that was seen is certain; its absence only when the whole error list was read.
		const failed = failing?.errors.has(trace.id) ?? false;
		if (failed || !errorsTruncated) values.push(["maint.error_free", !failed]);
		report.scores += values.length;
		if (!run.options.apply) continue;
		for (const [name, pass] of values) {
			// The trace's own timestamp: Langfuse upserts on id and timestamp.
			await run.client.request("POST", "/api/public/scores", {
				body: { id: hashedId("score", trace.id, name), traceId: trace.id, name, value: pass ? 1 : 0, dataType: "BOOLEAN", timestamp: trace.timestamp },
			});
			report.written += 1;
		}
	}
}

/** The object or array a string encodes; any other value as it is, so `"123"` stays the string it was. */
function decoded(value: unknown): unknown {
	if (typeof value !== "string") return value ?? null;
	try {
		const parsed: unknown = JSON.parse(value);
		return typeof parsed === "object" && parsed !== null ? parsed : value;
	} catch {
		return value;
	}
}

/**
 * Redacted, then bounded. Every string, plain text included, goes through the credential patterns; Langfuse v4 returns
 * input and output as raw strings, so encoded JSON is decoded first for key-based redaction too.
 */
export function scrubContent(value: unknown): unknown {
	const clean = redactValue(decoded(value));
	const serialized = typeof clean === "string" ? clean : JSON.stringify(clean);
	return serialized.length <= ITEM_TEXT_MAX ? clean : `${serialized.slice(0, ITEM_TEXT_MAX)}…`;
}

async function traceContent(run: Run, traceId: string, from: Date): Promise<{ input: unknown; output: unknown }> {
	if (!run.v4) {
		const trace = await run.client.request("GET", `/api/public/traces/${encodeURIComponent(traceId)}`);
		return isRecord(trace) ? { input: trace.input, output: trace.output } : { input: null, output: null };
	}
	let content: { input: unknown; output: unknown } = { input: null, output: null };
	await run.client.scan(
		"/api/public/v2/observations",
		// A day of lookback: the failing span may be later than its root.
		{ traceId, isRootObservation: "true", fields: "core,basic,io", limit: "1", fromStartTime: new Date(from.getTime() - DAY_MS).toISOString() },
		(row) => {
			content = { input: row.input, output: row.output };
			return false;
		},
		"cursor",
	);
	return content;
}

export interface CurateReport {
	failing: number;
	alreadyCurated: number;
	added: number;
	/** Dataset item ids selected this run (written only under apply). */
	ids: string[];
}

async function curateTask(run: Run, out: MaintainReport): Promise<void> {
	const { dataset, maxItems, apply } = run.options;
	const { from, to } = settledWindow(run);
	const { errors } = await scanErrors(run, from, to);
	const report: CurateReport = { failing: errors.size, alreadyCurated: 0, added: 0, ids: [] };
	if (errors.size === 0) {
		out.curate = report;
		return;
	}
	// An existing item is left alone, so a reviewer's edits survive.
	const referenced = await datasetTraceIds(run);
	const fresh = [...errors.keys()].filter((id) => !referenced.has(id));
	report.alreadyCurated = errors.size - fresh.length;
	const selected = fresh.slice(0, maxItems);
	report.ids = selected.map((traceId) => hashedId("item", dataset, traceId));
	out.curate = report;
	if (!apply || selected.length === 0) return;
	try {
		await run.client.request("GET", `/api/public/v2/datasets/${encodeURIComponent(dataset)}`);
	} catch (cause) {
		if (!(cause instanceof LangfuseError) || cause.status !== 404) throw cause;
		await run.client.request("POST", "/api/public/v2/datasets", { body: { name: dataset, description: "Failing traces collected by langfuse-maintain (redacted)" } });
	}
	for (const traceId of selected) {
		const content = await traceContent(run, traceId, from);
		await run.client.request("POST", "/api/public/dataset-items", {
			body: {
				datasetName: dataset,
				id: hashedId("item", dataset, traceId),
				sourceTraceId: traceId,
				input: scrubContent(content.input),
				metadata: { source: "langfuse-maintain", errorObservations: errors.get(traceId), observedOutput: scrubContent(content.output) },
			},
		});
		report.added += 1;
	}
}

export interface PromptReport {
	total: number;
	noProductionLabel: string[];
	stale: string[];
	manyVersions: string[];
}

async function promptsTask(run: Run, out: MaintainReport): Promise<void> {
	const report: PromptReport = { total: 0, noProductionLabel: [], stale: [], manyVersions: [] };
	const staleBefore = run.now.getTime() - STALE_PROMPT_DAYS * DAY_MS;
	// Both majors serve /v2/prompts (v4 deprecates it for v3/prompts, removed in the major after).
	// Unlike v3/prompts it is page-numbered (meta.totalPages; the scan throws without it) and returns
	// one row per prompt name (PromptMeta), with `versions` listing that name's version numbers.
	const { truncated } = await run.client.scan("/api/public/v2/prompts", { limit: "100" }, (prompt) => {
		const name = redact(text(prompt.name));
		report.total += 1;
		if (!strings(prompt.labels).includes("production")) report.noProductionLabel.push(name);
		// PromptMeta requires both fields: without them the shape changed, and an empty report would hide that.
		const updatedAt = Date.parse(text(prompt.lastUpdatedAt));
		if (Number.isNaN(updatedAt) || !Array.isArray(prompt.versions)) throw new Error("langfuse prompt list row has no lastUpdatedAt or versions");
		if (updatedAt < staleBefore) report.stale.push(name);
		if (prompt.versions.length > MANY_VERSIONS) report.manyVersions.push(name);
		return true;
	});
	if (truncated) throw new Error("prompts exceed the page cap; the report would be partial");
	out.prompts = report;
}

export interface CostReport {
	day: string;
	latestUsd: number;
	/** Median daily cost of the preceding days. */
	baselineUsd: number;
	status: "normal" | "anomaly" | "insufficient-baseline";
}

async function costTask(run: Run, out: MaintainReport): Promise<void> {
	const today = Date.parse(`${run.now.toISOString().slice(0, 10)}T00:00:00Z`);
	const day = (back: number) => new Date(today - back * DAY_MS).toISOString().slice(0, 10);
	const query = {
		view: "observations",
		metrics: [{ measure: "totalCost", aggregation: "sum" }],
		dimensions: [],
		filters: [],
		timeDimension: { granularity: "day" },
		fromTimestamp: new Date(today - (COST_BASELINE_DAYS + 1) * DAY_MS).toISOString(),
		toTimestamp: new Date(today - 1).toISOString(),
	};
	const reply = await run.client.request("GET", run.v4 ? "/api/public/v2/metrics" : "/api/public/metrics", { query: { query: JSON.stringify(query) } });
	if (!isRecord(reply) || !Array.isArray(reply.data)) throw new Error("langfuse metrics returned no data list");
	const costs = new Map<string, number>();
	for (const row of reply.data) if (isRecord(row)) costs.set(text(row.time_dimension).slice(0, 10), Number(row.sum_totalCost ?? 0));
	const latestUsd = costs.get(day(1)) ?? 0;
	// A day without a row had no spend.
	const baseline = Array.from({ length: COST_BASELINE_DAYS }, (_, index) => costs.get(day(index + 2)) ?? 0).sort((a, b) => a - b);
	const baselineUsd = ((baseline[COST_BASELINE_DAYS / 2 - 1] ?? 0) + (baseline[COST_BASELINE_DAYS / 2] ?? 0)) / 2;
	const status =
		baseline.filter((cost) => cost > 0).length < 3 ? "insufficient-baseline" : latestUsd > Math.max(COST_ANOMALY_FLOOR_USD, baselineUsd * COST_ANOMALY_FACTOR) ? "anomaly" : "normal";
	out.cost = { day: day(1), latestUsd, baselineUsd, status };
}

export interface PruneReport {
	cutoff: string;
	eligible: number;
	deleted: number;
	keptTag: number;
	keptDataset: number;
	/** The cap was reached; older traces may remain for the next run. */
	capped: boolean;
	ids: string[];
}

/** Every trace id the server matches to the keep tag; on v4, on any observation (tags are per observation there). */
async function keptTraceIds(run: Run): Promise<Set<string>> {
	const ids = new Set<string>();
	const filter = JSON.stringify([{ type: "arrayOptions", column: "tags", operator: "any of", value: [KEEP_TAG] }]);
	// The filter alone decides: no tag field is re-read, so protection cannot hinge on field groups.
	const query: Record<string, string> = run.v4 ? { filter, fields: "core", limit: "1000" } : { tags: KEEP_TAG, fields: "core", limit: "100" };
	const tagScan = await run.client.scan(
		run.v4 ? "/api/public/v2/observations" : "/api/public/traces",
		query,
		(row) => {
			ids.add(text(run.v4 ? row.traceId : row.id));
			return true;
		},
		run.v4 ? "cursor" : "page",
	);
	if (tagScan.truncated) throw new Error("keep-tagged traces exceed the page cap; refusing to prune");
	return ids;
}

async function pruneTask(run: Run, out: MaintainReport): Promise<void> {
	const { retentionDays, maxDelete, apply } = run.options;
	const cutoff = new Date(run.now.getTime() - retentionDays * DAY_MS);
	const referenced = await datasetTraceIds(run);
	const tagged = await keptTraceIds(run);
	const eligible = new Set<string>();
	const keptTag = new Set<string>();
	const keptDataset = new Set<string>();
	/** An eligible trace beyond the cap was seen. */
	let more = false;
	// Kept traces do not count against the cap, so they cannot starve the ones behind them.
	const { truncated } = await scanTraces(run, null, cutoff, false, (trace) => {
		if (trace.tags.includes(KEEP_TAG) || tagged.has(trace.id)) {
			keptTag.add(trace.id);
			eligible.delete(trace.id);
		} else if (referenced.has(trace.id)) keptDataset.add(trace.id);
		else if (eligible.size < maxDelete) eligible.add(trace.id);
		else if (!eligible.has(trace.id)) more = true;
		// Stops only once something is known to be left over, so the cap alone does not read as capped.
		return !more;
	});
	const ids = [...eligible];
	const report: PruneReport = {
		cutoff: cutoff.toISOString(),
		eligible: ids.length,
		deleted: 0,
		keptTag: keptTag.size,
		keptDataset: keptDataset.size,
		capped: more || truncated,
		ids,
	};
	out.prune = report;
	if (!apply) return;
	const spared = new Set<string>();
	for (let at = 0; at < ids.length; at += DELETE_BATCH) {
		// Read again right before each irreversible call: a trace may have been tagged or curated since it was selected.
		const nowReferenced = await datasetTraceIds(run);
		const nowTagged = await keptTraceIds(run);
		const traceIds = ids.slice(at, at + DELETE_BATCH).filter((id) => {
			if (nowTagged.has(id)) keptTag.add(id);
			else if (nowReferenced.has(id)) keptDataset.add(id);
			else return true;
			spared.add(id);
			return false;
		});
		report.keptTag = keptTag.size;
		report.keptDataset = keptDataset.size;
		report.ids = ids.filter((id) => !spared.has(id));
		report.eligible = report.ids.length;
		if (traceIds.length === 0) continue;
		await run.client.request("DELETE", "/api/public/traces", { body: { traceIds } });
		report.deleted += traceIds.length;
	}
}

export interface MaintainReport {
	mode: "apply" | "dry-run";
	version: string;
	api: "v3" | "v4";
	score?: ScoreReport;
	curate?: CurateReport;
	prompts?: PromptReport;
	cost?: CostReport;
	prune?: PruneReport;
	failed: Task[];
}

function reportedIds(ids: readonly string[]): string[] {
	return ids.slice(0, REPORTED_IDS).map((id) => redact(id).slice(0, REPORTED_ID_CHARS));
}

/** Counts and ids only: no prompt names, trace names or content. */
export function summaryEvent(report: MaintainReport, stampedAt: string) {
	const { score, curate, prompts, cost, prune } = report;
	const parts = [
		score === undefined ? null : `${score.written}/${score.scores} scores`,
		curate === undefined ? null : `${curate.added} dataset items`,
		prune === undefined ? null : `${prune.deleted}/${prune.eligible} pruned`,
		cost?.status === "anomaly" ? "cost anomaly" : null,
		report.failed.length === 0 ? null : `failed: ${report.failed.join(",")}`,
	].filter((part) => part !== null);
	return {
		surface: "substrate",
		kind: report.failed.length > 0 || cost?.status === "anomaly" ? "warning" : "note",
		summary: `langfuse maintenance (${report.mode}): ${parts.join(", ") || "reports only"}`,
		session_id: `langfuse-maint:${stampedAt}`,
		payload: {
			action: "langfuse.maintenance",
			runtime: "langfuse-maintain",
			mode: report.mode,
			api: report.api,
			failed: report.failed,
			...(score === undefined ? {} : { score }),
			...(curate === undefined ? {} : { curate: { ...curate, ids: reportedIds(curate.ids) } }),
			...(prompts === undefined
				? {}
				: { prompts: { total: prompts.total, noProductionLabel: prompts.noProductionLabel.length, stale: prompts.stale.length, manyVersions: prompts.manyVersions.length } }),
			...(cost === undefined ? {} : { cost }),
			...(prune === undefined ? {} : { prune: { ...prune, ids: reportedIds(prune.ids) } }),
		},
	};
}

async function postSummary(io: MaintainIo, report: MaintainReport): Promise<void> {
	const bearer = resolveEmitBearer(io.env, io.readToken);
	if (bearer === null) {
		io.stderr("langfuse maintenance: summary not posted, no substrate bearer (SUBSTRATE_TOKEN_SUBSTRATE, SUBSTRATE_TOKEN or SUBSTRATE_TOKENS_DIR)");
		return;
	}
	const base = (io.env.SUBSTRATE_URL?.trim() || "http://127.0.0.1:7410").replace(/\/+$/, "");
	// The bearer goes only where the Langfuse keys may go. The URL itself is not echoed: it can carry a password.
	if (!URL.canParse(base) || !isSecureTransport(new URL(base))) {
		io.stderr("langfuse maintenance: summary not posted, SUBSTRATE_URL must be https, or http on a loopback host");
		return;
	}
	try {
		const response = await io.fetchImpl(`${base}/events`, {
			method: "POST",
			redirect: "error",
			headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
			body: JSON.stringify(summaryEvent(report, io.now().toISOString())),
			signal: AbortSignal.timeout(10_000),
		});
		await response.text();
		if (response.status !== 202) io.stderr(`langfuse maintenance: summary not stored (http ${response.status})`);
	} catch (cause) {
		io.stderr(`langfuse maintenance: summary not posted: ${redact(cause instanceof Error ? cause.message : String(cause))}`);
	}
}

function positive(flag: string, value: string): number {
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`--${flag} must be a positive whole number`);
	return parsed;
}

export function parseMaintainArgs(argv: readonly string[], env: Record<string, string | undefined>): MaintainOptions {
	const { values, positionals } = parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			apply: { type: "boolean", default: false },
			"apply-if-enabled": { type: "boolean", default: false },
			json: { type: "boolean", default: false },
			"retention-days": { type: "string", default: "90" },
			"max-delete": { type: "string", default: "500" },
			"since-hours": { type: "string", default: "24" },
			"max-traces": { type: "string", default: "500" },
			"max-items": { type: "string", default: "50" },
			dataset: { type: "string", default: "substrate-maint-failures" },
		},
	});
	const unknown = positionals.filter((name) => !TASKS.some((task) => task === name));
	if (unknown.length > 0) throw new Error(`unknown task: ${unknown.join(", ")}`);
	const options: MaintainOptions = {
		// Always in TASKS order, so curation protects a trace before the prune looks at it.
		tasks: TASKS.filter((task) => positionals.length === 0 || positionals.includes(task)),
		apply: values.apply || (values["apply-if-enabled"] && env.LANGFUSE_MAINT_APPLY?.trim() === "1"),
		json: values.json,
		retentionDays: positive("retention-days", values["retention-days"]),
		maxDelete: positive("max-delete", values["max-delete"]),
		sinceHours: positive("since-hours", values["since-hours"]),
		maxTraces: positive("max-traces", values["max-traces"]),
		maxItems: positive("max-items", values["max-items"]),
		dataset: values.dataset.trim(),
	};
	if (options.dataset === "") throw new Error("--dataset must not be empty");
	return options;
}

function describe(cause: unknown): string {
	return redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
}

/** Exit code: 0 done, 1 a task failed, 2 bad arguments or not configured. */
export async function main(argv: readonly string[], io: MaintainIo): Promise<number> {
	let options: MaintainOptions;
	try {
		options = parseMaintainArgs(argv, io.env);
	} catch (cause) {
		io.stderr(`${describe(cause)}\n${USAGE}`);
		return 2;
	}
	const config = readLangfuseConfig(io.env);
	if ("problem" in config) {
		io.stderr(`langfuse maintenance is not configured: ${config.problem}`);
		return 2;
	}
	const client = createLangfuseClient(config, { fetchImpl: io.fetchImpl, sleep: io.sleep });
	const report: MaintainReport = { mode: options.apply ? "apply" : "dry-run", version: "unknown", api: "v3", failed: [] };
	// Health always runs: its version picks the routes.
	try {
		const health = await client.request("GET", "/api/public/health");
		const version = isRecord(health) ? text(health.version) : "";
		const major = Number.parseInt(version.replace(/^v/, ""), 10);
		if (!Number.isSafeInteger(major)) throw new Error("langfuse health reported no version");
		report.version = version;
		report.api = major >= 4 ? "v4" : "v3";
	} catch (cause) {
		io.stderr(`health failed: ${describe(cause)}`);
		report.failed.push("health");
	}
	if (report.failed.length === 0) {
		const run: Run = { client, options, v4: report.api === "v4", now: io.now() };
		for (const task of options.tasks) {
			try {
				if (task === "score") await scoreTask(run, report);
				else if (task === "curate") await curateTask(run, report);
				else if (task === "prompts") await promptsTask(run, report);
				else if (task === "cost") await costTask(run, report);
				else if (task === "prune") await pruneTask(run, report);
			} catch (cause) {
				io.stderr(`${task} failed: ${describe(cause)}`);
				report.failed.push(task);
			}
		}
	}
	if (options.json) io.stdout(JSON.stringify(report));
	else for (const [key, value] of Object.entries(report)) io.stdout(`${key}: ${JSON.stringify(value)}`);
	await postSummary(io, report);
	return report.failed.length === 0 ? 0 : 1;
}

if (import.meta.main) {
	process.exitCode = await main(process.argv.slice(2), {
		env: process.env,
		fetchImpl: fetch,
		sleep: (ms) => Bun.sleep(ms),
		now: () => new Date(),
		stdout: (line) => process.stdout.write(`${line}\n`),
		stderr: (line) => process.stderr.write(`${line}\n`),
	});
}
