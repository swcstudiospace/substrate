#!/usr/bin/env bun
/**
 * Fabric coverage check (`bun scripts/fabric-coverage-check.ts`): does the live
 * fabric still cover what `docs/fabric-coverage-baseline.json` (phase 99)
 * pinned, or has a resource regressed since the baseline was captured.
 *
 *   bun scripts/fabric-coverage-check.ts [--baseline <path>] [--json]
 *
 * The baseline pins one row per resource (resource/state/source) plus counts;
 * detail blobs (TEI/corpus) are deliberately not pinned. The check captures the
 * current status through the same builders the `fabric_status` tool reads
 * (`gatherFabricFacts(substrate.fabricSources())` + `buildFabricStatus`), then
 * diffs per resource: state changes (with newly unconfigured/unavailable called
 * out), count deltas, and the changed rows printed by name.
 *
 * Exit codes: 0 clean (no changes, or improvements only), 1 at least one
 * regression, 2 usage or an internal failure (missing/unreadable/invalid
 * baseline, a capture failure). A missing baseline is a usage error, never a
 * crash: the fix is to capture the baseline first, not a stack trace.
 *
 * Invariants (the co-located test holds each one):
 * - Read-only. The baseline is read, never written; the capture only reads the
 *   planes' probes under the fabric's own deadlines (a slow plane reads as
 *   unavailable for itself alone, never throws).
 * - No secrets. Rows carry names, states and fixed source phrases only — the
 *   fabric types already exclude URLs, hosts, ports and tokens, and this script
 *   prints nothing else.
 * - Counts are recomputed from the rows on both sides; the stored baseline
 *   counts are a readability aid, and a mismatch with the rows is a warning,
 *   not a verdict.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../packages/mcp-server/src/config.ts";
import { gatherFabricFacts } from "../packages/mcp-server/src/fabric/gather.ts";
import { buildFabricStatus } from "../packages/mcp-server/src/fabric/status.ts";
import { FABRIC_RESOURCES, type FabricResourceStatus, type FabricState, type FabricStatus } from "../packages/mcp-server/src/fabric/types.ts";
import { Substrate } from "../packages/mcp-server/src/service.ts";

/** The baseline path when `--baseline` is absent: the file U1 captured. */
export const DEFAULT_BASELINE_PATH = join(import.meta.dir, "..", "docs", "fabric-coverage-baseline.json");

const USAGE = "usage: bun scripts/fabric-coverage-check.ts [--baseline <path>] [--json]";

const STATES: readonly FabricState[] = ["ok", "degraded", "unavailable", "unconfigured"];

/** Worse reads as a larger number; unavailable and unconfigured tie (both down). */
const STATE_RANK: Record<FabricState, number> = { ok: 0, degraded: 1, unavailable: 2, unconfigured: 2 };

/** One baseline row: the resource, its state, and the fixed phrase naming the reading's source. */
export interface BaselineRow {
	resource: string;
	endpointClass: string;
	state: FabricState;
	source: string;
}

export interface Baseline {
	version: 1;
	capturedAt: string;
	capturedBy: string;
	resources: BaselineRow[];
	counts: Record<FabricState, number>;
	notes: string[];
}

/** A usage error (exit 2): the message is printed, never thrown to the operator. */
export class BaselineError extends Error {
	override name = "BaselineError";
}

/** Reads one property of a parsed JSON value without asserting its shape. */
function field(value: unknown, key: string): unknown {
	if (typeof value !== "object" || value === null) return undefined;
	return Object.entries(value).find(([entryKey]) => entryKey === key)?.[1];
}

/** Parse and validate baseline JSON; throws BaselineError naming the problem. */
export function loadBaseline(text: string, displayPath: string): Baseline {
	const invalid = (reason: string): BaselineError => new BaselineError(`invalid baseline ${displayPath}: ${reason}`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw invalid("not JSON");
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw invalid("top level is not an object");
	if (field(parsed, "version") !== 1) throw invalid("version must be 1");
	const capturedAt = field(parsed, "capturedAt");
	if (typeof capturedAt !== "string" || capturedAt.length === 0) throw invalid("capturedAt must be a non-empty string");
	const capturedBy = field(parsed, "capturedBy");
	const rawResources = field(parsed, "resources");
	if (!Array.isArray(rawResources)) throw invalid("resources must be an array");
	const seen = new Set<string>();
	const resources: BaselineRow[] = rawResources.map((entry, index) => {
		const at = `resources[${index}]`;
		const resource = field(entry, "resource");
		if (typeof resource !== "string" || !FABRIC_RESOURCES.some((candidate) => candidate === resource))
			throw invalid(`${at}.resource is not a known fabric resource`);
		if (seen.has(resource)) throw invalid(`duplicate row for ${resource}`);
		seen.add(resource);
		const endpointClass = field(entry, "endpointClass");
		if (typeof endpointClass !== "string" || endpointClass.length === 0) throw invalid(`${at}.endpointClass must be a non-empty string`);
		const state = field(entry, "state");
		if (typeof state !== "string" || !STATES.some((candidate) => candidate === state)) throw invalid(`${at}.state must be one of ${STATES.join("|")}`);
		// `state` passed the enum check above; the name carries the validated type.
		const rowState: FabricState = state as FabricState;
		const source = field(entry, "source");
		if (typeof source !== "string" || source.length === 0) throw invalid(`${at}.source must be a non-empty string`);
		return { resource, endpointClass, state: rowState, source };
	});
	for (const name of FABRIC_RESOURCES) {
		if (!seen.has(name)) throw invalid(`missing row for ${name}`);
	}
	const rawCounts = field(parsed, "counts");
	const counts: Record<FabricState, number> = { ok: 0, degraded: 0, unavailable: 0, unconfigured: 0 };
	for (const state of STATES) {
		const value = field(rawCounts, state);
		if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw invalid(`counts.${state} must be a non-negative integer`);
		counts[state] = value;
	}
	const rawNotes = field(parsed, "notes");
	if (!Array.isArray(rawNotes)) throw invalid("notes must be an array of strings");
	const notes: string[] = [];
	for (const note of rawNotes) {
		if (typeof note !== "string") throw invalid("notes must be an array of strings");
		notes.push(note);
	}
	return { version: 1, capturedAt, capturedBy: typeof capturedBy === "string" ? capturedBy : "", resources, counts, notes };
}

/** The counts the rows imply, on either side of the diff. */
export function recomputeCounts(rows: readonly { state: FabricState }[]): Record<FabricState, number> {
	const counts: Record<FabricState, number> = { ok: 0, degraded: 0, unavailable: 0, unconfigured: 0 };
	for (const row of rows) counts[row.state] += 1;
	return counts;
}

export type ChangeKind = "regression" | "improvement" | "lateral-regression";

export interface ResourceChange {
	resource: string;
	baseline: FabricState;
	current: FabricState;
	kind: ChangeKind;
	/** Set when the current state is newly unconfigured/unavailable. */
	note: string | null;
	currentSource: string;
}

export interface CoverageDiff {
	changes: ResourceChange[];
	regressions: ResourceChange[];
	improvements: ResourceChange[];
	baselineCounts: Record<FabricState, number>;
	currentCounts: Record<FabricState, number>;
}

/** Diff the baseline rows against the current status. Pure: no I/O, no clock. */
export function compareBaseline(baseline: Baseline, current: FabricStatus): CoverageDiff {
	const currentByResource = new Map<string, FabricResourceStatus>();
	for (const row of current.resources) currentByResource.set(row.resource, row);
	const changes: ResourceChange[] = [];
	for (const row of baseline.resources) {
		const live = currentByResource.get(row.resource);
		if (live === undefined) {
			changes.push({ resource: row.resource, baseline: row.state, current: "unavailable", kind: "regression", note: "newly unavailable (missing from current status)", currentSource: "fabric-coverage-check" });
			continue;
		}
		if (live.state === row.state) continue;
		const rankDelta = STATE_RANK[live.state] - STATE_RANK[row.state];
		const kind: ChangeKind = rankDelta > 0 ? "regression" : rankDelta < 0 ? "improvement" : "lateral-regression";
		const note =
			live.state === "unconfigured" && row.state !== "unconfigured"
				? "newly unconfigured"
				: live.state === "unavailable" && row.state !== "unavailable"
					? "newly unavailable"
					: null;
		changes.push({ resource: row.resource, baseline: row.state, current: live.state, kind, note, currentSource: live.source });
	}
	return {
		changes,
		regressions: changes.filter((change) => change.kind !== "improvement"),
		improvements: changes.filter((change) => change.kind === "improvement"),
		baselineCounts: recomputeCounts(baseline.resources),
		currentCounts: { ...current.counts },
	};
}

function formatCounts(counts: Record<FabricState, number>): string {
	return STATES.map((state) => `${state}=${counts[state]}`).join(" ");
}

function formatDeltas(baselineCounts: Record<FabricState, number>, currentCounts: Record<FabricState, number>): string {
	const parts = STATES.filter((state) => baselineCounts[state] !== currentCounts[state]).map(
		(state) => `${state} ${baselineCounts[state]}->${currentCounts[state]}`,
	);
	return parts.length === 0 ? "counts unchanged" : `counts: ${parts.join(", ")}`;
}

/** The human report: one line per changed row, so a regression names its resources. */
export function formatReport(diff: CoverageDiff): string {
	const lines: string[] = [];
	if (diff.changes.length === 0) {
		lines.push(`fabric-coverage: clean (${formatCounts(diff.currentCounts)})`);
		return lines.join("\n");
	}
	const regressions = diff.regressions.length;
	const improvements = diff.improvements.length;
	const verdict = regressions > 0 ? `REGRESSION (${regressions} regression${regressions === 1 ? "" : "s"})` : `clean with ${improvements} improvement${improvements === 1 ? "" : "s"}`;
	lines.push(`fabric-coverage: ${verdict}`);
	for (const change of diff.changes) {
		const mark = change.kind === "improvement" ? "+" : "!";
		const note = change.note === null ? "" : ` (${change.note})`;
		lines.push(`  ${mark} ${change.resource}: ${change.baseline} -> ${change.current}${note}`);
	}
	lines.push(`  ${formatDeltas(diff.baselineCounts, diff.currentCounts)}`);
	return lines.join("\n");
}

export interface CheckDeps {
	readFile?: (path: string) => string;
	captureCurrent?: () => Promise<FabricStatus>;
	out?: (line: string) => void;
	err?: (line: string) => void;
}

function defaultReadFile(path: string): string {
	try {
		return readFileSync(path, "utf8");
	} catch (cause) {
		if (cause !== null && typeof cause === "object" && "code" in cause && cause.code === "ENOENT")
			throw new BaselineError(`no baseline at ${path}: capture docs/fabric-coverage-baseline.json first`);
		throw new BaselineError(`cannot read baseline ${path}: ${cause instanceof Error ? cause.message : String(cause)}`);
	}
}

/** The live capture: the same builders `fabric_status` reads, against this host's configuration. Read-only. */
async function defaultCaptureCurrent(): Promise<FabricStatus> {
	let substrate: Substrate;
	try {
		substrate = new Substrate(loadConfig());
	} catch (cause) {
		throw new BaselineError(`cannot capture the current fabric: ${cause instanceof Error ? cause.message : String(cause)}`);
	}
	const facts = await gatherFabricFacts(substrate.fabricSources());
	return buildFabricStatus(facts);
}

/** Exit code: 0 clean (or improvements only), 1 regression, 2 usage or internal failure. Never writes. */
export async function main(argv: readonly string[], deps: CheckDeps = {}): Promise<number> {
	const out = deps.out ?? ((line: string) => console.log(line));
	const err = deps.err ?? ((line: string) => console.error(line));
	let baselinePath = DEFAULT_BASELINE_PATH;
	let json = false;
	for (let at = 0; at < argv.length; at += 1) {
		const flag = argv[at];
		if (flag === "--json") json = true;
		else if (flag === "--help" || flag === "-h") {
			out(USAGE);
			return 0;
		} else if (flag === "--baseline") {
			at += 1;
			const value = argv[at]?.trim() ?? "";
			if (value === "") {
				err(`--baseline needs a path\n${USAGE}`);
				return 2;
			}
			baselinePath = value;
		} else {
			err(`unknown argument: ${flag}\n${USAGE}`);
			return 2;
		}
	}
	let baseline: Baseline;
	try {
		baseline = loadBaseline((deps.readFile ?? defaultReadFile)(baselinePath), baselinePath);
	} catch (cause) {
		err(`${cause instanceof Error ? cause.message : String(cause)}\n${USAGE}`);
		return 2;
	}
	const stored = baseline.counts;
	const recomputed = recomputeCounts(baseline.resources);
	if (STATES.some((state) => stored[state] !== recomputed[state])) {
		err(`warning: baseline counts (${formatCounts(stored)}) do not match its rows (${formatCounts(recomputed)}); rows win`);
	}
	let current: FabricStatus;
	try {
		current = await (deps.captureCurrent ?? defaultCaptureCurrent)();
	} catch (cause) {
		err(`fabric-coverage: capture failed: ${cause instanceof Error ? cause.message : String(cause)}`);
		return 2;
	}
	const diff = compareBaseline(baseline, current);
	if (json) {
		out(
			JSON.stringify(
				{
					baseline: baselinePath,
					baselineCapturedAt: baseline.capturedAt,
					currentCheckedAt: current.checkedAt,
					changes: diff.changes.map(({ resource, baseline: from, current: to, kind, note }) => ({ resource, baseline: from, current: to, kind, note })),
					regressions: diff.regressions.length,
					baselineCounts: diff.baselineCounts,
					currentCounts: diff.currentCounts,
				},
				null,
				2,
			),
		);
	} else {
		out(formatReport(diff));
	}
	return diff.regressions.length > 0 ? 1 : 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
