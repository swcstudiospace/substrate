/**
 * What a doctor run reports to the operations surface (CF-OPERATIONS-09, 10, 16): the repo timers and their last runs,
 * restart counts, free disk with the steps that would reclaim it, unit digests, and the execution of approved reclaim
 * orders. Runs only with `SUBSTRATE_DATAPLANE` on; every call is fail-open for the doctor.
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { executeReclaim, linkPlane, listRecords, type Plane, procReleasesInUse, type ReclaimPorts, unitDigests } from "../packages/cli/src/operations-host.ts";

/** The doctor's injectable command runner. */
export type Runner = (argv: readonly string[]) => { code: number; out: string } | null;

export interface OperationsHost {
	readonly host: string;
	readonly infraDir: string;
	readonly releaseRoot: string;
	readonly floorBytes: number;
	readonly freeBytes: number | null;
	readonly releaseUnits: readonly string[];
	readonly run: Runner;
}

const RELEASE_NAME = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const GRACE_MAX = 6 * 3600;

/** The period an `*.timer` file declares, or null when it cannot be told. */
export function timerPeriodSeconds(text: string): number | null {
	const value = (key: string) => new RegExp(`^${key}=(.+)$`, "m").exec(text)?.[1]?.trim();
	const every = /^(\d+)\s*(s|sec|m|min|h|d)?$/.exec(value("OnUnitActiveSec") ?? "");
	if (every !== null) {
		const unit = every[2] ?? "s";
		return Number(every[1]) * (unit.startsWith("m") ? 60 : unit === "h" ? 3600 : unit === "d" ? 86_400 : 1);
	}
	const calendar = value("OnCalendar");
	if (calendar === undefined) return null;
	const minutes = /\*:\d+\/(\d+)/.exec(calendar)?.[1];
	if (minutes !== undefined) return Number(minutes) * 60;
	const hours = /\s0?0\/(\d+):/.exec(calendar)?.[1];
	if (hours !== undefined) return Number(hours) * 3600;
	if (calendar === "hourly" || /\s\*:\d/.test(calendar)) return 3600;
	if (calendar === "monthly" || /\*-\*-0?1\b/.test(calendar)) return 31 * 86_400;
	if (calendar === "weekly" || /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/.test(calendar)) return 7 * 86_400;
	return 86_400;
}

function show(run: Runner, unit: string, properties: string): Map<string, string> | null {
	// Without --timestamp=utc the instants are in the host's zone.
	const result = run(["systemctl", "show", "--timestamp=utc", "-p", properties, "--no-pager", "--", unit]);
	if (result === null || result.code !== 0) return null;
	return new Map(result.out.split("\n").flatMap((line) => (line.includes("=") ? [[line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const] : [])));
}

/** `Thu 2026-01-01 03:00:00 UTC` as an ISO instant; null for `n/a`, empty or another zone. */
function instant(text: string | undefined): string | null {
	const match = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/.exec(text ?? "");
	return match === null ? null : `${match[1]}T${match[2]}Z`;
}

async function reportTimers(plane: Plane, io: OperationsHost): Promise<void> {
	for (const timer of readdirSync(io.infraDir)) {
		if (!timer.startsWith("substrate-") || !timer.endsWith(".timer")) continue;
		if (show(io.run, timer, "LoadState")?.get("LoadState") !== "loaded") continue;
		const periodSeconds = timerPeriodSeconds(readFileSync(join(io.infraDir, timer), "utf8"));
		if (periodSeconds === null) continue;
		await plane.act("CF-OPERATIONS-09", "create", null, { host: io.host, timer, periodSeconds, graceSeconds: Math.min(periodSeconds, GRACE_MAX) });
		const unit = timer.replace(/\.timer$/, ".service");
		const last = show(io.run, unit, "Result,ExecMainStartTimestamp,ExecMainExitTimestamp");
		const finishedAt = instant(last?.get("ExecMainExitTimestamp"));
		if (finishedAt === null) continue;
		const startedAt = instant(last?.get("ExecMainStartTimestamp"));
		await plane.report("operations.unit.run", { host: io.host, unit, timer, result: last?.get("Result") || "unknown", finishedAt, ...(startedAt === null ? {} : { startedAt }) });
	}
}

/** Release trees that are neither current nor previous nor in use, then the caches that rebuild themselves. */
function reclaimSteps(io: OperationsHost): { category: string; target: string; estimatedBytes: number }[] {
	const used = procReleasesInUse();
	const linked = (name: string) => io.run(["readlink", join(io.releaseRoot, name)])?.out.trim().split("/").at(-1);
	const kept = new Set([linked("current"), linked("previous")]);
	let names: string[] = [];
	try {
		names = readdirSync(join(io.releaseRoot, "releases"));
	} catch {
		// No release tree on this host: nothing of it to propose.
	}
	const releases = used === null ? [] : names.filter((name) => RELEASE_NAME.test(name) && !kept.has(name) && !used.has(name));
	return [
		...releases.slice(0, 60).map((name) => {
			const target = join(io.releaseRoot, "releases", name);
			const bytes = Number(io.run(["du", "-s", "--block-size=1", "--", target])?.out.split("\t")[0]);
			return { category: "release", target, estimatedBytes: Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : 0 };
		}),
		{ category: "journal", target: "journal-vacuum", estimatedBytes: 0 },
		{ category: "build-cache", target: "docker-build-cache", estimatedBytes: 0 },
		{ category: "docker-image", target: "docker-dangling-images", estimatedBytes: 0 },
	];
}

export function reclaimPorts(io: Pick<OperationsHost, "releaseRoot" | "run">): ReclaimPorts {
	const command = (argv: readonly string[]) => {
		if (io.run(argv)?.code !== 0) throw new Error(`${argv[0]} failed`);
	};
	return {
		releasesInUse: () => procReleasesInUse(),
		async remove({ category, target }) {
			if (category === "release") {
				const name = target.split("/").at(-1) ?? "";
				if (!RELEASE_NAME.test(name) || target !== join(io.releaseRoot, "releases", name)) throw new Error("not a release directory");
				const linked = ["current", "previous"].map((link) => io.run(["readlink", join(io.releaseRoot, link)])?.out.trim().split("/").at(-1));
				if (linked.includes(name)) throw new Error("the release is current or previous");
				rmSync(target, { recursive: true });
			} else if (category === "journal") command(["journalctl", "--vacuum-size=200M"]);
			else if (category === "build-cache") command(["docker", "builder", "prune", "-f"]);
			else if (category === "docker-image") command(["docker", "image", "prune", "-f"]);
			else throw new Error(`no remover for ${category}`);
		},
	};
}

export async function reportOperations(io: OperationsHost, plane: Plane = linkPlane(), approved: () => Promise<{ key: string; data: Record<string, unknown> }[]> = () => listRecords("CF-OPERATIONS-16", "approved")): Promise<void> {
	await reportTimers(plane, io);
	let restarts = 0;
	for (const unit of io.releaseUnits) restarts += Number(show(io.run, unit, "NRestarts")?.get("NRestarts")) || 0;
	await plane.report("operations.host.units", { host: io.host, restarts });
	if (io.freeBytes !== null) {
		await plane.report("operations.disk.measured", { host: io.host, freeBytes: io.freeBytes, floorBytes: io.floorBytes, steps: io.freeBytes < io.floorBytes ? reclaimSteps(io) : [] });
	}
	const tree = join(io.infraDir, "..", "..");
	let commit: string | null = null;
	try {
		commit = readFileSync(join(tree, ".release-ready"), "utf8").trim();
	} catch {
		// A checkout, not a release: its unit files are not what was deployed.
	}
	if (commit !== null) for (const report of unitDigests(io.host, tree, "/etc/systemd/system", commit)) await plane.report("operations.unit.digests", report);
	for (const order of await approved()) {
		const { host, steps } = order.data;
		if (host !== io.host || !Array.isArray(steps)) continue;
		await executeReclaim(plane, order.key, steps as { category: string; target: string }[], reclaimPorts(io));
	}
}

export const operationsHostName = (): string => hostname();
