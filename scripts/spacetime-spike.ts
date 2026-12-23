#!/usr/bin/env bun
/**
 * The SpacetimeDB presence-mirror spike (v1.19 phase 131, XFD-26): the criteria were written first, and the record says which of
 * them are met. It is a record, not a feature: no server, CLI or package code imports it or names the store as a dependency.
 *
 *   bun scripts/spacetime-spike.ts [--check]
 *
 * `SUBSTRATE_SPACETIME` is off by default, and off runs the mirror over an in-memory fixture only. There is no live adapter: it
 * needs an account and a published module, so any other value exits 2 without connecting. Latency and cost stay `unmeasured`, an
 * unmeasured criterion is never a pass, and one criterion short of a pass makes the verdict `no-go`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GO_P50_MS } from "./cloud-latency-baseline.ts";

export const REPORT_PATH = "docs/spacetimedb-spike.json";
const ROOT = join(import.meta.dir, "..");

export interface PresenceRow {
	sessionId: string;
	surface: string;
	heartbeatMs: number;
}

/** What a hosted mirror would have to offer: last heartbeat wins, a gone session is removed, and the whole set can be read. */
export interface PresenceMirrorPort {
	upsert(row: PresenceRow): Promise<void>;
	remove(sessionId: string): Promise<void>;
	list(): Promise<PresenceRow[]>;
}

export class FixtureMirror implements PresenceMirrorPort {
	private readonly rows = new Map<string, PresenceRow>();
	async upsert(row: PresenceRow): Promise<void> {
		const held = this.rows.get(row.sessionId);
		if (held === undefined || held.heartbeatMs <= row.heartbeatMs) this.rows.set(row.sessionId, { ...row });
	}
	async remove(sessionId: string): Promise<void> {
		this.rows.delete(sessionId);
	}
	async list(): Promise<PresenceRow[]> {
		return [...this.rows.values()].sort((a, b) => a.sessionId.localeCompare(b.sessionId));
	}
}

export type PresenceStep = { op: "upsert"; row: PresenceRow } | { op: "remove"; sessionId: string };

/** A repeat, a late older heartbeat and a removal: the three ways a mirror drifts from its source. */
export const FIXTURE_STEPS: readonly PresenceStep[] = [
	{ op: "upsert", row: { sessionId: "s1", surface: "omp", heartbeatMs: 100 } },
	{ op: "upsert", row: { sessionId: "s2", surface: "hermes", heartbeatMs: 110 } },
	{ op: "upsert", row: { sessionId: "s1", surface: "omp", heartbeatMs: 200 } },
	{ op: "upsert", row: { sessionId: "s1", surface: "omp", heartbeatMs: 150 } },
	{ op: "upsert", row: { sessionId: "s2", surface: "hermes", heartbeatMs: 110 } },
	{ op: "upsert", row: { sessionId: "s3", surface: "cursor", heartbeatMs: 120 } },
	{ op: "remove", sessionId: "s3" },
];
export const FIXTURE_EXPECTED: readonly PresenceRow[] = [
	{ sessionId: "s1", surface: "omp", heartbeatMs: 200 },
	{ sessionId: "s2", surface: "hermes", heartbeatMs: 110 },
];

export async function mirrorConverges(port: PresenceMirrorPort): Promise<boolean> {
	for (const step of FIXTURE_STEPS) await (step.op === "upsert" ? port.upsert(step.row) : port.remove(step.sessionId));
	return Bun.deepEquals(await port.list(), FIXTURE_EXPECTED);
}

/** Package sources that name the store's SDK or read the spike's flag. The registry row that documents the flag and the router's store names are not a use. */
export async function productionUses(root: string = ROOT): Promise<string[]> {
	const found: string[] = [];
	for await (const path of new Bun.Glob("packages/**/*.ts").scan({ cwd: root })) {
		if (path.includes("node_modules/") || path.endsWith(".test.ts") || path.endsWith("/flag-registry.ts")) continue;
		if (/SUBSTRATE_SPACETIME|(?:\bfrom\s*|\bexport\s+(?:type\s+)?(?:\{[^}]*\}|\*)\s*from\s*|\bimport\s*(?:\(\s*)?["'`][^"'`]*spacetime|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`][^"'`]*spacetime/i.test(readFileSync(join(root, path), "utf8"))) found.push(path);
	}
	return found.sort();
}

export interface SpikeInputs {
	converges: boolean;
	productionUses: number;
	cloudP50Ms: number | null;
	monthlyUsd: number | null;
}
export interface CriterionResult {
	id: string;
	criterion: string;
	observed: string;
	result: "pass" | "fail" | "unmeasured";
}

/** The most a mirror of a cache-only signal may cost a month. A proposal for the owner. */
export const MAX_MONTHLY_USD = 10;
const MAX_P50_MS = GO_P50_MS["spacetimedb-cloud"].maxMs;

export function judgeSpike(inputs: SpikeInputs): { criteria: CriterionResult[]; verdict: "go" | "no-go" } {
	const limit = (value: number | null, max: number): CriterionResult["result"] => (value === null ? "unmeasured" : value <= max ? "pass" : "fail");
	const criteria: CriterionResult[] = [
		{ id: "converges", criterion: "after repeated, late and removed heartbeats the mirror equals the source", observed: inputs.converges ? "equal, on the in-memory fixture" : "drifted", result: inputs.converges ? "pass" : "fail" },
		{ id: "latency", criterion: `hosted upsert-and-list p50 at most ${MAX_P50_MS} ms`, observed: inputs.cloudP50Ms === null ? "unmeasured: no account, no call made" : `${inputs.cloudP50Ms} ms`, result: limit(inputs.cloudP50Ms, MAX_P50_MS) },
		{ id: "cost", criterion: `at most US$${MAX_MONTHLY_USD} a month`, observed: inputs.monthlyUsd === null ? "unmeasured: no account, no plan chosen" : `US$${inputs.monthlyUsd}`, result: limit(inputs.monthlyUsd, MAX_MONTHLY_USD) },
		{ id: "independence", criterion: "no production path depends on it", observed: `${inputs.productionUses} use(s) in packages/`, result: inputs.productionUses === 0 ? "pass" : "fail" },
	];
	return { criteria, verdict: criteria.every((row) => row.result === "pass") ? "go" : "no-go" };
}

export async function renderReport(root: string = ROOT): Promise<string> {
	const judged = judgeSpike({ converges: await mirrorConverges(new FixtureMirror()), productionUses: (await productionUses(root)).length, cloudP50Ms: null, monthlyUsd: null });
	const report = {
		version: 1,
		generatedBy: "bun scripts/spacetime-spike.ts",
		subject: "SpacetimeDB Cloud as a presence mirror",
		...judged,
		consequence: "presence stays on the local cache store; the placement policy keeps the class local-only",
		reopenWhen: "the owner opens an account and the latency and cost criteria can be measured",
	};
	return `${JSON.stringify(report, null, "\t")}\n`;
}

export async function main(argv: readonly string[] = process.argv.slice(2), env: Record<string, string | undefined> = process.env, root: string = ROOT): Promise<number> {
	if (argv.some((arg) => arg !== "--check")) {
		process.stderr.write("usage: bun scripts/spacetime-spike.ts [--check]\n");
		return 2;
	}
	const flag = env.SUBSTRATE_SPACETIME?.trim().toLowerCase() ?? "";
	if (flag !== "" && flag !== "off") {
		process.stderr.write("SUBSTRATE_SPACETIME: only off is supported; the spike has no live adapter and nothing was contacted\n");
		return 2;
	}
	const text = await renderReport(root);
	const path = join(root, REPORT_PATH);
	if (!argv.includes("--check")) {
		writeFileSync(path, text);
		return 0;
	}
	if (existsSync(path) && readFileSync(path, "utf8") === text) return 0;
	process.stderr.write(`${REPORT_PATH} is stale; run bun scripts/spacetime-spike.ts\n`);
	return 1;
}

if (import.meta.main) process.exit(await main());
