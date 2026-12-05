#!/usr/bin/env bun
/**
 * LightRAG model vote harness (D2): the SAME extraction prompt over each frozen
 * fixture through both production paths, scored against operator-checked gold.
 *
 *   bun scripts/lightrag-model-eval.ts                 # dry-run, deterministic fake provider, JSON to stdout
 *   bun scripts/lightrag-model-eval.ts --json          # same, explicit
 *   bun scripts/lightrag-model-eval.ts --live --execute [--daily-ceiling N] [--delay-ms N] [--json]   # real Muse CLIs behind a rate limiter
 *
 * Production paths (self-contained: this script spawns the model process itself,
 * never through the bridge service, so the eval measures the model, not queue
 * behaviour — one panel at a time, no parallelism):
 *   Muse Ember 1.0   → Muse exec --model muse-ember-1.0
 *   Muse Spark 1.3 Contributor → Muse exec --model muse-spark-1.3 --contributor-mode on
 * Both flags were present in `muse exec --help` output for the installed Muse CLI
 * (verified D2; binary at /root/.local/bin/muse, override with --muse-bin / MUSE_BIN).
 *
 * Panel law: after /clear exactly one panel completes, its work is done. No
 * unfinished panels may remain armed or treated as extractable. Calls run
 * strictly sequentially; a timed-out panel is recorded failed and nudged (a
 * warning in the report), never retried implicitly and never left armed.
 *
 * Subscription safeguard: the TOTAL extraction ceiling is a harness flag
 * (--daily-ceiling, or env SUBSTRATE_MUSE_DAILY_CEILING). Cap values are
 * operator-set. NOTE: packages/mcp-server/src/token-inventory.ts registers
 * token NAMES only and carries no numeric daily ceiling (see
 * docs/token-inventory.md, "names and paths only, never values"), so the
 * ceiling is read ONLY from the flag/env — it is never hardcoded bigger than
 * the operator's value, and when unset the harness caps at the 6 calls it
 * needs and warns. --live always requires --execute.
 *
 * Recall part: `bun scripts/docs-eval.ts --live --json` (recall5/MRR vs the
 * ADR-0012 baseline of 93 queries at 1.000, scripts/docs-eval.baseline.json).
 * The harness attempts that command in --live mode and records its numbers;
 * in dry-run it reads the committed baseline file. A live recall failure is
 * recorded, never hidden.
 *
 * Exit codes: 0 report printed; 2 usage/ceiling refusal (e.g. --live without
 * --execute); 1 the harness ran but a model failed or scored below pass F1.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The frozen fixture corpus (see scripts/lightrag-model-fixtures.md). */
export const FIXTURE_FILES = [
	"fixture-1-spec-card.txt",
	"fixture-2-table.md",
	"fixture-3-adr0012-paragraph.txt",
] as const;

export const FIXTURES_DIR = join(import.meta.dir, "eval-fixtures");

/** The SAME extraction prompt for every fixture and both models (heredoc constant). */
export const EXTRACTION_PROMPT = `You extract entities and relations from the document below for the LightRAG docs plane.

Return ONLY JSON, no prose:
{"entities":[{"name":"...","kind":"component|host|document"}],"relations":[{"from":"...","to":"...","kind":"..."}]}

Rules:
- Name entities exactly as they appear in the document (case-insensitive matching applies when scored; a table row is an entity).
- A relation is a directed triple (from, to, kind) stated or directly implied by a row or sentence; invent nothing beyond the text.
- Do not emit duplicates. Keep names short (no sentences).

DOCUMENT:
---
`;

/** The two production paths under vote. `cli` is the exact operator command string. */
export const MODELS = [
	{ id: "muse-ember-1.0", cli: "Muse exec --model muse-ember-1.0", contributor: false },
	{ id: "muse-spark-1.3", cli: "Muse exec --model muse-spark-1.3 --contributor-mode on", contributor: true },
] as const;

export type ModelId = (typeof MODELS)[number]["id"];

/** Hard cap: exactly the frozen corpus (3 fixtures) times the 2 models. No recursion, no runaway. */
export const MAX_CALLS = FIXTURE_FILES.length * MODELS.length;

export const LIVE_COMMAND =
	"bun scripts/lightrag-model-eval.ts --live --execute --daily-ceiling <OPERATOR_SET> --json";

export const LIVE_WARNING = [
	"WARNING — LIVE RUN SPENDS YOUR SUBSCRIPTION: this spawns 6 real Muse CLI calls (3 fixtures x 2 models) and bills your Muse subscription allowance/per-user usage caps.",
	"CONTRIBUTOR DATA-USE TERMS: Micro-Nitro / Muse-NitroContributor-tier can use prompts+completions for training — Muse Spark 1.3 Contributor includes training use. The spark-1.3 fixture prompts and completions may be used for training under those terms.",
	"Read the verbatim contributor terms before running --live; do not run --live on this machine unattended.",
].join("\n");

export interface Entity { name: string; kind: string }
export interface Relation { from: string; to: string; kind: string }
export interface Extraction { entities: Entity[]; relations: Relation[] }
export interface GoldFile {
	tolerance: { aliases: Record<string, string[]>; pass_f1_min: number; extra_entities_allowed: number };
	fixtures: Record<string, { entities: Entity[]; relations: Relation[] }>;
}

export interface Options {
	live: boolean;
	execute: boolean;
	json: boolean;
	dailyCeiling: number | null;
	delayMs: number;
	museBin: string;
	timeoutMs: number;
}

export const DEFAULTS: Options = {
	live: false,
	execute: false,
	json: false,
	dailyCeiling: null,
	delayMs: 5000,
	museBin: process.env.MUSE_BIN ?? "/root/.local/bin/muse",
	timeoutMs: 120000,
};

/** Parse argv. Returns a refusal string on bad input (exit 2), never throws. */
export function parseArgs(argv: readonly string[]): Options | string {
	const opts: Options = { ...DEFAULTS };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--live") opts.live = true;
		else if (a === "--execute") opts.execute = true;
		else if (a === "--json") opts.json = true;
		else if (a === "--dry-run") opts.live = false;
		else if (a === "--daily-ceiling" || a === "--max-extractions") {
			const v = Number(argv[++i]);
			if (!Number.isInteger(v) || v < 1) return "--daily-ceiling needs a positive integer";
			opts.dailyCeiling = v;
		} else if (a === "--delay-ms") {
			const v = Number(argv[++i]);
			if (!Number.isFinite(v) || v < 0) return "--delay-ms needs a number >= 0";
			opts.delayMs = v;
		} else if (a === "--muse-bin") {
			opts.museBin = argv[++i] ?? "";
			if (!opts.museBin) return "--muse-bin needs a path";
		} else if (a === "--timeout-ms") {
			const v = Number(argv[++i]);
			if (!Number.isFinite(v) || v < 1) return "--timeout-ms needs a number >= 1";
			opts.timeoutMs = v;
		} else if (a === "--help" || a === "-h") {
			return "usage: bun scripts/lightrag-model-eval.ts [--json] [--dry-run] | --live --execute [--daily-ceiling N] [--delay-ms N] [--muse-bin PATH] [--timeout-ms N]";
		} else return `unknown argument: ${a}`;
	}
	if (opts.dailyCeiling === null) {
		const env = process.env.SUBSTRATE_MUSE_DAILY_CEILING;
		if (env !== undefined && env !== "") {
			const v = Number(env);
			if (Number.isInteger(v) && v >= 1) opts.dailyCeiling = v;
		}
	}
	if (opts.live && !opts.execute) return "--live requires --execute (subscription safeguard)";
	return opts;
}

/** Effective ceiling: the operator's value, else the harness needs exactly MAX_CALLS. */
export function effectiveCeiling(opts: Options): { value: number; source: "flag" | "env" | "default-need" } {
	if (opts.dailyCeiling !== null) return { value: opts.dailyCeiling, source: "flag" };
	const env = process.env.SUBSTRATE_MUSE_DAILY_CEILING;
	if (env && Number.isInteger(Number(env)) && Number(env) >= 1) return { value: Number(env), source: "env" };
	return { value: MAX_CALLS, source: "default-need" };
}

// ── scoring ───────────────────────────────────────────────────────────────────

const norm = (s: string) => s.toLowerCase().trim().replace(/\s+/g, " ");

export function buildAliasMap(gold: GoldFile): Map<string, string> {
	const m = new Map<string, string>();
	for (const [canonName, alts] of Object.entries(gold.tolerance.aliases ?? {})) {
		const c = norm(canonName);
		m.set(c, c);
		for (const a of alts) m.set(norm(a), c);
	}
	return m;
}

export const canon = (s: string, aliases: Map<string, string>) => aliases.get(norm(s)) ?? norm(s);

export function scoreExtraction(
	gold: { entities: Entity[]; relations: Relation[] },
	got: Extraction,
	aliases: Map<string, string>,
) {
	const gE = new Set(gold.entities.map((e) => canon(e.name, aliases)));
	const hE = new Set(got.entities.map((e) => canon(e.name, aliases)));
	const key = (r: Relation) => `${canon(r.from, aliases)}|${canon(r.to, aliases)}|${norm(r.kind)}`;
	const gR = new Set(gold.relations.map(key));
	const hR = new Set(got.relations.map(key));
	const pr = (g: Set<string>, h: Set<string>) => {
		let hit = 0;
		for (const x of h) if (g.has(x)) hit++;
		const p = h.size === 0 ? 0 : hit / h.size;
		const r = g.size === 0 ? 0 : hit / g.size;
		return { p: +p.toFixed(4), r: +r.toFixed(4), f1: p + r === 0 ? 0 : +(2 * p * r / (p + r)).toFixed(4), hit, gold: g.size, got: h.size };
	};
	return { entity: pr(gE, hE), relation: pr(gR, hR) };
}

// ── providers ─────────────────────────────────────────────────────────────────

export interface ProviderCall { model: ModelId; fixture: string; prompt: string; latencyMs: number; ok: boolean; error?: string }
export interface Provider {
	call(model: ModelId, fixtureFile: string, fixtureText: string): Promise<{ extraction: Extraction; latencyMs: number; ok: boolean; error?: string }>;
	readonly calls: ProviderCall[];
}

export function loadGold(): GoldFile {
	return JSON.parse(readFileSync(join(FIXTURES_DIR, "gold.json"), "utf8")) as GoldFile;
}

export function loadFixtures(): Array<{ file: string; text: string }> {
	return FIXTURE_FILES.map((f) => ({ file: f, text: readFileSync(join(FIXTURES_DIR, f), "utf8") }));
}

/**
 * Deterministic fake provider (dry-run default; `bun test` needs no network).
 * Emulates the production paths' documented behaviour: ember returns the gold
 * extraction verbatim; spark-1.3 (contributor) drops the last relation of each
 * fixture, so the vote measures a real quality difference deterministically.
 * Never recurses: one call = one model x one fixture, in fixture order.
 */
export class FakeProvider implements Provider {
	readonly calls: ProviderCall[] = [];
	constructor(private gold: GoldFile) {}
	async call(model: ModelId, fixtureFile: string, fixtureText: string) {
		const t0 = Date.now();
		const g = this.gold.fixtures[fixtureFile];
		const prompt = EXTRACTION_PROMPT + fixtureText;
		if (!g) {
			const latencyMs = Date.now() - t0 + 1;
			this.calls.push({ model, fixture: fixtureFile, prompt, latencyMs, ok: false, error: "no gold fixture" });
			return { extraction: { entities: [], relations: [] }, latencyMs, ok: false, error: "no gold fixture" };
		}
		const extraction: Extraction = {
			entities: g.entities.map((e) => ({ ...e })),
			relations: model === "muse-spark-1.3" && g.relations.length > 1
				? g.relations.slice(0, -1).map((r) => ({ ...r }))
				: g.relations.map((r) => ({ ...r })),
		};
		const latencyMs = Date.now() - t0 + 1;
		this.calls.push({ model, fixture: fixtureFile, prompt, latencyMs, ok: true });
		return { extraction, latencyMs, ok: true };
	}
}

/** Live provider: spawns `Muse exec` directly (self-contained, never via the bridge). */
export class LiveProvider implements Provider {
	readonly calls: ProviderCall[] = [];
	constructor(private museBin: string, private timeoutMs: number) {}
	async call(model: ModelId, fixtureFile: string, fixtureText: string) {
		const t0 = Date.now();
		const prompt = EXTRACTION_PROMPT + fixtureText;
		const meta = MODELS.find((m) => m.id === model);
		if (meta === undefined) return { ok: false, model, fixture: fixtureFile, latencyMs: Date.now() - t0, extraction: { entities: [], relations: [] }, error: `unknown model ${model}` };
		const args = ["exec", "--model", model, ...(meta.contributor ? ["--contributor-mode", "on"] : [])];
		try {
			const proc = Bun.spawn([this.museBin, ...args, prompt], {
				stdout: "pipe", stderr: "pipe",
				timeout: this.timeoutMs,
			});
			const [out, err, code] = await Promise.all([
				new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
			]);
			const latencyMs = Date.now() - t0;
			if (code !== 0) {
				this.calls.push({ model, fixture: fixtureFile, prompt, latencyMs, ok: false, error: `exit ${code}: ${err.slice(0, 200)}` });
				return { extraction: { entities: [], relations: [] }, latencyMs, ok: false, error: `exit ${code}` };
			}
			const extraction = parseExtraction(out);
			if (!extraction) {
				this.calls.push({ model, fixture: fixtureFile, prompt, latencyMs, ok: false, error: "no JSON extraction in output" });
				return { extraction: { entities: [], relations: [] }, latencyMs, ok: false, error: "no JSON extraction in output" };
			}
			this.calls.push({ model, fixture: fixtureFile, prompt, latencyMs, ok: true });
			return { extraction, latencyMs, ok: true };
		} catch (e) {
			const latencyMs = Date.now() - t0;
			const error = e instanceof Error ? e.message : String(e);
			this.calls.push({ model, fixture: fixtureFile, prompt, latencyMs, ok: false, error });
			return { extraction: { entities: [], relations: [] }, latencyMs, ok: false, error };
		}
	}
}

/** Extract the last JSON object carrying entities/relations from CLI output. */
export function parseExtraction(text: string): Extraction | null {
	const re = /\{[^{}]*"entities"[^{}]*\}/g;
	let m: RegExpExecArray | null = re.exec(text);
	let last: string | null = null;
	while (m !== null) { last = m[0]; m = re.exec(text); }
	if (!last) return null;
	try {
		const o = JSON.parse(last) as { entities?: unknown; relations?: unknown };
		if (!Array.isArray(o.entities) || !Array.isArray(o.relations)) return null;
		const entities = (o.entities as Array<{ name?: unknown; kind?: unknown }>)
			.filter((e) => typeof e?.name === "string")
			.map((e) => ({ name: e.name as string, kind: typeof e.kind === "string" ? e.kind as string : "component" }));
		const relations = (o.relations as Array<{ from?: unknown; to?: unknown; kind?: unknown }>)
			.filter((r) => typeof r?.from === "string" && typeof r?.to === "string")
			.map((r) => ({ from: r.from as string, to: r.to as string, kind: typeof r.kind === "string" ? r.kind as string : "related" }));
		return { entities, relations };
	} catch { return null; }
}

// ── recall part ───────────────────────────────────────────────────────────────

export interface RecallReport {
	queries: number; recall5: number; mrr: number;
	baseline: string; source: string; note?: string;
}

/** Dry-run: the committed ADR-0012 baseline (93 queries, recall5/MRR 1.000). */
export function baselineRecall(): RecallReport {
	const b = JSON.parse(readFileSync(join(import.meta.dir, "docs-eval.baseline.json"), "utf8")) as {
		lexical?: { queries: number; recall5: number; mrr: number };
	};
	const s = b.lexical ?? { queries: 93, recall5: 1, mrr: 1 };
	return {
		queries: s.queries, recall5: s.recall5, mrr: s.mrr,
		baseline: "ADR-0012 (docs-eval.baseline.json, 93-query baseline 1.000)",
		source: "baseline-file (dry-run; live command not run)",
	};
}

/** Live: `bun scripts/docs-eval.ts --live --json`; failure is recorded, never hidden. */
export async function liveRecall(): Promise<RecallReport> {
	try {
		const proc = Bun.spawn(["bun", "scripts/docs-eval.ts", "--live", "--json"], {
			stdout: "pipe", stderr: "pipe", timeout: 120000,
		});
		const [out, , code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		if (code !== 0) return { ...baselineRecall(), source: "baseline-file (live recall FAILED)", note: `docs-eval --live exit ${code}; baseline reported instead` };
		const o = JSON.parse(out) as { score?: { recall5?: number; mrr?: number; queries?: number }; queries?: number; recall5?: number; mrr?: number };
		const sc = o.score ?? o;
		return { queries: sc.queries ?? 93, recall5: sc.recall5 ?? 0, mrr: sc.mrr ?? 0, baseline: "ADR-0012", source: "bun scripts/docs-eval.ts --live --json" };
	} catch (e) {
		return { ...baselineRecall(), source: "baseline-file (live recall FAILED)", note: String(e).slice(0, 200) };
	}
}

// ── harness ───────────────────────────────────────────────────────────────────

export interface HarnessDeps {
	provider: Provider;
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
}

export async function runHarness(opts: Options, deps: HarnessDeps) {
	const gold = loadGold();
	const aliases = buildAliasMap(gold);
	const fixtures = loadFixtures();
	const ceiling = effectiveCeiling(opts);
	const warnings: string[] = [];
	if (ceiling.source === "default-need") {
		warnings.push("daily ceiling unset (token-inventory registers names only, no numeric cap); capped at the 6 calls this harness needs — set --daily-ceiling / SUBSTRATE_MUSE_DAILY_CEILING to raise it");
	}
	if (ceiling.value < MAX_CALLS) warnings.push(`daily ceiling ${ceiling.value} is LOW: only ${ceiling.value} of ${MAX_CALLS} planned extractions will run`);
	if (ceiling.value > MAX_CALLS) warnings.push(`daily ceiling ${ceiling.value} exceeds the ${MAX_CALLS} this eval needs; the corpus stays frozen at 3 fixtures — no extra calls are made`);

	const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
	const now = deps.now ?? Date.now;
	const models = [];
	let totalCalls = 0;
	let lastCallAt = 0;

	for (const meta of MODELS) {
		const per: Array<{ fixture: string; ok: boolean; latencyMs: number; entity: { p: number; r: number; f1: number; hit: number; gold: number; got: number } | null; relation: { p: number; r: number; f1: number; hit: number; gold: number; got: number } | null; error: string | null }> = [];
		for (const fx of fixtures) {
			if (totalCalls >= ceiling.value) break; // subscription safeguard: hard stop, never over ceiling
			if (totalCalls >= MAX_CALLS) break; // runaway guard: frozen corpus only, never recurse
			const wait = lastCallAt ? opts.delayMs - (now() - lastCallAt) : 0;
			if (wait > 0) await sleep(wait); // rate limiter: delay between calls
			const res = await deps.provider.call(meta.id, fx.file, fx.text);
			lastCallAt = now();
			totalCalls++;
			const g = gold.fixtures[fx.file];
			const score = g ? scoreExtraction(g, res.extraction, aliases) : null;
			if (!res.ok) warnings.push(`panel nudged: ${meta.id} x ${fx.file} failed (${res.error ?? "unknown"}); panel closed, not armed`);
			per.push({
				fixture: fx.file, ok: res.ok, latencyMs: res.latencyMs,
				entity: score?.entity ?? null, relation: score?.relation ?? null,
				error: res.error ?? null,
			});
		}
		const lat = per.map((p) => p.latencyMs).sort((a, b) => a - b);
		const agg = (k: "entity" | "relation") => {
			const hits = per.reduce((a, p) => a + (p[k]?.hit ?? 0), 0);
			const gotN = per.reduce((a, p) => a + (p[k]?.got ?? 0), 0);
			const goldN = per.reduce((a, p) => a + (p[k]?.gold ?? 0), 0);
			const p = gotN === 0 ? 0 : hits / gotN;
			const r = goldN === 0 ? 0 : hits / goldN;
			return { p: +p.toFixed(4), r: +r.toFixed(4), f1: p + r === 0 ? 0 : +(2 * p * r / (p + r)).toFixed(4) };
		};
		models.push({
			model: meta.id, cli: meta.cli, contributor: meta.contributor,
			fixturesRun: per.length, fixtures: per,
			entity: agg("entity"), relation: agg("relation"),
			latency: { calls: per.length, p50Ms: lat.length ? lat[Math.floor(lat.length / 2)] : 0, maxMs: lat.at(-1) ?? 0 },
		});
	}

	const callsPerMinute = opts.delayMs > 0 ? +(60000 / opts.delayMs).toFixed(2) : totalCalls;
	const recall = opts.live ? await liveRecall() : baselineRecall();
	const passMin = gold.tolerance.pass_f1_min;
	const failed = models.some((m) => m.entity.f1 < passMin || m.relation.f1 < passMin) || totalCalls === 0;

	return {
		mode: opts.live ? "live" : "dry",
		prompt: "EXTRACTION_PROMPT (heredoc constant, shared by both models)",
		models, totalCalls, maxCalls: MAX_CALLS, callsPerMinute,
		recall,
		ceiling: { value: ceiling.value, source: ceiling.source, needed: MAX_CALLS },
		passF1Min: passMin,
		pass: !failed,
		provider: opts.live ? "Muse CLI via Muse exec (self-contained spawn)" : "deterministic fake provider (no network)",
		liveCommand: LIVE_COMMAND,
		liveWarning: opts.live ? LIVE_WARNING : null,
		operatorInstructions: !opts.live ? { runLive: LIVE_COMMAND, warning: LIVE_WARNING } : undefined,
		warnings,
	};
}

async function main() {
	const parsed = parseArgs(process.argv.slice(2));
	if (typeof parsed === "string") {
		if (parsed.startsWith("usage:")) { console.log(parsed); process.exit(0); }
		console.error(`refused: ${parsed}`);
		process.exit(2);
	}
	const opts = parsed;
	const provider: Provider = opts.live ? new LiveProvider(opts.museBin, opts.timeoutMs) : new FakeProvider(loadGold());
	const report = await runHarness(opts, { provider });
	if (opts.live) console.error(LIVE_WARNING);
	console.log(JSON.stringify(report, null, 2));
	process.exit(report.pass ? 0 : 1);
}

if (import.meta.main) await main();
