#!/usr/bin/env bun
/**
 * Latency and cost baseline for the hosted-store decisions (v1.19 phase 131, XFD-29). Report only: nothing reads the file at run time.
 *
 *   bun scripts/cloud-latency-baseline.ts [--postgres URL] [--dragonfly URL] [--databend URL] [--samples N] [--write]
 *
 * It times one trivial read per sample against each loopback store it is given (a scratch container is enough) and records p50
 * and p95 per plane and endpoint class, beside the thresholds a hosted store must meet. A URL that is not loopback is refused, so
 * this script cannot call a cloud. Hosted rows are therefore always `unmeasured`, with no number and no cost. Without --write the
 * record goes to stdout.
 *
 * Exit codes: 0 recorded, 1 a store did not answer, 2 usage.
 */
import { join } from "node:path";
import { RedisClient, SQL } from "bun";
import { CLOUD_STORES, type CloudStoreName } from "../packages/mcp-server/src/dataplane-router.ts";
import { type EndpointClass, classifyEndpoint, parseProxyAllow, pgUrlHasHostRedirect } from "../packages/mcp-server/src/db-endpoints.ts";

export const BASELINE_PATH = "docs/cloud-latency-baseline.json";
export const DEFAULT_SAMPLES = 200;
const WARMUP = 10;
const READ_TIMEOUT_MS = 5_000;
const USAGE = "usage: bun scripts/cloud-latency-baseline.ts [--postgres URL] [--dragonfly URL] [--databend URL] [--samples N] [--write]\n";

export const LOCAL_PLANES = ["postgres", "dragonfly", "databend"] as const;
export type LocalPlane = (typeof LOCAL_PLANES)[number];

/** The most a hosted store may take, p50 ms, for a go. Proposals for the owner to accept or change, set from the budget of the path that would use it. */
export const GO_P50_MS: Readonly<Record<CloudStoreName, { maxMs: number; why: string }>> = {
	"timescaledb-cloud": { maxMs: 50, why: "one list read ahead of local graph reads on an operator report" },
	"dragonfly-cloud": { maxMs: 5, why: "a cache command has 250 ms at most, and a brief issues several; the idle Railway instance measured 180-310 ms and was unusable" },
	"databend-cloud": { maxMs: 500, why: "warehouse reads are reports with a 4000 ms timeout" },
	"spacetimedb-cloud": { maxMs: 50, why: "a presence heartbeat must stay invisible to the session that sends it" },
};

export interface LatencyRow {
	plane: LocalPlane | CloudStoreName;
	endpointClass: EndpointClass;
	status: "measured" | "unmeasured";
	p50Ms: number | null;
	p95Ms: number | null;
	monthlyUsd: number | null;
}

/** The nearest-rank percentile, to three decimals; null for no samples. */
export function percentile(samples: readonly number[], p: number): number | null {
	const sorted = [...samples].sort((a, b) => a - b);
	const value = sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
	return value === undefined ? null : Math.round(value * 1000) / 1000;
}

/** Go only on a measured p50 inside the threshold; an unmeasured store is undecided, never a go. */
export function latencyVerdict(store: CloudStoreName, p50Ms: number | null): "go" | "no-go" | "undecided" {
	if (p50Ms === null) return "undecided";
	return p50Ms <= GO_P50_MS[store].maxMs ? "go" : "no-go";
}

export function buildBaseline(samples: Partial<Record<LocalPlane, readonly number[]>>, capturedOn: string) {
	const rows: LatencyRow[] = [
		...LOCAL_PLANES.map((plane): LatencyRow => {
			const taken = samples[plane] ?? [];
			return { plane, endpointClass: "loopback", status: taken.length > 0 ? "measured" : "unmeasured", p50Ms: percentile(taken, 50), p95Ms: percentile(taken, 95), monthlyUsd: null };
		}),
		...CLOUD_STORES.map((plane): LatencyRow => ({ plane, endpointClass: "cloud-tls", status: "unmeasured", p50Ms: null, p95Ms: null, monthlyUsd: null })),
	];
	return {
		version: 1,
		capturedOn,
		generatedBy: "bun scripts/cloud-latency-baseline.ts --postgres URL --dragonfly URL --databend URL --write",
		samplesPerPlane: Object.fromEntries(LOCAL_PLANES.map((plane) => [plane, samples[plane]?.length ?? 0])),
		notes: [
			"Loopback rows are scratch containers on one host with one trivial read per sample; they are a floor, not a production reading.",
			"No cloud account exists and no cloud call was made: every cloud-tls row and every cost is unmeasured.",
			"Thresholds are proposals for the owner.",
		],
		rows,
		decisions: CLOUD_STORES.map((store) => ({ store, goWhenP50AtMostMs: GO_P50_MS[store].maxMs, why: GO_P50_MS[store].why, verdict: latencyVerdict(store, null) })),
	};
}

/** Throws unless the URL is loopback. Names the option, never the URL. */
export function requireLoopback(plane: LocalPlane, url: string): string {
	if (pgUrlHasHostRedirect(url) || classifyEndpoint(plane, url, parseProxyAllow(undefined)) !== "loopback") throw new Error(`--${plane} must be a loopback URL; this script never calls a hosted store`);
	return url;
}

/** One reader per plane: a `read` that does the least the store can do, and a `close`. */
function openReader(plane: LocalPlane, url: string): { read: () => Promise<unknown>; close: () => Promise<void> } {
	if (plane === "postgres") {
		const sql = new SQL(url, { max: 1, connectionTimeout: READ_TIMEOUT_MS });
		return { read: async () => await sql`select 1`, close: () => sql.close() };
	}
	if (plane === "dragonfly") {
		const redis = new RedisClient(url, { connectionTimeout: READ_TIMEOUT_MS, autoReconnect: false });
		return { read: () => redis.get("xfd131:absent"), close: async () => redis.close() };
	}
	const target = new URL(url);
	const decode = (value: string): string => {
		try {
			return decodeURIComponent(value);
		} catch {
			return value;
		}
	};
	const authorization = `Basic ${Buffer.from(`${decode(target.username) || "root"}:${decode(target.password)}`).toString("base64")}`;
	return {
		read: async () => {
			const response = await fetch(`${target.origin}/v1/query/`, { method: "POST", headers: { "content-type": "application/json", authorization }, body: JSON.stringify({ sql: "SELECT 1" }), signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
			await response.text();
			if (!response.ok) throw new Error("the warehouse refused the read");
		},
		close: async () => {},
	};
}

export async function sampleReads(read: (signal?: AbortSignal) => Promise<unknown>, count: number, now: () => number = () => performance.now(), timeoutMs: number = READ_TIMEOUT_MS, onTimeout?: () => Promise<void>): Promise<number[]> {
	const boundedRead = async (): Promise<unknown> => {
		const controller = new AbortController();
		const work = Promise.resolve().then(() => read(controller.signal));
		work.catch(() => {});
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([work, new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => { controller.abort(); reject(new Error("read timed out")); }, timeoutMs);
			})]);
		} catch (cause) {
			// Close/recreate the client on timeout (F-10) so a hung socket does not leak across samples.
			await onTimeout?.().catch(() => {});
			throw cause;
		} finally {
			clearTimeout(timer);
		}
	};
	for (let i = 0; i < WARMUP; i++) await boundedRead();
	const taken: number[] = [];
	for (let i = 0; i < count; i++) {
		const started = now();
		await boundedRead();
		taken.push(now() - started);
	}
	return taken;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
	const urls: Partial<Record<LocalPlane, string>> = {};
	let count = DEFAULT_SAMPLES;
	let write = false;
	try {
		for (let i = 0; i < argv.length; i++) {
			const arg = argv[i] ?? "";
			const plane = LOCAL_PLANES.find((name) => arg === `--${name}`);
			if (arg === "--write") write = true;
			else if (plane !== undefined) urls[plane] = requireLoopback(plane, argv[++i] ?? "");
			else if (arg === "--samples") {
				count = Number(argv[++i]);
				if (!Number.isInteger(count) || count < 1 || count > 10_000) throw new Error("--samples must be an integer from 1 to 10000");
			} else throw new Error("unknown argument");
		}
	} catch (cause) {
		process.stderr.write(`${cause instanceof Error ? cause.message : "bad arguments"}\n${USAGE}`);
		return 2;
	}
	const samples: Partial<Record<LocalPlane, number[]>> = {};
	for (const plane of LOCAL_PLANES) {
		const url = urls[plane];
		if (url === undefined) continue;
		let reader: ReturnType<typeof openReader> | undefined;
		const current = () => {
			reader ??= openReader(plane, url);
			return reader;
		};
		try {
			current();
			samples[plane] = await sampleReads(() => current().read(), count, () => performance.now(), READ_TIMEOUT_MS, async () => {
				await reader?.close().catch(() => {});
				reader = undefined;
			});
		} catch {
			process.stderr.write(`${plane} did not answer; nothing was recorded\n`);
			return 1;
		} finally {
			await reader?.close();
		}
	}
	const text = `${JSON.stringify(buildBaseline(samples, new Date().toISOString().slice(0, 10)), null, "\t")}\n`;
	if (write) await Bun.write(join(import.meta.dir, "..", BASELINE_PATH), text);
	else process.stdout.write(text);
	return 0;
}

if (import.meta.main) process.exit(await main());
