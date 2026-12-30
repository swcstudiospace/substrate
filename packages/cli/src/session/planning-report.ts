/**
 * The client half of CF-PLANNING-03: scans a checkout's `.planning/` and reports paths, hashes and phase ids to the
 * data plane. Document text never leaves the host.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Runner } from "../../../worktree-snapshot/src/index.ts";
import { repoSlugOfWorktree } from "../steer/repo.ts";

export interface PlanningScanReport {
	readonly kind: "report";
	readonly checkoutKey: string;
	readonly repo: string;
	readonly scanSeq: number;
	readonly touched: readonly { phase: string; plan: string | null }[];
	readonly documents: readonly { path: string; sha256: string }[];
	readonly truncated: boolean;
}

const MAX_DOCUMENTS = 512;
const MAX_TOUCHED = 256;
const SAFE_PATH = /^\.planning\/[A-Za-z0-9_./-]+$/;

/** The phase and plan a planning path names: `.planning/phases/52-core/52-01-PLAN.md` is phase 52, plan 01. */
function pairOf(path: string): { phase: string; plan: string | null } | null {
	const phase = /^\.planning\/phases\/0*(\d+(?:\.\d+)?)[-/]/.exec(path)?.[1];
	if (phase === undefined) return null;
	return { phase, plan: /\/\d+(?:\.\d+)?-(\d+)-[A-Z]+\.md$/.exec(path)?.[1] ?? null };
}

/** `previous` is the last report's documents: a pair is touched when one of its documents is new or changed. */
export async function scanPlanning(
	root: string,
	input: { checkoutKey: string; repo: string; scanSeq: number; previous?: readonly { path: string; sha256: string }[] },
): Promise<PlanningScanReport> {
	const entries = await readdir(join(root, ".planning"), { recursive: true, withFileTypes: true });
	const paths = entries
		.filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
		.map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll("\\", "/"))
		.filter((path) => path.length <= 300 && SAFE_PATH.test(path))
		.sort();
	const before = new Map((input.previous ?? []).map((document) => [document.path, document.sha256]));
	const documents: { path: string; sha256: string }[] = [];
	const touched = new Map<string, { phase: string; plan: string | null }>();
	for (const path of paths.slice(0, MAX_DOCUMENTS)) {
		const sha256 = createHash("sha256").update(await readFile(join(root, path))).digest("hex");
		documents.push({ path, sha256 });
		const pair = before.get(path) === sha256 ? null : pairOf(path);
		if (pair !== null && touched.size < MAX_TOUCHED) touched.set(`${pair.phase}|${pair.plan}`, pair);
	}
	return { kind: "report", checkoutKey: input.checkoutKey, repo: input.repo, scanSeq: input.scanSeq, touched: [...touched.values()], documents, truncated: paths.length > MAX_DOCUMENTS };
}

/** One data plane tool call: the tool's outcome, or null when the server did not answer. */
export type PlanningCall = (tool: "dataplane_act", args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

const FEATURE = "CF-PLANNING-03";
const said = (reply: Record<string, unknown> | null, fallback: string): string => (reply === null ? "the server did not answer" : typeof reply["error"] === "string" ? reply["error"] : fallback);

/** Registers the checkout (a replay once registered) and reports it. */
export async function sendPlanningReport(call: PlanningCall, checkout: { branch: string; hostId: string }, report: PlanningScanReport): Promise<{ sent: boolean; error?: string }> {
	const registered = await call("dataplane_act", { feature: FEATURE, action: "create", input: { kind: "register", checkoutKey: report.checkoutKey, repo: report.repo, branch: checkout.branch, hostId: checkout.hostId } });
	if (registered?.["ok"] !== true) return { sent: false, error: said(registered, "the checkout was not registered") };
	const sent = await call("dataplane_act", { feature: FEATURE, action: "create", input: report });
	return sent?.["ok"] === true ? { sent: true } : { sent: false, error: said(sent, "the report was not accepted") };
}

interface Kept {
	readonly documents: PlanningScanReport["documents"];
	/** Pairs not yet accepted by the server: sent again with the next report. */
	readonly unsent: PlanningScanReport["touched"];
}

async function readKept(file: string): Promise<Kept | null> {
	try {
		const value: unknown = JSON.parse(await readFile(file, "utf8"));
		if (typeof value !== "object" || value === null || !("documents" in value) || !("unsent" in value)) return null;
		return Array.isArray(value.documents) && Array.isArray(value.unsent) ? { documents: value.documents, unsent: value.unsent } : null;
	} catch {
		return null;
	}
}

const safeId = (value: string): string => value.replace(/[^A-Za-z0-9._:/@-]/g, "-").slice(0, 128) || "unknown";

/**
 * Reports the worktree's `.planning/` when the hook runs. The latest scan is kept in `stateFile`, so what the server did
 * not accept is sent again. Never throws; a worktree without `.planning/` or an origin reports nothing.
 */
export async function reportWorktreePlanning(params: { worktree: string; run: Runner; now: () => Date; call: PlanningCall; stateFile: string; host?: string }): Promise<{ sent: boolean; error?: string }> {
	try {
		const repo = await repoSlugOfWorktree(params.worktree, params.run);
		if (repo === undefined) return { sent: false, error: "the worktree has no origin remote" };
		const head = await params.run(["git", "-C", params.worktree, "rev-parse", "--abbrev-ref", "HEAD"]);
		const branch = safeId(head.code === 0 ? head.stdout.toString("utf8").trim() : "");
		const hostId = safeId(params.host ?? hostname());
		const checkoutKey = safeId(`${hostId}:${createHash("sha256").update(params.worktree).digest("hex").slice(0, 16)}`);
		const kept = await readKept(params.stateFile);
		const scanned = await scanPlanning(params.worktree, { checkoutKey, repo, scanSeq: params.now().getTime(), ...(kept === null ? {} : { previous: kept.documents }) });
		// The first scan of a checkout has nothing to compare with, so it claims no phase as touched.
		const touched = new Map([...(kept?.unsent ?? []), ...(kept === null ? [] : scanned.touched)].map((pair) => [`${pair.phase}|${pair.plan}`, pair]));
		const report = { ...scanned, touched: [...touched.values()].slice(-MAX_TOUCHED) };
		const result = await sendPlanningReport(params.call, { branch, hostId }, report);
		await writeFile(params.stateFile, JSON.stringify({ documents: report.documents, unsent: result.sent ? [] : report.touched } satisfies Kept));
		return result;
	} catch (cause) {
		return { sent: false, error: cause instanceof Error ? cause.message.slice(0, 200) : "the planning report failed" };
	}
}
