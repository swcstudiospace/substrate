/**
 * Diff-risk memory (Substrate 40 F33): a record of which change shapes drew gate failures, served at dispatch so the runner can route gate strictness.
 *
 * A change is reduced to a *shape*: how big it is (changed lines), how wide (files), and which risk classes it touches (migrations, CI, dependencies, configuration, tests only, docs only). Two
 * changes of the same shape are comparable; the shape is coarse on purpose, so a handful of observations speak to the next change instead of every diff being unique. Each gate run on a change
 * is one observation (the first outcome per change and gate: did this change draw a failure at its first submission), kept as a reserved `diff.risk.record` note on the chain `diff-risk`.
 *
 * `adviseStrictness` answers the dispatcher's question. It is deliberately cautious: with fewer than {@link MIN_SAMPLES} observations of the shape it says `insufficient` and recommends nothing;
 * it recommends `strict` only when the shape fails at least {@link STRICT_RATE} of the time and at least {@link STRICT_LIFT} times the baseline, and `relaxed` only when it fails at most
 * {@link RELAXED_LIFT} times the baseline, with a real baseline to compare to. Otherwise `normal`.
 *
 * Pure: the shape, the fold and the advice.
 */
import { envFlag } from "./env-flag.ts";
import { redact } from "./redact.ts";

export const DIFF_RISK_ACTION = "diff.risk.record";
export const DIFF_RISK_SESSION = "diff-risk";
export const DIFF_RISK_WINDOW = 500;
export const MAX_FILES = 500;
export const MIN_SAMPLES = 8;
export const STRICT_RATE = 0.3;
export const STRICT_LIFT = 1.5;
export const RELAXED_LIFT = 0.5;

/** `SUBSTRATE_DIFF_RISK`: off unless `1`, `true`, `yes` or `on`. */
export function diffRiskFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export interface ChangedFile {
	path: string;
	additions: number;
	deletions: number;
}

export type SizeBucket = "xs" | "s" | "m" | "l" | "xl";
export type FilesBucket = "1" | "2-5" | "6-20" | "21+";
export const RISK_CLASSES = ["ci", "config", "deps", "docs-only", "migration", "tests-only"] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];

export interface Shape {
	size: SizeBucket;
	files: FilesBucket;
	classes: RiskClass[];
	changed_lines: number;
	file_count: number;
	/** Size, files and classes: the comparison key. */
	key: string;
	/** Size and classes alone: the fallback when the full key has too few observations. */
	coarse_key: string;
}

const sizeOf = (lines: number): SizeBucket => (lines <= 10 ? "xs" : lines <= 50 ? "s" : lines <= 200 ? "m" : lines <= 800 ? "l" : "xl");
const filesOf = (count: number): FilesBucket => (count <= 1 ? "1" : count <= 5 ? "2-5" : count <= 20 ? "6-20" : "21+");

const isDocs = (path: string): boolean => /^docs\//.test(path) || /\.(md|mdx|txt|rst)$/i.test(path) || /^(README|CHANGELOG|LICENSE)/i.test(path.split("/").pop() ?? "");
const isTest = (path: string): boolean => /(^|\/)(tests?|__tests__)\//.test(path) || /\.(test|spec)\.[a-z0-9]+$/i.test(path) || /(^|\/)test_[^/]+\.py$/.test(path);
const isMigration = (path: string): boolean => /(^|\/)(migrations?|alembic)\//i.test(path) || /\.sql$/i.test(path);
const isCi = (path: string): boolean => /^\.github\//.test(path) || /(^|\/)(Dockerfile|docker-compose[^/]*\.ya?ml)$/.test(path) || /^\.gitlab-ci/.test(path);
const isDeps = (path: string): boolean => /(^|\/)(package\.json|bun\.lock|bun\.lockb|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Cargo\.(toml|lock)|go\.(mod|sum))$/.test(path);
const isConfig = (path: string): boolean => /(^|\/)(tsconfig[^/]*\.json|biome\.jsonc?|\.env[^/]*|[^/]*\.config\.[a-z]+|\.gitignore|\.gitmodules)$/.test(path);

/** Reduces a file list to its shape. Throws nothing: a list outside the bounds is the caller's to refuse ({@link parseFiles}). */
export function shapeOf(files: readonly ChangedFile[]): Shape {
	const lines = files.reduce((sum, file) => sum + file.additions + file.deletions, 0);
	const classes = new Set<RiskClass>();
	if (files.some((file) => isCi(file.path))) classes.add("ci");
	if (files.some((file) => isConfig(file.path))) classes.add("config");
	if (files.some((file) => isDeps(file.path))) classes.add("deps");
	if (files.some((file) => isMigration(file.path))) classes.add("migration");
	if (files.length > 0 && files.every((file) => isDocs(file.path))) classes.add("docs-only");
	if (files.length > 0 && files.every((file) => isTest(file.path))) classes.add("tests-only");
	const sorted = [...classes].sort();
	const size = sizeOf(lines);
	const bucket = filesOf(files.length);
	return { size, files: bucket, classes: sorted, changed_lines: lines, file_count: files.length, key: `${size}|${bucket}|${sorted.join(",")}`, coarse_key: `${size}|${sorted.join(",")}` };
}

export type FilesParse = { ok: true; files: ChangedFile[] } | { ok: false; problem: string };

/** Validates a file list: 1 to {@link MAX_FILES} entries, each a path and non-negative whole line counts. */
export function parseFiles(raw: unknown): FilesParse {
	if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_FILES) return { ok: false, problem: `files must list 1 to ${MAX_FILES} changed files` };
	const files: ChangedFile[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) return { ok: false, problem: "each file is {path, additions, deletions}" };
		const { path, additions, deletions } = entry as Record<string, unknown>;
		if (typeof path !== "string" || path === "" || path.length > 300) return { ok: false, problem: "each file needs a path of at most 300 characters" };
		const whole = (value: unknown): boolean => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000_000;
		if (!whole(additions) || !whole(deletions)) return { ok: false, problem: "additions and deletions must be non-negative whole numbers" };
		files.push({ path, additions: additions as number, deletions: deletions as number });
	}
	return { ok: true, files };
}

export interface Observation {
	ref: string;
	gate: string;
	repo: string | null;
	outcome: "pass" | "fail";
	key: string;
	coarse_key: string;
	size: string;
	at: string;
}

export interface DiffRiskRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

const GATE_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,127}$/;

export type RecordInput = { ok: true; ref: string; gate: string; outcome: "pass" | "fail"; repo: string | null; reason: string | null; files: ChangedFile[] } | { ok: false; problem: string };

export function parseRecordInput(input: { ref?: unknown; gate?: unknown; outcome?: unknown; repo?: unknown; reason?: unknown; files?: unknown }): RecordInput {
	if (typeof input.ref !== "string" || !REF_RE.test(input.ref)) return { ok: false, problem: "ref must name the change (a PR url, a branch or a sha)" };
	if (typeof input.gate !== "string" || !GATE_RE.test(input.gate)) return { ok: false, problem: "gate must be a short lowercase gate name" };
	if (input.outcome !== "pass" && input.outcome !== "fail") return { ok: false, problem: "outcome must be pass or fail" };
	if (input.repo !== undefined && (typeof input.repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.repo))) return { ok: false, problem: "repo must be owner/name" };
	const files = parseFiles(input.files);
	if (!files.ok) return files;
	const reason = typeof input.reason === "string" && input.reason.trim() !== "" ? redact(input.reason.trim()).slice(0, 200) : null;
	return { ok: true, ref: input.ref, gate: input.gate, outcome: input.outcome, repo: typeof input.repo === "string" ? input.repo : null, reason, files: files.files };
}

/** Folds the records, oldest first, into observations: the first outcome per change and gate counts, a later retry of the same gate on the same change does not. */
export function foldObservations(rows: readonly DiffRiskRow[]): Observation[] {
	const seen = new Set<string>();
	const out: Observation[] = [];
	for (const row of rows) {
		const p = row.payload;
		if (p["action"] !== DIFF_RISK_ACTION || typeof p["ref"] !== "string" || typeof p["gate"] !== "string" || (p["outcome"] !== "pass" && p["outcome"] !== "fail") || typeof p["key"] !== "string" || typeof p["coarse_key"] !== "string") continue;
		const id = `${p["ref"]}|${p["gate"]}`;
		if (seen.has(id)) continue;
		seen.add(id);
		out.push({ ref: p["ref"], gate: p["gate"], repo: typeof p["repo"] === "string" ? p["repo"] : null, outcome: p["outcome"], key: p["key"], coarse_key: p["coarse_key"], size: typeof p["size"] === "string" ? p["size"] : "", at: row.ts });
	}
	return out;
}

export interface Rate {
	samples: number;
	failures: number;
	/** Failures over samples; null with no samples. */
	rate: number | null;
}

const rateOf = (observations: readonly Observation[]): Rate => {
	const failures = observations.filter((observation) => observation.outcome === "fail").length;
	return { samples: observations.length, failures, rate: observations.length === 0 ? null : Math.round((failures / observations.length) * 10_000) / 10_000 };
};

export type Strictness = "strict" | "normal" | "relaxed" | "insufficient";

export interface Advice {
	shape: Shape;
	/** Observations of exactly this shape. */
	exact: Rate;
	/** Observations sharing size and classes (any file count). */
	coarse: Rate;
	/** Every observation: what a change fails at, whatever its shape. */
	baseline: Rate;
	/** The rate the advice rests on: the exact shape when it has enough observations, else the coarse. Null when neither does. */
	basis: "exact" | "coarse" | null;
	lift: number | null;
	strictness: Strictness;
	by_gate: Array<{ gate: string } & Rate>;
	reason: string;
}

/** What the dispatcher should do with this change, from the observations (optionally of one gate). */
export function adviseStrictness(shape: Shape, observations: readonly Observation[], gate?: string): Advice {
	const pool = gate === undefined ? observations : observations.filter((observation) => observation.gate === gate);
	const exact = rateOf(pool.filter((observation) => observation.key === shape.key));
	const coarse = rateOf(pool.filter((observation) => observation.coarse_key === shape.coarse_key));
	const baseline = rateOf(pool);
	const basis: Advice["basis"] = exact.samples >= MIN_SAMPLES ? "exact" : coarse.samples >= MIN_SAMPLES ? "coarse" : null;
	const used = basis === "exact" ? exact : basis === "coarse" ? coarse : null;
	const lift = used === null || used.rate === null || baseline.rate === null || baseline.rate === 0 ? null : Math.round((used.rate / baseline.rate) * 1000) / 1000;
	const gates = [...new Set(pool.filter((observation) => observation.key === shape.key || observation.coarse_key === shape.coarse_key).map((observation) => observation.gate))].sort();
	const by_gate = gates.map((name) => ({ gate: name, ...rateOf(pool.filter((observation) => observation.gate === name && (basis === "exact" ? observation.key === shape.key : observation.coarse_key === shape.coarse_key))) }));
	let strictness: Strictness = "normal";
	let reason: string;
	if (used === null || used.rate === null) {
		strictness = "insufficient";
		reason = `fewer than ${MIN_SAMPLES} observations of this shape (${exact.samples} exact, ${coarse.samples} by size and classes): no recommendation`;
	} else if (used.rate >= STRICT_RATE && lift !== null && lift >= STRICT_LIFT) {
		strictness = "strict";
		reason = `this shape drew a gate failure ${(used.rate * 100).toFixed(0)} % of the time over ${used.samples} observations, ${lift}x the ${((baseline.rate ?? 0) * 100).toFixed(0)} % baseline`;
	} else if (lift !== null && lift <= RELAXED_LIFT && baseline.rate !== null && baseline.rate > 0) {
		strictness = "relaxed";
		reason = `this shape fails at ${lift}x the baseline over ${used.samples} observations`;
	} else {
		reason = `this shape fails at ${(used.rate * 100).toFixed(0)} % over ${used.samples} observations, close enough to the baseline to change nothing`;
	}
	return { shape, exact, coarse, baseline, basis, lift, strictness, by_gate, reason };
}
