import { readFileSync } from "node:fs";
/**
 * Deterministic canary gating for loop feature flags.
 *
 * `canaryGate` hashes a stable key into a bucket in 0..99 (FNV-1a 32-bit,
 * modulo 100) and turns the key on when its bucket is below `pct`, so the
 * same key always makes the same decision for a given percentage and a
 * slightly larger percentage never turns off a key that was on. `pct` is
 * clamped to 0..100 (a non-finite `pct` counts as 0): 0% is all off and
 * 100% is all on. `canarySplit` partitions a key list that way, with both
 * sides sorted. Pure: no I/O, no mutation of the input.
 */

/** FNV-1a 32-bit hash of `key`, as an unsigned 32-bit integer. */
function hashKey(key: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < key.length; i++) {
		hash ^= key.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/** `pct` clamped to 0..100; non-finite counts as 0. */
function clampPct(pct: number): number {
	if (!Number.isFinite(pct)) return 0;
	return Math.min(100, Math.max(0, pct));
}

/**
 * Whether `key` is in the canary at `pct` percent: true exactly when the
 * key's stable bucket (its FNV-1a hash modulo 100) is below `pct`. The same
 * key and percentage always agree, so the decision is stable across calls
 * and processes. Pure: no I/O.
 */
export function canaryGate(key: string, pct: number): boolean {
	return hashKey(key) % 100 < clampPct(pct);
}

/** The canary split of `keys`: the keys on at `pct` and the rest, both sorted. */
export interface CanarySplit {
	on: string[];
	off: string[];
}

/**
 * Partition `keys` by `canaryGate(key, pct)`, each side sorted ascending.
 * The input list is not mutated and duplicate entries are preserved.
 * Pure: no I/O.
 */
export function canarySplit(keys: readonly string[], pct: number): CanarySplit {
	const on: string[] = [];
	const off: string[] = [];
	for (const key of keys) (canaryGate(key, pct) ? on : off).push(key);
	on.sort();
	off.sort();
	return { on, off };
}

/**
 * Loop canary verdict over a fixture graph (S8 8.1 operationalisation).
 *
 * The `canaryGate`/`canarySplit` gate above is the flag surface; this section
 * is the nightly measure tool for it. `evaluateLoopCanary` checks a fixture
 * graph's stores and links against the six loop stores and returns a report
 * whose verdict is `green` when every node and link names a known store and
 * every link endpoint exists, and `red` otherwise — a red report names the
 * failing store or link in `failures`, `failedStores` and `failedLinks`.
 * A missed run is a board finding, carried on the report as
 * `lastSuccessAgeMs`/`missedRun`/`boardFinding`, never as a timer side
 * effect. Pure: no I/O, no clock of its own (`nowMs`/`lastSuccessMs` are
 * parameters).
 */

/** The six stores the loop canary reports on, in report order. */
export const LOOP_CANARY_STORES = ["hindsight", "lightrag", "timescale", "greptime", "dragonfly", "devnet"] as const;
export type LoopCanaryStore = (typeof LOOP_CANARY_STORES)[number];

/** A node in the fixture graph, and the store that owns it. */
export interface LoopCanaryNode {
	id: string;
	store: string;
}

/** A link between two fixture nodes, owned by one store. */
export interface LoopCanaryLink {
	id: string;
	from: string;
	to: string;
	store: string;
}

/** The fixture graph the canary checks: nodes, links, and the graph identity. */
export interface LoopCanaryFixture {
	graphId: string;
	nodes: LoopCanaryNode[];
	links: LoopCanaryLink[];
}

export type LoopCanaryFailureKind = "store" | "link" | "node";

/** One failing check, naming the failing store or link. */
export interface LoopCanaryFailure {
	kind: LoopCanaryFailureKind;
	/** The failing store, link or node id. */
	id: string;
	/** The store the failure belongs to, when known. */
	store: string;
	reason: string;
}

/** The canary verdict: `green` when no check failed, `red` otherwise. */
export type LoopCanaryVerdict = "green" | "red";

/** The loop canary report: the single JSON line the CLI prints every run. */
export interface LoopCanaryReport {
	verdict: LoopCanaryVerdict;
	graphId: string;
	/** Distinct failing stores, in first-seen order; empty on green. */
	failedStores: string[];
	/** Distinct failing link ids, in first-seen order; empty on green. */
	failedLinks: string[];
	failures: LoopCanaryFailure[];
	/** The age of the last successful run at `nowMs`, in ms; null when unknown. */
	lastSuccessAgeMs: number | null;
	/** Whether the last success is older than the missed-run threshold. */
	missedRun: boolean;
	/** The board finding for the missed run, as a sentence. */
	boardFinding: string;
}

export interface LoopCanaryOptions {
	/** The instant the last-success age is read at, epoch ms. Defaults to `Date.now()`. */
	nowMs?: number;
	/** When the last run succeeded, epoch ms; unset means unknown. */
	lastSuccessMs?: number;
	/** How old the last success may be before the run counts as missed, in ms. */
	missedRunThresholdMs?: number;
}

/** Nightly canary, plus 12 hours of slack, before a missed run is called out. */
export const LOOP_CANARY_MISSED_RUN_THRESHOLD_MS = 36 * 60 * 60 * 1000;

/**
 * The built-in fixture graph: one node per loop store, chained in store
 * order so every link endpoint exists and every store is known. This is the
 * graph the staged timer runs over when no `--fixture` is given.
 */
export const DEFAULT_LOOP_CANARY_FIXTURE: LoopCanaryFixture = {
	graphId: "loop-canary-graph",
	nodes: [
		{ id: "recall-node", store: "hindsight" },
		{ id: "frontier-node", store: "lightrag" },
		{ id: "clock-node", store: "timescale" },
		{ id: "firehose-node", store: "greptime" },
		{ id: "hotstate-node", store: "dragonfly" },
		{ id: "anchor-node", store: "devnet" },
	],
	links: [
		{ id: "recall-frontier", from: "recall-node", to: "frontier-node", store: "hindsight" },
		{ id: "frontier-clock", from: "frontier-node", to: "clock-node", store: "lightrag" },
		{ id: "clock-firehose", from: "clock-node", to: "firehose-node", store: "timescale" },
		{ id: "firehose-hotstate", from: "firehose-node", to: "hotstate-node", store: "greptime" },
		{ id: "hotstate-anchor", from: "hotstate-node", to: "anchor-node", store: "dragonfly" },
		{ id: "anchor-recall", from: "anchor-node", to: "recall-node", store: "devnet" },
	],
};

/** Whether `store` is one of the six loop stores. */
export function isLoopCanaryStore(store: string): store is LoopCanaryStore {
	return (LOOP_CANARY_STORES as readonly string[]).includes(store);
}

/**
 * Check `fixture`'s stores and links and return the verdict report. A node
 * on an unknown store, a link owned by an unknown store, a link whose
 * endpoint exists in no node, and any duplicate node or link id each fail
 * with the store or link named. The report's missed-run fields are read
 * from `options` only. Pure: no I/O.
 */
export function evaluateLoopCanary(fixture: LoopCanaryFixture, options: LoopCanaryOptions = {}): LoopCanaryReport {
	const failures: LoopCanaryFailure[] = [];
	const nodeIds = new Set<string>();
	for (const node of fixture.nodes) {
		if (nodeIds.has(node.id)) failures.push({ kind: "node", id: node.id, store: node.store, reason: `duplicate node ${node.id}` });
		nodeIds.add(node.id);
		if (!isLoopCanaryStore(node.store)) {
			failures.push({ kind: "store", id: node.id, store: node.store, reason: `node ${node.id} names unknown store ${node.store}` });
		}
	}
	const linkIds = new Set<string>();
	for (const link of fixture.links) {
		if (linkIds.has(link.id)) failures.push({ kind: "link", id: link.id, store: link.store, reason: `duplicate link ${link.id}` });
		linkIds.add(link.id);
		if (!isLoopCanaryStore(link.store)) {
			failures.push({ kind: "link", id: link.id, store: link.store, reason: `link ${link.id} names unknown store ${link.store}` });
		}
		if (!nodeIds.has(link.from)) {
			failures.push({ kind: "link", id: link.id, store: link.store, reason: `link ${link.id} references missing node ${link.from}` });
		}
		if (!nodeIds.has(link.to)) {
			failures.push({ kind: "link", id: link.id, store: link.store, reason: `link ${link.id} references missing node ${link.to}` });
		}
	}
	const failedStores: string[] = [];
	const failedLinks: string[] = [];
	for (const failure of failures) {
		if (!failedStores.includes(failure.store)) failedStores.push(failure.store);
		if (failure.kind === "link" && !failedLinks.includes(failure.id)) failedLinks.push(failure.id);
	}
	const nowMs = options.nowMs ?? Date.now();
	const thresholdMs = options.missedRunThresholdMs ?? LOOP_CANARY_MISSED_RUN_THRESHOLD_MS;
	const lastSuccessAgeMs = options.lastSuccessMs === undefined ? null : Math.max(0, nowMs - options.lastSuccessMs);
	const missedRun = lastSuccessAgeMs !== null && lastSuccessAgeMs > thresholdMs;
	const boardFinding =
		lastSuccessAgeMs === null
			? "board finding: no last-success recorded; missed run not assessable"
			: missedRun
				? `board finding: canary missed run; last success ${lastSuccessAgeMs}ms ago`
				: `board finding: canary within missed-run threshold; last success ${lastSuccessAgeMs}ms ago`;
	return {
		verdict: failures.length === 0 ? "green" : "red",
		graphId: fixture.graphId,
		failedStores,
		failedLinks,
		failures,
		lastSuccessAgeMs,
		missedRun,
		boardFinding,
	};
}

/** One JSON line for the report. */
export function formatLoopCanaryReport(report: LoopCanaryReport): string {
	return `${JSON.stringify(report)}\n`;
}

export const LOOP_CANARY_USAGE = `usage: bun packages/mcp-server/src/loop-canary.ts [--fixture <path>] [--now <epoch-ms|iso>] [--last-success <epoch-ms|iso>] [--help]
runs the loop canary over a fixture graph and prints the verdict as one JSON line
exit 0 is green; exit 1 is red, naming the failing store or link; exit 2 is a usage or fixture error
`;

/** Thrown on a malformed fixture or argument. */
export class LoopCanaryUsageError extends Error {
	override readonly name = "LoopCanaryUsageError";
}

function parseTimeArg(name: string, value: string): number {
	const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
	if (!Number.isFinite(ms) || ms < 0) throw new LoopCanaryUsageError(`${name} must be an epoch-ms or ISO timestamp, got ${value}`);
	return ms;
}

/** Validate unknown JSON as a fixture graph, or throw naming the bad field. */
export function parseLoopCanaryFixture(value: unknown): LoopCanaryFixture {
	if (typeof value !== "object" || value === null) throw new LoopCanaryUsageError("fixture must be a JSON object");
	const record = value as Record<string, unknown>;
	if (typeof record.graphId !== "string" || record.graphId === "") throw new LoopCanaryUsageError("fixture.graphId must be a non-empty string");
	if (!Array.isArray(record.nodes)) throw new LoopCanaryUsageError("fixture.nodes must be an array");
	if (!Array.isArray(record.links)) throw new LoopCanaryUsageError("fixture.links must be an array");
	const nodes = record.nodes.map((entry, i) => {
		if (typeof entry !== "object" || entry === null) throw new LoopCanaryUsageError(`fixture.nodes[${i}] must be an object`);
		const n = entry as Record<string, unknown>;
		if (typeof n.id !== "string" || n.id === "") throw new LoopCanaryUsageError(`fixture.nodes[${i}].id must be a non-empty string`);
		if (typeof n.store !== "string" || n.store === "") throw new LoopCanaryUsageError(`fixture.nodes[${i}].store must be a non-empty string`);
		return { id: n.id, store: n.store };
	});
	const links = record.links.map((entry, i) => {
		if (typeof entry !== "object" || entry === null) throw new LoopCanaryUsageError(`fixture.links[${i}] must be an object`);
		const l = entry as Record<string, unknown>;
		for (const key of ["id", "from", "to", "store"] as const) {
			if (typeof l[key] !== "string" || l[key] === "") throw new LoopCanaryUsageError(`fixture.links[${i}].${key} must be a non-empty string`);
		}
		return { id: l.id as string, from: l.from as string, to: l.to as string, store: l.store as string };
	});
	return { graphId: record.graphId, nodes, links };
}

export interface LoopCanaryIo {
	stdout: (line: string) => void;
	stderr: (line: string) => void;
	/** Reads a fixture file; tests inject this, the module main reads the fs. */
	readFixture?: (path: string) => string;
	nowMs?: number;
}

/**
 * The CLI over the fixture graph: one JSON line on stdout, exit 0 on green
 * and 1 on red. A red run also writes one stderr line naming the failing
 * store or link. Usage and fixture errors are exit 2 with the reason on
 * stderr and no verdict line.
 */
export function main(argv: readonly string[], io: LoopCanaryIo): number {
	if (argv.includes("--help") || argv.includes("-h")) {
		io.stdout(LOOP_CANARY_USAGE);
		return 0;
	}
	let fixturePath: string | null = null;
	let nowMs: number | undefined = io.nowMs;
	let lastSuccessMs: number | undefined;
	try {
		for (let i = 0; i < argv.length; i++) {
			const arg = argv[i] as string;
			const takeValue = (name: string): string => {
				const value = argv[++i];
				if (value === undefined) throw new LoopCanaryUsageError(`${name} requires a value`);
				return value;
			};
			if (arg === "--fixture") fixturePath = takeValue("--fixture");
			else if (arg === "--now") nowMs = parseTimeArg("--now", takeValue("--now"));
			else if (arg === "--last-success") lastSuccessMs = parseTimeArg("--last-success", takeValue("--last-success"));
			else throw new LoopCanaryUsageError(`unknown argument ${arg}`);
		}
	} catch (cause) {
		io.stderr(`${cause instanceof LoopCanaryUsageError ? cause.message : String(cause)}\n${LOOP_CANARY_USAGE}`);
		return 2;
	}
	let fixture = DEFAULT_LOOP_CANARY_FIXTURE;
	if (fixturePath !== null) {
		try {
			if (!io.readFixture) throw new LoopCanaryUsageError("--fixture requires the fs-backed module main");
			const raw = io.readFixture(fixturePath);
			fixture = parseLoopCanaryFixture(JSON.parse(raw) as unknown);
		} catch (cause) {
			io.stderr(`loop-canary: fixture unreadable: ${cause instanceof Error ? cause.message : String(cause)}\n`);
			return 2;
		}
	}
	const report = evaluateLoopCanary(fixture, { ...(nowMs === undefined ? {} : { nowMs }), ...(lastSuccessMs === undefined ? {} : { lastSuccessMs }) });
	io.stdout(formatLoopCanaryReport(report));
	if (report.verdict === "red") {
		io.stderr(`loop-canary FAILED store=${report.failedStores.join(",")} link=${report.failedLinks.join(",")}\n`);
		return 1;
	}
	return 0;
}

// Module main: the fs read is injected so `main` stays pure for tests.
if (import.meta.main) {
	process.exit(
		main(process.argv.slice(2), {
			stdout: (line) => process.stdout.write(line),
			stderr: (line) => process.stderr.write(line),
			readFixture: (path) => readFileSync(path, "utf8"),
		}),
	);
}
