#!/usr/bin/env bun
/**
 * The host side of the operations features (CF-OPERATIONS): what the deploy script, the doctor and the backup jobs run
 * on the substrate host. Every call is bounded and fail-open for the job that makes it.
 *
 *   bun packages/cli/src/operations-host.ts <command> [args]
 *
 *   deploy-report SPOOL JSON    queue one deploy report and send everything queued (always exit 0)
 *   gate-ok COMMIT              exit 0 when a stored receipt satisfies the gate, 1 to run the gate
 *   freeze-check TAG MODE       exit 1 only when MODE is enforce and a freeze refuses the tag
 *   rollback-check FROM TO DIR  compare two release trees against the installed units in DIR, and report
 *   unit-digests HOST TREE DIR COMMIT   report every substrate unit file's digests
 *   report ACTION JSON          post one host report (operations.unit.run, operations.backup.listing, ...)
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, readlinkSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { callTool, type Env, type Link, postEvent } from "../../projector/src/dataplane/client.ts";

/** The data plane as a host job sees it; null answers mean the server did not answer. */
export interface Plane {
	act(feature: string, action: string, key: string | null, input: Record<string, unknown>): Promise<Record<string, unknown> | null>;
	query(feature: string, query: string, input: Record<string, unknown>): Promise<unknown>;
	report(action: string, payload: Record<string, unknown>): Promise<boolean>;
}

/** The host jobs are delivered `SUBSTRATE_TOKEN_SUBSTRATE`; its first entry is the bearer when `SUBSTRATE_TOKEN` is unset. */
const hostEnv = (env: Env): Env => ({ ...env, SUBSTRATE_TOKEN: env.SUBSTRATE_TOKEN?.trim() || env.SUBSTRATE_TOKEN_SUBSTRATE?.split(/[\s,]+/).find((entry) => entry !== "") });

export function linkPlane(env: Env = process.env, fetchImpl: Link["fetchImpl"] = fetch): Plane {
	const link: Link = { surface: "substrate", env: hostEnv(env), fetchImpl };
	return {
		act: (feature, action, key, input) => callTool(link, "dataplane_act", { feature, action, ...(key === null ? {} : { key }), input }),
		async query(feature, query, input) {
			const outcome = await callTool(link, "dataplane_query", { feature, query, input });
			return outcome?.["ok"] === true ? outcome["result"] : null;
		},
		report: async (action, payload) => (await postEvent(link, { kind: "note", summary: action, payload: { ...payload, action } })).ok,
	};
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A feature's records in one state, newest first; empty when the server did not answer. */
export async function listRecords(feature: string, state: string, env: Env = process.env, fetchImpl: Link["fetchImpl"] = fetch): Promise<{ key: string; data: Record<string, unknown> }[]> {
	const outcome = await callTool({ surface: "substrate", env: hostEnv(env), fetchImpl }, "dataplane_get", { feature, state, limit: 50 });
	const records = outcome?.["ok"] === true ? outcome["records"] : null;
	if (!Array.isArray(records)) return [];
	return records.flatMap((record: unknown) => (isRecord(record) && typeof record["key"] === "string" && isRecord(record["data"]) ? [{ key: record["key"], data: record["data"] }] : []));
}
const sha256 = (bytes: Uint8Array): string => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

// --- 01 deploy reports ---

export interface DeployReport {
	readonly host: string;
	readonly commit: string;
	readonly attemptId: string;
	readonly tag: string;
	readonly previousCommit: string | null;
	readonly startedAt: string;
	/** How the attempt ended; absent while it is only starting. */
	readonly outcome?: "publish" | "refuse" | "revert";
	readonly failedStage?: string;
	readonly preflightExit?: number;
	readonly gateExit?: number;
}

/** True when the server stored the report (a replay counts); false keeps it queued. A refusal is final and is dropped. */
async function sendDeploy(plane: Plane, report: DeployReport): Promise<boolean> {
	const { outcome, failedStage, preflightExit, gateExit, ...attempt } = report;
	const opened = await plane.act("CF-OPERATIONS-01", "create", null, attempt);
	if (opened === null || opened["code"] === "dataplane.unavailable") return false;
	if (opened["ok"] !== true || outcome === undefined) return true;
	const closed = await plane.act("CF-OPERATIONS-01", outcome, `${report.host}|${report.commit}|${report.attemptId}`, {
		...(failedStage === undefined ? {} : { failedStage }),
		...(preflightExit === undefined ? {} : { preflightExit }),
		...(gateExit === undefined ? {} : { gateExit }),
	});
	return closed !== null && closed["code"] !== "dataplane.unavailable";
}

/** The report a JSON text holds, or null when it names no attempt; the server validates the rest. */
function deployReport(text: string): DeployReport | null {
	const value: unknown = JSON.parse(text);
	const isReport = (candidate: unknown): candidate is DeployReport => isRecord(candidate) && ["host", "commit", "attemptId", "tag", "startedAt"].every((field) => typeof candidate[field] === "string");
	return isReport(value) ? value : null;
}

/** Sends the queued reports in order and keeps those the server did not take. Returns how many are still queued. */
export async function flushDeployReports(spool: string, plane: Plane): Promise<number> {
	if (!existsSync(spool)) return 0;
	const lines = readFileSync(spool, "utf8").split("\n").filter((line) => line !== "");
	let sent = 0;
	for (const line of lines) {
		const report = deployReport(line);
		// A line that names no attempt can never be accepted: it is dropped like a refusal.
		if (report !== null && !(await sendDeploy(plane, report))) break;
		sent += 1;
	}
	if (sent > 0) {
		writeFileSync(`${spool}.next`, lines.slice(sent).map((line) => `${line}\n`).join(""), { mode: 0o600 });
		renameSync(`${spool}.next`, spool);
	}
	return lines.length - sent;
}

/** Appends first, so a server that is restarting loses nothing; never throws into the deploy. */
export async function reportDeploy(spool: string, plane: Plane, report: DeployReport): Promise<number> {
	appendFileSync(spool, `${JSON.stringify(report)}\n`, { mode: 0o600 });
	return flushDeployReports(spool, plane);
}

// --- 02 gate and 05 freeze, read before the swap ---

/** Whether a stored receipt already proves this commit; anything unknown means the gate runs. */
export async function gateSatisfied(plane: Plane, commit: string): Promise<boolean> {
	const verdict = await plane.query("CF-OPERATIONS-02", "verdict", { commit });
	return isRecord(verdict) && verdict["satisfied"] === true;
}

export interface FreezeVerdict {
	/** False only under `enforce` with a freeze that refuses the tag: an unreachable server never blocks a deploy. */
	readonly allow: boolean;
	readonly status: "clear" | "frozen" | "unknown";
	readonly objectives: readonly string[];
}

export async function freezeCheck(plane: Plane, tag: string, mode: "report" | "enforce"): Promise<FreezeVerdict> {
	const answer = await plane.query("CF-OPERATIONS-05", "check", { tag });
	if (!isRecord(answer) || typeof answer["frozen"] !== "boolean") return { allow: true, status: "unknown", objectives: [] };
	const objectives = Array.isArray(answer["objectives"]) ? answer["objectives"].filter((value): value is string => typeof value === "string") : [];
	return answer["frozen"] ? { allow: mode !== "enforce", status: "frozen", objectives } : { allow: true, status: "clear", objectives };
}

// --- 03 rollback comparison, run locally so it works with substrate down ---

interface Step {
	readonly version: number;
	readonly name: string;
	readonly phase?: "expand" | "contract";
}

async function stepsOf(tree: string): Promise<readonly Step[]> {
	const module = (await import(join(tree, "packages/mcp-server/src/index-migrations.ts"))) as { MIGRATION_STEPS: readonly Step[] };
	return module.MIGRATION_STEPS;
}

/** Installed substrate units whose `ExecStart` entry file the target tree does not ship. */
export function unitsMissingFrom(tree: string, installedDir: string): string[] {
	const missing: string[] = [];
	for (const unit of readdirSync(installedDir)) {
		if (!unit.startsWith("substrate-") || !unit.endsWith(".service")) continue;
		const starts = readFileSync(join(installedDir, unit), "utf8").split("\n").filter((line) => line.startsWith("ExecStart="));
		const entry = starts.at(-1)?.slice("ExecStart=".length).split(/\s+/).slice(1).find((token) => !token.startsWith("-"));
		if (entry !== undefined && /\.(ts|js|mjs|py|sh)$/.test(entry) && !entry.startsWith("/") && !existsSync(join(tree, entry))) missing.push(unit);
	}
	return missing;
}

export async function compareReleases(fromTree: string, toTree: string, installedDir: string) {
	const [from, to] = await Promise.all([stepsOf(fromTree), stepsOf(toTree)]);
	const known = new Set(to.map((step) => step.version));
	const facts = {
		stepsOnlyInFrom: from.filter((step) => !known.has(step.version)).map((step) => ({ step: step.version, name: step.name, kind: step.phase ?? ("expand" as const) })),
		installedUnitsNotInTarget: unitsMissingFrom(toTree, installedDir),
	};
	// The server's `rollbackBlockers`, restated: the CLI may not import it, and this must work while the server is down.
	const blockers = [
		...facts.stepsOnlyInFrom.filter((step) => step.kind === "contract").map((step) => `contract step ${step.step} ${step.name}`),
		...facts.installedUnitsNotInTarget.map((unit) => `unit ${unit} has no entry file in the target`),
	];
	return { ...facts, blockers };
}

// --- 10 unit digests ---

const UNIT_FILE = /^substrate-[A-Za-z0-9@_.-]*\.(service|timer|slice)$/;

const digestOf = (path: string): string | null => (existsSync(path) ? sha256(readFileSync(path)) : null);

/** One report per unit the release ships, its shipped and installed drop-ins included: digests only, never contents. An unreadable directory is reported as such. */
export function unitDigests(host: string, tree: string, installedDir: string, commit: string) {
	const shipped = join(tree, "infra/vps");
	return readdirSync(shipped)
		.filter((unit) => UNIT_FILE.test(unit))
		.map((unit) => {
			try {
				readdirSync(installedDir);
				const paths = new Set([unit]);
				for (const root of [shipped, installedDir]) {
					const dropIns = join(root, `${unit}.d`);
					if (existsSync(dropIns)) for (const file of readdirSync(dropIns)) if (file.endsWith(".conf")) paths.add(`${unit}.d/${file}`);
				}
				const files = [...paths].map((path) => ({ path, releaseSha256: digestOf(join(shipped, path)), installedSha256: digestOf(join(installedDir, path)) }));
				return { host, unit, commit, readable: true, files };
			} catch {
				return { host, unit, commit, readable: false, files: [] };
			}
		});
}

// --- 13 restore proof ---

export interface RestorePorts {
	/** The sealed blob's bytes from the backup host. */
	fetch(blob: string): Promise<Uint8Array>;
	/** Unseals, verifies the archive and restores into a loopback scratch database. */
	restore(bytes: Uint8Array): Promise<{ targetHost: "127.0.0.1" | "::1" | "localhost"; targetDatabase: string; tables: { table: string; restoredRows: number }[] }>;
}

/** One drill of one verified generation. The digest is compared before anything is unsealed. */
export async function runRestoreProof(plane: Plane, ports: RestorePorts, input: { remoteHost: string; blob: string; month: string; sha256: string }): Promise<"proven" | "failed" | "not-reported"> {
	const started = performance.now();
	const key = `${input.blob}|${input.month}`;
	const requested = await plane.act("CF-OPERATIONS-13", "create", null, { remoteHost: input.remoteHost, blob: input.blob, month: input.month });
	if (requested?.["ok"] !== true) return "not-reported";
	const fail = async (failure: string, fetchedSha256?: string): Promise<"failed" | "not-reported"> => {
		const stored = await plane.act("CF-OPERATIONS-13", "fail", key, { failure: failure.slice(0, 400), ...(fetchedSha256 === undefined ? {} : { fetchedSha256 }) });
		return stored?.["ok"] === true ? "failed" : "not-reported";
	};
	try {
		const bytes = await ports.fetch(input.blob);
		const fetchedSha256 = sha256(bytes);
		if (fetchedSha256 !== input.sha256) return await fail("the fetched blob's digest differs from the generation record", fetchedSha256);
		if ((await plane.act("CF-OPERATIONS-13", "fetched", key, { fetchedSha256 }))?.["ok"] !== true) return "not-reported";
		const restored = await ports.restore(bytes);
		const outcome = await plane.act("CF-OPERATIONS-13", "restore", key, { ...restored, durationMs: Math.round(performance.now() - started) });
		if (outcome?.["ok"] !== true) return "not-reported";
		const verdict = await plane.act("CF-OPERATIONS-13", "create", null, { remoteHost: input.remoteHost, blob: input.blob, month: input.month });
		const record = verdict?.["record"];
		return isRecord(record) && record["state"] === "proven" ? "proven" : "failed";
	} catch (cause) {
		return fail(cause instanceof Error ? cause.message : String(cause));
	}
}

// --- 16 disk reclaim ---

export interface ReclaimPorts {
	/** Release directory names that are some process's working directory, read at execution time; null when unreadable. */
	releasesInUse(): ReadonlySet<string> | null;
	remove(step: { category: string; target: string }): Promise<void>;
}

export function procReleasesInUse(procRoot = "/proc"): ReadonlySet<string> | null {
	const used = new Set<string>();
	try {
		for (const pid of readdirSync(procRoot)) {
			if (!/^\d+$/.test(pid)) continue;
			try {
				const commit = /\/releases\/([0-9a-f]{40}(?:[0-9a-f]{24})?)(?:\/|$)/.exec(readlinkSync(join(procRoot, pid, "cwd")))?.[1];
				if (commit !== undefined) used.add(commit);
			} catch (cause) {
				// A process that exited is nothing; one that may not be read could be in any release.
				if ((cause as NodeJS.ErrnoException).code === "EACCES") return null;
			}
		}
	} catch {
		return null;
	}
	return used;
}

/** Runs only the approved steps, refusing audit segments, volumes and release trees in use, and reports each. */
export async function executeReclaim(plane: Plane, key: string, steps: readonly { category: string; target: string }[], ports: ReclaimPorts) {
	const results: { target: string; outcome: "removed" | "skipped"; reason?: string }[] = [];
	for (const step of steps) {
		const skip = (reason: string) => results.push({ target: step.target, outcome: "skipped", reason });
		if (/mcp-audit|volume/i.test(step.target)) {
			skip("audit segments and volumes are never reclaimed");
			continue;
		}
		if (step.category === "release") {
			const used = ports.releasesInUse();
			const name = step.target.split("/").at(-1) ?? step.target;
			if (used === null || used.has(name)) {
				skip("the release tree is in use, or that cannot be ruled out");
				continue;
			}
		}
		try {
			await ports.remove(step);
			results.push({ target: step.target, outcome: "removed" });
		} catch (cause) {
			skip((cause instanceof Error ? cause.message : String(cause)).slice(0, 400));
		}
	}
	const stored = await plane.act("CF-OPERATIONS-16", "execute", key, { results });
	return { results, reported: stored?.["ok"] === true };
}

export async function main(argv: readonly string[], env: Env = process.env, plane: Plane = linkPlane(env)): Promise<number> {
	const [command, first = "", second = "", third = "", fourth = ""] = argv;
	switch (command) {
		case "deploy-report":
			try {
				const report = deployReport(second);
				if (report === null) throw new Error("it names no attempt");
				await reportDeploy(first, plane, report);
			} catch (cause) {
				process.stderr.write(`operations: the deploy report was not queued: ${cause instanceof Error ? cause.message : String(cause)}\n`);
			}
			return 0;
		case "gate-ok":
			return (await gateSatisfied(plane, first)) ? 0 : 1;
		case "freeze-check": {
			const verdict = await freezeCheck(plane, first, second === "enforce" ? "enforce" : "report");
			process.stderr.write(`operations: deploy freeze ${verdict.status}${verdict.objectives.length === 0 ? "" : `: ${verdict.objectives.join(", ")}`}\n`);
			return verdict.allow ? 0 : 1;
		}
		case "rollback-check": {
			const facts = await compareReleases(first, second, third);
			process.stdout.write(`${facts.blockers.length === 0 ? "rollback is safe" : `rollback is unsafe: ${facts.blockers.join("; ")}`}\n`);
			const commit = (tree: string) => readFileSync(join(tree, ".release-ready"), "utf8").trim();
			const { blockers: _blockers, ...input } = facts;
			await plane.act("CF-OPERATIONS-03", "create", null, { host: hostname(), fromCommit: commit(first), toCommit: commit(second), ...input });
			return 0;
		}
		case "unit-digests":
			for (const report of unitDigests(first, second, third, fourth)) await plane.report("operations.unit.digests", report);
			return 0;
		case "report": {
			const payload: unknown = JSON.parse(second);
			if (!isRecord(payload)) throw new Error("the report is not a JSON object");
			return (await plane.report(first, payload)) ? 0 : 1;
		}
		default:
			process.stderr.write("usage: operations-host.ts deploy-report|gate-ok|freeze-check|rollback-check|unit-digests|report\n");
			return 2;
	}
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
