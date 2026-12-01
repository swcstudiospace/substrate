#!/usr/bin/env bun
/**
 * Compare the two storage-eval evidence dirs and print the numbers table.
 *
 * Usage: bun scripts/ledger-read-eval/compare.ts --dual <dir> --timescale <dir>
 *
 * Reads queries.jsonl / snapshots.json / rss.json / capacity.json / meta.json
 * from each dir. Prints per-query p50/p95/max, pooled read p95 per source,
 * snapshot equality (or the itemized diff), and footprint. Writes report.json
 * next to the script invocation dir. No verdict — the orchestrator applies
 * the pre-registered rule.
 */
import { isRecord } from "../../packages/corpus/src/index.ts";

function arg(name: string, fallback: string): string {
	const argv = process.argv.slice(2);
	const prefix = `--${name}=`;
	for (let i = 0; i < argv.length; i++) {
		const cur = argv[i];
		if (cur === undefined) continue;
		if (cur.startsWith(prefix)) return cur.slice(prefix.length);
		if (cur === `--${name}` && i + 1 < argv.length) {
			const next = argv[i + 1];
			if (next !== undefined) return next;
		}
	}
	return fallback;
}

interface QueryRec {
	set: string;
	name: string;
	ms: number[];
	count: number;
	snapshot: string;
}

/** A queries.jsonl line, validated field by field: every field is still unknown until this checks it. */
function parseQueryRec(line: string): QueryRec {
	const parsed: unknown = JSON.parse(line);
	if (!isRecord(parsed)) throw new Error("a queries.jsonl line is not an object");
	const { set, name, ms, count, snapshot } = parsed;
	if (typeof set !== "string" || typeof name !== "string") throw new Error("a queries.jsonl line needs a string set and name");
	if (!Array.isArray(ms) || ms.some((v) => typeof v !== "number")) throw new Error(`query ${set}/${name} has no numeric ms list`);
	if (typeof count !== "number" || !Number.isInteger(count)) throw new Error(`query ${set}/${name} has no integer count`);
	if (typeof snapshot !== "string") throw new Error(`query ${set}/${name} has no string snapshot`);
	return { set, name, ms, count, snapshot };
}

/** A snapshot that must be a row array: anything else is an error, never a silent empty diff. */
function parseRowArray(text: string): Array<Record<string, unknown>> {
	const parsed: unknown = JSON.parse(text);
	if (!Array.isArray(parsed) || parsed.some((row) => !isRecord(row))) throw new Error("a row snapshot is not an array of objects");
	return parsed;
}

function quantile(sorted: number[], q: number): number {
	if (sorted.length === 0) return Number.NaN;
	const pos = (sorted.length - 1) * q;
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	const loV = sorted[lo];
	const hiV = sorted[hi];
	if (loV === undefined || hiV === undefined) return Number.NaN;
	return loV + (hiV - loV) * (pos - lo);
}

export interface LatencyStats {
	n: number;
	p50: number;
	p95: number;
	max: number;
	mean: number;
}

function stats(ms: number[]): LatencyStats {
	const sorted = [...ms].sort((a, b) => a - b);
	const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
	const max = sorted[sorted.length - 1] ?? Number.NaN;
	return { n: sorted.length, p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), max, mean };
}

const f1 = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : "n/a");

async function load(dir: string): Promise<{ meta: Record<string, unknown>; queries: QueryRec[]; rss: { peakBytes: number }; capacity: unknown }> {
	const meta = (await Bun.file(`${dir}/meta.json`).json()) as Record<string, unknown>;
	const lines = (await Bun.file(`${dir}/queries.jsonl`).text()).trim().split("\n");
	const queries = lines.map((l) => parseQueryRec(l));
	const rss = (await Bun.file(`${dir}/rss.json`).json()) as { peakBytes: number };
	const capacity = (await Bun.file(`${dir}/capacity.json`).json()) as unknown;
	return { meta, queries, rss, capacity };
}

const dual = await load(arg("dual", "evidence/dual"));
const ts = await load(arg("timescale", "evidence/timescale"));

const dualByName = new Map(dual.queries.map((q) => [`${q.set}/${q.name}`, q]));
const tsByName = new Map(ts.queries.map((q) => [`${q.set}/${q.name}`, q]));
const names = [...dualByName.keys()].sort();

const rows: Array<{ query: string; dual: LatencyStats; ts: LatencyStats; equal: boolean }> = [];
const diffs: string[] = [];
for (const name of names) {
	const d = dualByName.get(name);
	const t = tsByName.get(name);
	if (!d || !t) {
		diffs.push(`${name}: missing on one side (dual=${d !== undefined} timescale=${t !== undefined})`);
		continue;
	}
	const equal = d.snapshot === t.snapshot && d.count === t.count;
	if (!equal) {
		diffs.push(`${name}: snapshot differs (counts dual=${d.count} timescale=${t.count})`);
		try {
			const a = parseRowArray(d.snapshot);
			const b = parseRowArray(t.snapshot);
			const width = Math.max(a.length, b.length);
			let shown = 0;
			for (let i = 0; i < width && shown < 10; i++) {
				const left = JSON.stringify(a[i]);
				const right = JSON.stringify(b[i]);
				if (left !== right) {
					diffs.push(`  ${name} [${i}] dual=${(left ?? "").slice(0, 200)} timescale=${(right ?? "").slice(0, 200)}`);
					shown++;
				}
			}
		} catch {
			diffs.push(`  ${name} (non-row snapshots, see snapshots.json)`);
		}
	}
	rows.push({ query: name, dual: stats(d.ms), ts: stats(t.ms), equal });
}

const pool = (qs: QueryRec[]): number[] => qs.filter((q) => q.set !== "w").flatMap((q) => q.ms);
const dualReadP95 = quantile(pool(dual.queries).sort((a, b) => a - b), 0.95);
const tsReadP95 = quantile(pool(ts.queries).sort((a, b) => a - b), 0.95);

const lines: string[] = [];
lines.push(`| query (set/name) | dual p50 ms | dual p95 ms | dual max ms | timescale p50 ms | timescale p95 ms | timescale max ms | rows equal |`);
lines.push(`|---|---|---|---|---|---|---|---|`);
for (const r of rows) {
	lines.push(
		`| ${r.query} | ${f1(r.dual.p50)} | ${f1(r.dual.p95)} | ${f1(r.dual.max)} | ${f1(r.ts.p50)} | ${f1(r.ts.p95)} | ${f1(r.ts.max)} | ${r.equal ? "yes" : "NO"} |`,
	);
}
lines.push(``);
lines.push(`pooled read p95 (all sets but w): dual=${f1(dualReadP95)} ms timescale=${f1(tsReadP95)} ms`);
lines.push(`RSS peak: dual=${dual.rss.peakBytes} B timescale=${ts.rss.peakBytes} B`);
lines.push(`dual capacity: ${JSON.stringify(dual.capacity)}`);
lines.push(`timescale capacity: ${JSON.stringify(ts.capacity)}`);
lines.push(`dual meta: ${JSON.stringify({ runId: dual.meta.runId, seed: dual.meta.seed, totalRows: dual.meta.totalRows, iters: dual.meta.iters, gitHead: dual.meta.gitHead, scratchDropped: dual.meta.scratchDropped, host: dual.meta.host })}`);
lines.push(`timescale meta: ${JSON.stringify({ runId: ts.meta.runId, seed: ts.meta.seed, totalRows: ts.meta.totalRows, iters: ts.meta.iters, gitHead: ts.meta.gitHead, scratchDropped: ts.meta.scratchDropped, host: ts.meta.host })}`);
if (diffs.length > 0) {
	lines.push(``);
	lines.push(`DIFFS:`);
	lines.push(...diffs);
} else {
	lines.push(``);
	lines.push(`DIFFS: none — all snapshots identical`);
}

const report = {
	dualReadP95Ms: dualReadP95,
	timescaleReadP95Ms: tsReadP95,
	queries: rows.map((r) => ({ query: r.query, dual: r.dual, timescale: r.ts, rowsEqual: r.equal })),
	rssPeakBytes: { dual: dual.rss.peakBytes, timescale: ts.rss.peakBytes },
	capacity: { dual: dual.capacity, timescale: ts.capacity },
	meta: { dual: dual.meta, timescale: ts.meta },
	diffs,
};
await Bun.write("evidence/report.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(lines.join("\n"));
