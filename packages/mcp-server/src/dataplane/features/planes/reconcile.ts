/**
 * CF-PLANES-03, the reconcile discrepancy register, and CF-PLANES-06, rolling coverage of what is older than the
 * reconcile window.
 *
 * One `~run/` record per run holds the keys it found, so sightings are counted from runs without moving the finding.
 */
import { z } from "zod";
import type { DrillResult } from "../../../drills.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { CoverageSweep, ReconcileDiscrepancyRuling } from "../../catalogue/planes.ts";
import { type Comparison, planesPort, type ReconcileFinding, type ReconcileRunResult } from "./port.ts";
import { auditedRows } from "./audit.ts";
import { differs, ledgerHold, rowHold, type NodeRow } from "./lease-view.ts";
import { appendServer, eachIsolated, keyPart, newest, newestFirst, sha, sharedRead, stored } from "./shared.ts";

export const DISCREPANCY = "CF-PLANES-03";
export const COVERAGE = "CF-PLANES-06";
const COMPARISONS = ["lease", "memory", "generation", "event-outbox", "loop-snapshot", "consumer-positions", "seq-continuity"] as const;
const OPEN_STATES = ["open", "acknowledged", "reopened"] as const;
const MAX_FOUND = 1000;
const MAX_WAIVER_MS = 90 * 86_400_000;
const none = z.object({});
const sourceName = z.string().regex(/^[a-z][a-z-]{0,39}$/);

export interface DiscrepancyData {
	readonly kind: "finding";
	readonly comparison: Comparison;
	readonly key: string;
	readonly detail: string;
	readonly source: string;
	readonly firstRunAt: string;
	readonly lastRunAt: string;
	readonly ruling: ReconcileDiscrepancyRuling | null;
}

export interface RunData {
	readonly kind: "run";
	readonly source: string;
	readonly at: string;
	readonly complete: boolean;
	readonly found: readonly string[];
}

export const discrepancyKey = (comparison: Comparison, key: string): string => `${comparison}/${keyPart(key)}`;

/** Whether the newest run of the finding's source still returned it; null when that source never ran. */
async function stillFound(context: Pick<ServerContext, "features">, record: FeatureRecord<DiscrepancyData>): Promise<{ found: boolean; complete: boolean; at: string } | null> {
	const [run] = await newest<RunData>(context, DISCREPANCY, `~run/${record.data.source}/`);
	return run === undefined ? null : { found: run.data.found.includes(record.key), complete: run.data.complete, at: run.data.at };
}

/** The repository a finding is about, so its record is scoped like the rows it names; null when it names none. */
async function repoOf(context: ServerContext, finding: ReconcileFinding): Promise<string | null> {
	if (finding.repo != null) return finding.repo;
	if (finding.comparison === "memory") return (await context.deps.substrate.index?.readEntry(finding.key))?.repo ?? null;
	const sql = context.deps.sql;
	// Both key a node of a graph as `graph/node`.
	if (sql === null || (finding.comparison !== "lease" && finding.comparison !== "loop-snapshot")) return null;
	const rows = (await sql`select repo from graph_index where starts_with(${finding.key}, graph_id || '/') order by length(graph_id) desc limit 1`) as { repo?: unknown }[];
	const repo = rows[0]?.repo;
	return typeof repo === "string" ? repo : null;
}

/**
 * The runs of the server's drills (CF-PLANES-03), one source each so that a drill resolves only its own findings. The
 * loop-snapshot and seq-continuity drills sample a recent window, so a finding they no longer see is not thereby resolved.
 */
export async function recordDrillRuns(context: ServerContext, results: readonly DrillResult[]): Promise<void> {
	await eachIsolated(results, async (result) => {
		if (!result.applicable) return;
		const comparison = result.drill;
		await recordReconcileRun(context, {
			source: `drill-${result.drill}`,
			at: result.at,
			complete: result.error === undefined && (comparison === "event-outbox" || comparison === "consumer-positions"),
			comparisons: [comparison],
			findings: result.divergences.map((divergence) => ({ comparison, key: divergence.ref, detail: divergence.detail })),
		});
	});
}

/**
 * Records one reconcile or drill run: opens or reopens what it found and, only when it was complete, resolves what its
 * source no longer finds. The server calls it for runs it makes itself.
 */
export async function recordReconcileRun(context: ServerContext, result: ReconcileRunResult): Promise<void> {
	// A run too large to list is a truncated one: it opens what it keeps and resolves nothing.
	const run = result.findings.length > MAX_FOUND ? { ...result, complete: false, findings: result.findings.slice(0, MAX_FOUND) } : result;
	const found = new Map<string, ReconcileFinding>(run.findings.map((finding) => [discrepancyKey(finding.comparison, finding.key), finding]));
	stored(await context.features.create(DISCREPANCY, { kind: "run", source: run.source, at: run.at, complete: run.complete, found: [...found.keys()] }));
	await eachIsolated(found, async ([key, finding]) => {
		const record = await context.features.get<DiscrepancyData>(DISCREPANCY, key);
		if (record === null) {
			stored(await context.features.create(DISCREPANCY, { kind: "finding", comparison: finding.comparison, key: finding.key, detail: finding.detail.slice(0, 1000), source: run.source, at: run.at, repo: await repoOf(context, finding) }));
		} else if (record.state === "resolved") stored(await context.features.act(DISCREPANCY, key, "reopen"));
		else if (record.state === "waived" && record.data.ruling?.until != null && Date.parse(record.data.ruling.until) <= context.deps.now().getTime()) {
			stored(await context.features.act(DISCREPANCY, key, "expireWaiver"));
		}
	});
	if (!run.complete) return;
	for (const comparison of run.comparisons) {
		await eachIsolated(walkRecords<DiscrepancyData>(context, DISCREPANCY, { state: OPEN_STATES, keyPrefix: `${comparison}/` }), async (record) => {
			if (record.data.source !== run.source || found.has(record.key)) return;
			// A memory row that aged out of the run's window was not looked at; rolling coverage reaches it.
			if (comparison === "memory" && run.windowStart !== undefined) {
				const entry = await context.deps.substrate.index?.readEntry(record.data.key);
				if (entry != null && entry.created < run.windowStart) return;
			}
			stored(await context.features.act(DISCREPANCY, record.key, "resolve"));
		});
	}
}

const findingInput = z.object({
	kind: z.literal("finding"),
	comparison: z.enum(COMPARISONS),
	key: z.string().min(1).max(512),
	detail: z.string().max(1000),
	source: sourceName,
	at: z.iso.datetime(),
	repo: z.string().max(256).nullable().default(null),
});
const runInput = z.object({ kind: z.literal("run"), source: sourceName, at: z.iso.datetime(), complete: z.boolean(), found: z.array(z.string().max(256)).max(MAX_FOUND) });

export const discrepancyModule: FeatureModule = feature<DiscrepancyData | RunData>({
	id: DISCREPANCY,
	read: sharedRead,
	create: creation({
		role: "server",
		input: z.discriminatedUnion("kind", [findingInput, runInput]),
		// Runs of one instant stay apart, and a complete one sorts first among them.
		key: (input) => (input.kind === "run" ? `~run/${input.source}/${input.at}/${input.complete ? 0 : 1}${sha(input.found.join("\n")).slice(0, 16)}` : discrepancyKey(input.comparison, input.key)),
		repo: (input) => (input.kind === "finding" ? input.repo : null),
		data: ({ input }): DiscrepancyData | RunData => {
			if (input.kind === "run") return input;
			const { at, repo: _repo, ...rest } = input;
			return { ...rest, firstRunAt: at, lastRunAt: at, ruling: null };
		},
		// Emitted here, not by the engine: run records share the feature and open nothing.
		effect: async (context) => {
			if (context.input.kind === "run") return;
			const { record } = context;
			await appendServer(context, {
				kind: "note",
				action: "planes.discrepancy.opened",
				summary: `reconcile discrepancy opened: ${record.key}`,
				...(record.repo === null ? {} : { repo: record.repo }),
				payload: { action: "planes.discrepancy.opened", feature: DISCREPANCY, key: record.key },
				idempotency_key: `planes.discrepancy.opened.${sha(record.key).slice(0, 32)}`,
			});
		},
	}),
	actions: {
		acknowledge: action({ from: ["open", "reopened"], to: "acknowledged", role: "operator", input: none }),
		resolve: action({
			from: [...OPEN_STATES],
			to: "resolved",
			role: "server",
			input: none,
			guard: async (context) => {
				const latest = await stillFound(context, context.record as FeatureRecord<DiscrepancyData>);
				return latest?.complete && !latest.found ? null : "no complete later run is missing the key";
			},
			data: ({ record, deps }) => ({ ...(record.data as DiscrepancyData), lastRunAt: deps.now().toISOString() }),
			event: "planes.discrepancy.resolved",
		}),
		reopen: action({
			from: ["resolved"],
			to: "reopened",
			role: "server",
			input: none,
			guard: async (context) => ((await stillFound(context, context.record as FeatureRecord<DiscrepancyData>))?.found === true ? null : "the latest run does not find the key"),
			data: ({ record, deps }) => ({ ...(record.data as DiscrepancyData), lastRunAt: deps.now().toISOString(), ruling: null }),
			event: "planes.discrepancy.reopened",
		}),
		waive: action({
			from: ["acknowledged"],
			to: "waived",
			role: "operator",
			input: z.object({ reason: z.string().min(1).max(500), until: z.iso.datetime() }),
			guard: ({ input, deps }) => {
				const ahead = Date.parse(input.until) - deps.now().getTime();
				return ahead > 0 && ahead <= MAX_WAIVER_MS ? null : "a waiver expires within the next 90 days";
			},
			data: ({ record, input, actor }) => ({ ...(record.data as DiscrepancyData), ruling: { by: actor.surface, reason: input.reason, until: input.until } }),
		}),
		expireWaiver: action({
			from: ["waived"],
			to: "reopened",
			role: "server",
			input: none,
			guard: async (context) => {
				const record = context.record as FeatureRecord<DiscrepancyData>;
				const until = record.data.ruling?.until;
				if (until == null || Date.parse(until) > context.deps.now().getTime()) return "the waiver has not expired";
				return (await stillFound(context, record))?.found === true ? null : "the key is no longer found";
			},
			data: ({ record, deps }) => ({ ...(record.data as DiscrepancyData), lastRunAt: deps.now().toISOString(), ruling: null }),
			event: "planes.discrepancy.reopened",
		}),
	},
	queries: {
		findings: {
			role: "surface",
			input: z.object({ state: z.enum(["open", "acknowledged", "resolved", "reopened", "waived"]).optional(), comparison: z.enum(COMPARISONS).optional(), limit: z.number().int().min(1).max(200).default(100) }),
			run: async (context) => {
				const input = context.input as { state?: string; comparison?: Comparison; limit: number };
				const records: FeatureRecord<DiscrepancyData>[] = [];
				for (const comparison of input.comparison === undefined ? COMPARISONS : [input.comparison]) {
					for await (const record of walkRecords<DiscrepancyData>(context, DISCREPANCY, { keyPrefix: `${comparison}/`, ...(input.state === undefined ? {} : { state: input.state }) })) {
						// The walk reads as the server: the caller sees only repositories it is granted.
						if (record.repo !== null && (await context.deps.substrate.scopedRepoRefusal("dataplane_query", context.actor.surface, record.repo, false)) !== null) continue;
						records.push(record);
						if (records.length >= input.limit) break;
					}
					if (records.length >= input.limit) break;
				}
				const seen = new Map(records.map((record) => [record.key, { count: 0, last: record.data.firstRunAt }]));
				const earliest = records.reduce((first, record) => (first === "" || record.data.firstRunAt < first ? record.data.firstRunAt : first), "");
				for await (const run of newestFirst<RunData>(context, DISCREPANCY, "~run/")) {
					if (records.length === 0 || run.createdAt < earliest) break;
					for (const key of run.data.found) {
						const tally = seen.get(key);
						if (tally === undefined) continue;
						tally.count += 1;
						if (run.data.at > tally.last) tally.last = run.data.at;
					}
				}
				return {
					findings: records.map((record) => ({
						key: record.key,
						state: record.state,
						comparison: record.data.comparison,
						detail: record.data.detail,
						firstRunAt: record.data.firstRunAt,
						lastRunAt: seen.get(record.key)?.last ?? record.data.firstRunAt,
						runsSeen: seen.get(record.key)?.count ?? 0,
						ruling: record.data.ruling,
					})),
				};
			},
		},
	},
	sweep: {
		everySeconds: 3600,
		run: async (context) => {
			const run = await planesPort(context.deps).reconcile?.();
			if (run !== undefined) await recordReconcileRun(context, run);
		},
	},
});

// ---------------------------------------------------------------------------
// CF-PLANES-06 coverage
// ---------------------------------------------------------------------------

type Covered = CoverageSweep["comparison"];
const Cursor = z.tuple([z.string(), z.string()]);
type Cursor = Readonly<z.infer<typeof Cursor>>;

export interface PassData {
	readonly kind: "pass";
	readonly comparison: Covered;
	readonly pass: number;
	readonly pageSize: number;
	readonly windowStart: string;
	readonly pagesAtStall: number;
	readonly error: string | null;
	readonly completedAt: string | null;
	readonly summary: CoverageSweep | null;
}

export interface PageData {
	readonly kind: "page";
	readonly cursor: string | null;
	readonly checked: number;
	readonly mismatched: number;
	/** The keys that did not match. */
	readonly keys: readonly string[];
	readonly oldestAt: string | null;
	readonly done: boolean;
}

/** Pages one run reads at most, and how long after a completed pass the next one is scheduled. */
const PAGES_PER_RUN = 5;
const PASS_INTERVAL_MS = 7 * 86_400_000;
const DEFAULT_PAGE_SIZE = 200;

const pagePrefix = (data: Pick<PassData, "comparison" | "pass">): string => `~page/${data.comparison}/${String(data.pass).padStart(6, "0")}/`;

async function pagesOf(context: ServerContext, data: PassData): Promise<PageData[]> {
	const pages: { key: string; data: PageData }[] = [];
	for await (const record of walkRecords<PageData>(context, COVERAGE, { keyPrefix: pagePrefix(data) })) pages.push(record);
	return pages.sort((a, b) => a.key.localeCompare(b.key)).map((record) => record.data);
}

const summaryOf = (data: PassData, pages: readonly PageData[]): CoverageSweep => ({
	comparison: data.comparison,
	pass: data.pass,
	cursor: pages.at(-1)?.cursor ?? null,
	checked: pages.reduce((sum, page) => sum + page.checked, 0),
	mismatched: pages.reduce((sum, page) => sum + page.mismatched, 0),
	oldestUncheckedAt: pages.at(-1)?.done === true ? null : (pages.at(-1)?.oldestAt ?? null),
});

async function readPage(context: ServerContext, data: PassData, cursor: Cursor | null): Promise<{ page: PageData; findings: ReconcileFinding[] }> {
	const sql = context.deps.sql;
	if (sql === null) throw new Error("no index database");
	const size = data.pageSize;
	const after = cursor ?? (data.comparison === "memory" ? (["1970-01-01T00:00:00.000Z", ""] as const) : (["", ""] as const));
	const findings: ReconcileFinding[] = [];
	let next: Cursor | null = null;
	let rows = 0;
	let oldestAt: string | null = null;
	if (data.comparison === "memory") {
		const found = (await sql`
			select id, to_char(created at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at from memory_entries
			where created < ${data.windowStart}::timestamptz and (created, id) > (${after[0]}::timestamptz, ${after[1]})
			order by created, id limit ${size}`) as { id: string; at: string }[];
		rows = found.length;
		const last = found.at(-1);
		if (last !== undefined) {
			const audited = await auditedRows(context.deps, found);
			for (const row of found) if (!audited.has(row.id)) findings.push({ comparison: "memory", key: row.id, detail: "index memory row has no accepted audit event" });
			// As text: a timestamp read through `Date` loses its microseconds and reads the last row again.
			next = [last.at, last.id];
			oldestAt = next[0];
		}
	} else {
		const found = (await sql`
			select graph_id, node_id, claimed_by, claim_session, lease_epoch from graph_nodes
			where claimed_by is not null and claimed_at < ${data.windowStart}::timestamptz and (graph_id, node_id) > (${after[0]}, ${after[1]})
			order by graph_id, node_id limit ${size}`) as NodeRow[];
		rows = found.length;
		for (const row of found) {
			const held = await ledgerHold(context.deps, row.graph_id, row.node_id);
			if (differs(held ?? null, rowHold(row))) findings.push({ comparison: "lease", key: `${row.graph_id}/${row.node_id}`, detail: "ledger and index disagree about the holder" });
		}
		const last = found.at(-1);
		if (last !== undefined) next = [last.graph_id, last.node_id];
	}
	const page: PageData = { kind: "page", cursor: next === null ? (cursor === null ? null : JSON.stringify(cursor)) : JSON.stringify(next), checked: rows, mismatched: findings.length, keys: findings.map((finding) => finding.key), oldestAt, done: rows < size };
	return { page, findings };
}

async function advance(context: ServerContext, key: string): Promise<void> {
	for (let count = 0; count < PAGES_PER_RUN; count += 1) {
		const record = await context.features.get<PassData>(COVERAGE, key);
		if (record === null || record.state === "completed") return;
		const pages = await pagesOf(context, record.data);
		const latest = pages.at(-1);
		if (latest?.done !== true) {
			try {
				const at = latest?.cursor == null ? null : Cursor.parse(JSON.parse(latest.cursor));
				const { page, findings } = await readPage(context, record.data, at);
				// The findings are recorded before the page, so a failure here rereads the same page.
				if (findings.length > 0) {
					await recordReconcileRun(context, { source: `coverage-${record.data.comparison}`, at: context.deps.now().toISOString(), complete: false, comparisons: [record.data.comparison], findings });
				}
				stored(await context.features.create(COVERAGE, { kind: "page", comparison: record.data.comparison, pass: record.data.pass, number: pages.length, page }));
				pages.push(page);
			} catch (cause) {
				if (record.state === "sweeping") {
					stored(await context.features.act(COVERAGE, key, "stall", { error: String(cause instanceof Error ? cause.message : cause).slice(0, 300) }));
				}
				return;
			}
		}
		if (record.state === "scheduled") stored(await context.features.act(COVERAGE, key, "begin"));
		else if (record.state === "stalled") stored(await context.features.act(COVERAGE, key, "resume"));
		if (pages.at(-1)?.done === true) {
			// A whole pass resolves what an earlier one found and this one did not.
			await recordReconcileRun(context, {
				source: `coverage-${record.data.comparison}`,
				at: context.deps.now().toISOString(),
				complete: true,
				comparisons: [record.data.comparison],
				findings: pages.flatMap((page) => page.keys.map((found) => ({ comparison: record.data.comparison, key: found, detail: "found by rolling coverage" }))),
			});
			stored(await context.features.act(COVERAGE, key, "complete"));
			return;
		}
	}
}

const passInput = z.object({ kind: z.literal("pass"), comparison: z.enum(["memory", "lease"]), pass: z.number().int().min(1), pageSize: z.number().int().min(1).max(500).default(DEFAULT_PAGE_SIZE) });
const pageInput = z.object({
	kind: z.literal("page"),
	comparison: z.enum(["memory", "lease"]),
	pass: z.number().int().min(1),
	number: z.number().int().min(0),
	page: z.object({ kind: z.literal("page"), cursor: z.string().max(1000).nullable(), checked: z.number().int(), mismatched: z.number().int(), oldestAt: z.string().max(40).nullable(), done: z.boolean(), keys: z.array(z.string().max(512)).max(500) }),
});

export const coverageModule: FeatureModule = feature<PassData | PageData>({
	id: COVERAGE,
	read: sharedRead,
	create: creation({
		role: "operator",
		input: z.discriminatedUnion("kind", [passInput, pageInput]),
		key: (input) => (input.kind === "pass" ? `${input.comparison}/${input.pass}` : `${pagePrefix(input)}${String(input.number).padStart(6, "0")}`),
		guard: ({ input, actor }) => (input.kind === "page" && !actor.isServer ? "only the server records a page" : null),
		data: ({ input, deps }): PassData | PageData => {
			if (input.kind === "page") return input.page;
			const windowStart = new Date(deps.now().getTime() - deps.config.reconcile.windowHours * 3_600_000).toISOString();
			return { ...input, windowStart, pagesAtStall: 0, error: null, completedAt: null, summary: null };
		},
	}),
	actions: {
		begin: action({
			from: ["scheduled"],
			to: "sweeping",
			role: "server",
			input: none,
			guard: async (context) => ((await pagesOf(context, context.record.data as PassData)).length > 0 ? null : "no page has been read"),
		}),
		stall: action({
			from: ["sweeping"],
			to: "stalled",
			role: "server",
			input: z.object({ error: z.string().max(300) }),
			data: async (context) => {
				const data = context.record.data as PassData;
				return { ...data, error: context.input.error, pagesAtStall: (await pagesOf(context, data)).length };
			},
			event: "planes.coverage.stalled",
		}),
		resume: action({
			from: ["stalled"],
			to: "sweeping",
			role: "server",
			input: none,
			guard: async (context) => {
				const data = context.record.data as PassData;
				return (await pagesOf(context, data)).length > data.pagesAtStall ? null : "the stalled page has not been read";
			},
			data: ({ record }) => ({ ...(record.data as PassData), error: null }),
		}),
		complete: action({
			from: ["sweeping"],
			to: "completed",
			role: "server",
			input: none,
			guard: async (context) => ((await pagesOf(context, context.record.data as PassData)).at(-1)?.done === true ? null : "the cursor has not reached the reconcile window"),
			data: async (context) => {
				const data = context.record.data as PassData;
				return { ...data, completedAt: context.deps.now().toISOString(), summary: summaryOf(data, await pagesOf(context, data)) };
			},
			event: "planes.coverage.completed",
		}),
	},
	queries: {
		progress: {
			role: "surface",
			input: z.object({}),
			run: async (context) => {
				const passes: (CoverageSweep & { state: string })[] = [];
				for (const comparison of ["memory", "lease"] as const) {
					for (const record of await newest<PassData>(context, COVERAGE, `${comparison}/`, 5)) {
						passes.push({ ...summaryOf(record.data, await pagesOf(context, record.data)), state: record.state });
					}
				}
				return { passes };
			},
		},
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			if (context.deps.sql === null) return;
			await eachIsolated(["memory", "lease"] as const, async (comparison) => {
				const passes: FeatureRecord<PassData>[] = [];
				for await (const record of walkRecords<PassData>(context, COVERAGE, { keyPrefix: `${comparison}/` })) passes.push(record);
				const running = passes.filter((record) => record.state !== "completed");
				if (running.length === 0) {
					const last = passes.reduce((best, record) => Math.max(best, record.data.pass), 0);
					const done = passes.find((record) => record.data.pass === last)?.data.completedAt;
					if (done != null && context.deps.now().getTime() - Date.parse(done) < PASS_INTERVAL_MS) return;
					const next = stored(await context.features.create<PassData>(COVERAGE, { kind: "pass", comparison, pass: last + 1 }));
					running.push(next);
				}
				for (const record of running) await advance(context, record.key);
			});
		},
	},
});
