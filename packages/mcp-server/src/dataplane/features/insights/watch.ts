/** CF-INSIGHTS-01: stored snapshots of an insight, captured on an interval under the owner's surface and grants. */
import { z } from "zod";
import type { InsightSnapshot, InsightWatchSpec } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import { reconcileFindings } from "./findings.ts";
import type { InsightsPorts } from "./ports.ts";
import { definedArgs, fingerprints, InsightArguments, insightRefusal, isOperatorSurface, iso, lastUsable, NONE, nowMs, sha, WATCH, watchKey } from "./shared.ts";
import { evaluateRules } from "./thresholds.ts";

/** A capture still running after this is taken to have died, and is run again. */
const CAPTURE_STALE_MS = 120_000;
const HISTORY_MAX = 100;
const HISTORY_BYTES = 110_000;
/** The comparison base and the removed rows are each held to this, so a record never outgrows the store. */
const BASE_ROWS = 200;
const BASE_BYTES = 60_000;

export type Cell = string | number | boolean | null;
export type Row = Readonly<Record<string, Cell>>;

export interface HistoryEntry {
	readonly takenAt: string;
	readonly state: InsightSnapshot["state"];
	/** `ok` and not cut at the row limit: only then does absence mean gone. */
	readonly complete: boolean;
	readonly reason?: string;
	readonly columns: readonly string[];
	readonly rowCount: number;
	/** `fingerprint:digest` per row; empty when unavailable. */
	readonly digests: readonly string[];
	readonly values: Readonly<Record<string, readonly number[]>>;
	readonly added: number;
	readonly removed: number;
	readonly changed: number;
}

export interface WatchData {
	readonly spec: InsightWatchSpec;
	readonly lastCaptureAt: string | null;
	/** Rows of the comparison base, by fingerprint. */
	readonly rows: Readonly<Record<string, Row>>;
	/** Rows the latest capture removed, by fingerprint. */
	readonly gone: Readonly<Record<string, Row>>;
	readonly history: readonly HistoryEntry[];
	readonly seen: Readonly<Record<string, { readonly first: string; readonly last: string; readonly count: number }>>;
}

const VOLATILE = /(_at|_ts|_ms|_s|_age|age|idle|since|seen|last|count|hours|seconds|waiting)$/;
const MUTABLE = /^(convergence|severity|status|state|holder|detail)$/;

/** The columns that name what each insight's row is about; its other values may change without it becoming another row. */
const IDENTITY_COLUMNS: Readonly<Record<string, readonly string[]>> = {
	"audit-denial-hotspots": ["gate", "dimension", "name"],
	"brief-composition-explain": ["part"],
	"canary-trend-vs-deploy": ["at"],
	"collector-gap-detector": ["surface"],
	"config-drift-flag-registry": ["name"],
	"contradiction-map": ["case_id"],
	"court-case-recurrence": ["case_id", "matching_failure"],
	"crew-bottleneck": ["graph_id", "node_id"],
	"cross-repo-compensation-outcomes": ["key"],
	"cross-repo-fanout-ledger": ["key"],
	"dead-letter-root-cause": ["cause", "reason"],
	"doc-staleness-vs-churn": ["dataset", "repo"],
	"docs-golden-coverage-map": ["intent", "plane"],
	"drift-dead-letter-link": ["session_id", "surface"],
	"embedding-standby-parity": ["plane", "role"],
	"flag-blast-radius": ["name", "relation", "plane"],
	"fleet-utilisation": ["surface"],
	"forget-blast-radius": ["entry_id"],
	"gate-precedent-slo-burn": ["header", "question"],
	"handoff-latency": ["handoff_id"],
	"handoff-latency-heatmap": ["from", "to"],
	"htil-backlog-stall": ["graph_id"],
	"incident-timeline": ["at", "type", "surface", "session_id", "graph_id", "summary"],
	// One row, whatever it says.
	"ledger-gap-forecast": [],
	"lesson-skill-candidates": ["subject", "scope", "lesson"],
	"loop-budget-vs-verdict-failures": ["graph_id"],
	"loop-cost-per-verdict": ["graph_id"],
	"memory-freshness-by-repo": ["repo"],
	"outbox-vs-consumer-lag": ["stage", "name", "surface", "programme"],
	"phase-retrieval-hit-rate": ["graph_id", "node_id"],
	"planning-ledger-divergence": ["kind", "graph_id", "node_id", "surface", "session_id"],
	"plane-drift-scoreboard": ["plane"],
	"presence-routing-gaps": ["graph_id", "node_id"],
	"programme-critical-path": ["graph_id", "path_step"],
	"project-health-card": ["area", "metric"],
	"recall-miss-docs-gap": ["question", "dataset"],
	"receipt-freshness-audit": ["bank"],
	"retention-what-if": ["kind", "window_days"],
	"risky-diff-failure-echo": ["shape", "gate", "echo_class", "echo_pattern"],
	"scale-suggestion-slo-evidence": ["resource"],
	"session-replay-risk-overlay": ["ts", "surface", "kind", "tool", "node_id", "summary"],
	"skill-roi": ["skill", "owner"],
	"stale-lease-cost": ["graph_id", "node_id"],
	"steering-effectiveness": ["directive_id"],
	"steering-outcome-comparison": ["outcome"],
	"surface-adoption-map": ["surface"],
	"token-inventory-vs-usage": ["surface"],
	"tool-usage-vs-latency": ["tool"],
	"verdict-explain-trail": ["finding", "graph_id", "pr_url"],
	"warehouse-parity": ["table"],
	"worktree-conflict-forecast": ["repo", "file"],
};

/**
 * The row's identity: the insight's identifying columns, else its text columns that are not times, ages or statuses;
 * the whole row when it has none.
 */
export function fingerprintOf(insightId: string, row: Row): string {
	const columns = IDENTITY_COLUMNS[insightId];
	if (columns?.every((column) => column in row)) return sha(JSON.stringify(columns.map((column) => [column, row[column]])));
	const identity = Object.entries(row).filter(([column, value]) => typeof value === "string" && !VOLATILE.test(column) && !MUTABLE.test(column) && !/^\d{4}-\d\d-\d\dT/.test(value));
	return sha(JSON.stringify((identity.length === 0 ? Object.entries(row) : identity).sort(([a], [b]) => (a < b ? -1 : 1))));
}
const digestOf = (row: Row): string => sha(JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1))));
const InsightId = z.string().regex(/^[a-z0-9-]{1,64}$/);
const create = z.strictObject({ insightId: InsightId, args: InsightArguments.default({}), everySeconds: z.number().int().min(60).max(30 * 86_400) });
const CellValue = z.union([z.string().max(400), z.number(), z.boolean(), z.null()]);
const captured = z.strictObject({
	state: z.enum(["ok", "partial"]),
	reason: z.string().max(400).optional(),
	columns: z.array(z.string().max(100)).max(40),
	rows: z.array(z.record(z.string().max(100), CellValue)).max(50),
	truncated: z.boolean(),
});
type Captured = z.infer<typeof captured>;
const failed = z.strictObject({ reason: z.string().max(400) });

function due(context: ServerContext, data: WatchData): boolean {
	return data.lastCaptureAt === null || nowMs(context) - Date.parse(data.lastCaptureAt) >= data.spec.everySeconds * 1000;
}

function trimmed(history: HistoryEntry[]): HistoryEntry[] {
	const sizes = history.map((entry) => JSON.stringify(entry).length);
	let bytes = sizes.reduce((sum, size) => sum + size, 0);
	let drop = Math.max(0, history.length - HISTORY_MAX);
	for (let index = 0; index < drop; index += 1) bytes -= sizes[index] ?? 0;
	while (bytes > HISTORY_BYTES && drop < history.length - 2) {
		bytes -= sizes[drop] ?? 0;
		drop += 1;
	}
	return drop === 0 ? history : history.slice(drop);
}

/** As many of the rows as the record can hold, in order. */
function bounded(entries: Iterable<readonly [string, Row]>): Record<string, Row> {
	const kept: Record<string, Row> = {};
	let count = 0;
	let bytes = 0;
	for (const [print, row] of entries) {
		bytes += JSON.stringify(row).length;
		if (count === BASE_ROWS || bytes > BASE_BYTES) break;
		kept[print] = row;
		count += 1;
	}
	return kept;
}

function stored(data: WatchData, input: Captured, at: string): WatchData {
	const listed: Record<string, Row> = {};
	for (const row of input.rows) listed[fingerprintOf(data.spec.insightId, row)] = row;
	const rows = bounded(Object.entries(listed));
	// Rows the record cannot hold prove nothing gone, like rows the source cut.
	const complete = input.state === "ok" && !input.truncated && Object.keys(rows).length === Object.keys(listed).length;
	const previous = lastUsable(data.history);
	const before = previous === undefined ? new Map<string, string>() : fingerprints(previous);
	const digests = Object.entries(rows).map(([print, row]) => `${print}:${digestOf(row)}`);
	let added = 0;
	let changed = 0;
	for (const [print, digest] of fingerprints({ digests })) {
		const old = before.get(print);
		if (old === undefined) added += 1;
		else if (old !== digest) changed += 1;
	}
	const older = Object.entries(data.rows).filter(([print]) => listed[print] === undefined);
	const gone = complete ? bounded(older) : {};
	// Newest first, so what a full base lets go is what has gone longest unlisted.
	const base: Record<string, Row> = complete ? rows : bounded([...Object.entries(rows), ...older]);
	if (!complete) {
		// An incomplete run proves nothing gone: what it did not list stays in the base.
		for (const [print, digest] of before) if (rows[print] === undefined && base[print] !== undefined) digests.push(`${print}:${digest}`);
	}
	const values: Record<string, number[]> = {};
	for (const row of input.rows) {
		for (const [column, value] of Object.entries(row)) {
			if (typeof value !== "number") continue;
			const list = values[column];
			if (list === undefined) values[column] = [value];
			else list.push(value);
		}
	}
	const seen: Record<string, { first: string; last: string; count: number }> = {};
	for (const print of Object.keys(base)) {
		const known = data.seen[print];
		seen[print] = rows[print] === undefined && known !== undefined ? known : { first: known?.first ?? at, last: at, count: (known?.count ?? 0) + 1 };
	}
	const entry: HistoryEntry = {
		takenAt: at,
		state: input.state,
		complete,
		...(input.reason === undefined ? {} : { reason: input.reason }),
		columns: input.columns,
		rowCount: input.rows.length,
		digests,
		values,
		added,
		removed: Object.keys(gone).length,
		changed,
	};
	return { spec: data.spec, lastCaptureAt: at, rows: base, gone, history: trimmed([...data.history, entry]), seen };
}

/** A capture the record cannot store is a failed one: left `capturing`, the watch would be run again for ever. */
async function run(context: ServerContext, ports: InsightsPorts, record: FeatureRecord<WatchData>): Promise<void> {
	const { spec } = record.data;
	let reason: string;
	try {
		const caller = { surface: record.owner, isOperator: isOperatorSurface(context.deps, record.owner) };
		const answer = await ports.run(context.deps, caller, spec.insightId, spec.args);
		if (answer.ok && answer.state !== "unavailable") {
			const kept = await context.features.act(WATCH, record.key, "stored", {
				state: answer.state,
				...(answer.reason === undefined ? {} : { reason: answer.reason.slice(0, 400) }),
				columns: [...answer.columns],
				rows: answer.rows,
				truncated: answer.truncated,
			});
			if (kept.ok) return;
			reason = kept.error;
		} else reason = answer.ok ? (answer.reason ?? "unavailable") : answer.problem;
	} catch (cause) {
		reason = cause instanceof Error ? cause.message : String(cause);
	}
	await context.features.act(WATCH, record.key, "fail", { reason: reason.slice(0, 400) });
}

async function followUp(context: ServerContext, record: FeatureRecord<WatchData>): Promise<void> {
	await reconcileFindings(context, record);
	await evaluateRules(context, record.key);
}

export function watchModule(ports: InsightsPorts): FeatureModule {
	const capture = (from: string) =>
		action<WatchData, unknown>({
			from: [from],
			to: "capturing",
			role: "owner",
			input: NONE,
			guard: (context) => (due(context, context.record.data) ? null : "the watch interval has not elapsed"),
			effect: (context) => run(context, ports, context.moved),
		});
	return feature<WatchData>({
		id: WATCH,
		create: creation<WatchData, z.infer<typeof create>>({
			role: "surface",
			input: create,
			key: (input, actor) => watchKey(actor.surface, input.insightId, definedArgs(input.args)),
			repo: (input) => input.args.repo,
			guard: ({ input, actor, deps }) => insightRefusal(deps, ports, actor.surface, input.insightId, input.args.repo, actor.isOperator),
			data: ({ input, actor }) => ({
				spec: { insightId: input.insightId, args: definedArgs(input.args), everySeconds: input.everySeconds, authority: actor.isOperator ? "operator" : "surface" },
				lastCaptureAt: null,
				rows: {},
				gone: {},
				history: [],
				seen: {},
			}),
		}),
		actions: {
			capture: capture("active"),
			recapture: capture("degraded"),
			stored: action<WatchData, Captured>({
				from: ["capturing"],
				to: "active",
				role: "server",
				input: captured,
				event: "insights.snapshot.captured",
				data: (context) => stored(context.record.data, context.input, iso(nowMs(context))),
				effect: (context) => followUp(context, context.moved),
			}),
			fail: action<WatchData, z.infer<typeof failed>>({
				from: ["capturing"],
				to: "degraded",
				role: "server",
				input: failed,
				event: "insights.snapshot.unavailable",
				data: (context) => {
					const at = iso(nowMs(context));
					const entry: HistoryEntry = { takenAt: at, state: "unavailable", complete: false, reason: context.input.reason, columns: [], rowCount: 0, digests: [], values: {}, added: 0, removed: 0, changed: 0 };
					return { ...context.record.data, lastCaptureAt: at, history: trimmed([...context.record.data.history, entry]) };
				},
				effect: (context) => followUp(context, context.moved),
			}),
			retire: action<WatchData, unknown>({ from: ["active", "degraded"], to: "retired", role: "owner", input: NONE }),
		},
		queries: {
			diff: query({
				role: "surface",
				input: z.strictObject({ key: z.string().min(1).max(256) }),
				run: async (context) => {
					const record = await context.features.get<WatchData>(WATCH, context.input.key);
					if (record === null || !(context.actor.isOperator || context.actor.surface === record.owner)) return { result: "not-found" };
					const usable = record.data.history.filter((entry) => entry.state !== "unavailable");
					const to = usable.at(-1);
					if (to === undefined) return { result: "no-snapshot" };
					const from = usable.at(-2);
					const before = from === undefined ? new Map<string, string>() : fingerprints(from);
					const after = fingerprints(to);
					return {
						result: "ok",
						from: from?.takenAt ?? null,
						to: to.takenAt,
						complete: to.complete,
						added: [...after.keys()].filter((print) => !before.has(print)).map((print) => record.data.rows[print]),
						removed: Object.values(record.data.gone),
						changed: [...after].filter(([print, digest]) => before.has(print) && before.get(print) !== digest).map(([print]) => record.data.rows[print]),
					};
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords<WatchData>(context, WATCH, { state: ["active", "degraded", "capturing"] })) {
					if (record.state === "capturing") {
						if (nowMs(context) - Date.parse(record.updatedAt) >= CAPTURE_STALE_MS) await run(context, ports, record);
					} else if (due(context, record.data)) {
						await context.features.act(WATCH, record.key, record.state === "active" ? "capture" : "recapture");
					}
				}
			},
		},
	});
}
