#!/usr/bin/env bun
/**
 * The timed Anda health probe. It samples the nexus health read (`GET /` through `planes/anda.ts`)
 * evenly across a window and prints p50, p95, max, the failure count and the version the nexus named
 * as JSON. It exits 0 only when every sample answered ok and p95 is at most the bound. It exits 1 when
 * a sample failed or p95 is over the bound, and 2 when the arguments are bad or Anda is unconfigured
 * or its mode is off, in which case no socket is opened.
 *
 * The reach is read by `andaFromEnv` (config.ts), the one Anda reader, and the samples go through
 * `createAndaClient` on the plain fetch, so the probe speaks exactly what production speaks. The key
 * rides only as the bearer header the client sends and is never printed. The URL host is printed only
 * when it is loopback or a private network name. A failed sample reports only the client's closed
 * reason, never transport error text.
 *
 * Defaults are the OD-5 thresholds the LightRAG probe uses: 20 samples over 60 seconds, a 1000 ms
 * per-request timeout, and a p95 of at most 500 ms.
 */
import { andaFromEnv } from "../packages/mcp-server/src/config.ts";
import { createAndaClient } from "../packages/mcp-server/src/planes/anda.ts";
import type { NexusPort } from "../packages/mcp-server/src/anda/port.ts";
// Mirrors the fetch surface `planes/anda.ts` injects.
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ProbeOptions {
	samples: number;
	windowS: number;
	timeoutMs: number;
	p95MaxMs: number;
}

/** The OD-5 thresholds, set before any run. */
export const PROBE_DEFAULTS: ProbeOptions = { samples: 20, windowS: 60, timeoutMs: 1000, p95MaxMs: 500 };

/** Each flag, the option it sets, and the smallest whole number it accepts. */
const FLAGS: Record<string, [keyof ProbeOptions, number]> = {
	"--samples": ["samples", 1],
	"--window-s": ["windowS", 0],
	"--timeout-ms": ["timeoutMs", 1],
	"--p95-max-ms": ["p95MaxMs", 1],
};

/** Parse `--flag value` pairs over the defaults. A string is the refusal reason. */
export function parseProbeArgs(argv: readonly string[]): ProbeOptions | string {
	const options: ProbeOptions = { ...PROBE_DEFAULTS };
	for (let index = 0; index < argv.length; index += 2) {
		const flag = argv[index] ?? "";
		const spec = Object.hasOwn(FLAGS, flag) ? FLAGS[flag] : undefined;
		if (spec === undefined) return `unknown argument ${flag}`;
		const [key, minimum] = spec;
		const raw = argv[index + 1];
		if (raw === undefined || !/^\d+$/.test(raw) || Number(raw) < minimum) return `${flag} needs a whole number of at least ${minimum}`;
		options[key] = Number(raw);
	}
	return options;
}

/** Nearest-rank percentile of an ascending list; 0 for an empty one. */
export function percentile(sorted: readonly number[], quantile: number): number {
	if (sorted.length === 0) return 0;
	const rank = Math.min(sorted.length, Math.max(1, Math.ceil(quantile * sorted.length)));
	return sorted[rank - 1] ?? 0;
}

/** The host when it is loopback or a private network name; a placeholder otherwise, so a public endpoint is not echoed. */
export function printableHost(url: string): string {
	let host: string;
	try {
		host = new URL(url).hostname;
	} catch {
		return "<invalid-url>";
	}
	const private_ = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(host) || /\.(internal|local)$/.test(host);
	return private_ ? host : "<public-host>";
}

export interface ProbeDeps {
	env: Record<string, string | undefined>;
	fetchImpl: FetchLike;
	now: () => number;
	sleep: (ms: number) => Promise<void>;
}

export interface ProbeOutcome {
	exitCode: 0 | 1 | 2;
	report: Record<string, unknown>;
}

interface SampleResult {
	latencyMs: number;
	version?: string | null;
	reason?: string;
}

/**
 * Run the probe. Samples are spaced evenly over the window (`windowS / samples` apart), so `samples` requests span it.
 * Every sample is taken, even after a failure, so the percentiles describe the whole window. Unconfigured, or a mode
 * of off, answers before any client exists: no socket is opened.
 */
export async function runProbe(options: ProbeOptions, deps: ProbeDeps): Promise<ProbeOutcome> {
	const config = andaFromEnv(deps.env);
	if (config === null) return { exitCode: 2, report: { ok: false, reason: "ANDA_NEXUS_URL/ANDA_BRAIN_URL is unset: nothing was probed" } };
	if (config.mode === "off") return { exitCode: 2, report: { ok: false, reason: "SUBSTRATE_ANDA is off: nothing was probed" } };
	const client = createAndaClient(
		{ url: config.url, ...(config.apiKey !== undefined ? { apiKey: config.apiKey } : {}), timeoutMs: options.timeoutMs },
		{ fetch: deps.fetchImpl },
	);
	const intervalMs = (options.windowS * 1000) / options.samples;
	const latencies: number[] = [];
	const reasons: string[] = [];
	let version: string | null = null;
	for (let index = 0; index < options.samples; index += 1) {
		if (index > 0 && intervalMs > 0) await deps.sleep(intervalMs);
		const sample = await oneSample(client, options.timeoutMs, deps);
		latencies.push(sample.latencyMs);
		if (sample.reason !== undefined) reasons.push(sample.reason);
		else version = sample.version ?? null;
	}
	const sorted = [...latencies].sort((left, right) => left - right);
	const p95 = percentile(sorted, 0.95);
	const ok = reasons.length === 0 && p95 <= options.p95MaxMs;
	return {
		exitCode: ok ? 0 : 1,
		report: {
			ok,
			host: printableHost(config.url),
			samples: options.samples,
			failures: reasons.length,
			p50Ms: percentile(sorted, 0.5),
			p95Ms: p95,
			maxMs: sorted[sorted.length - 1] ?? 0,
			version,
		},
	};
}

/** One health read under the per-request timeout. The client never rejects; a refusal is its closed reason. */
async function oneSample(client: NexusPort, timeoutMs: number, deps: ProbeDeps): Promise<SampleResult> {
	const started = deps.now();
	try {
		const answer = await client.health(timeoutMs);
		const latencyMs = Math.round(deps.now() - started);
		if (!answer.ok) return { latencyMs, reason: answer.reason };
		return { latencyMs, version: answer.value.version };
	} catch {
		return { latencyMs: Math.round(deps.now() - started), reason: "unavailable" };
	}
}

if (import.meta.main) {
	const options = parseProbeArgs(process.argv.slice(2));
	if (typeof options === "string") {
		process.stdout.write(`${JSON.stringify({ ok: false, reason: options })}\n`);
		process.exitCode = 2;
	} else {
		const outcome = await runProbe(options, {
			env: process.env,
			fetchImpl: fetch,
			now: () => performance.now(),
			sleep: (ms) => {
				const { promise, resolve } = Promise.withResolvers<void>();
				setTimeout(resolve, ms);
				return promise;
			},
		});
		process.stdout.write(`${JSON.stringify(outcome.report, null, 2)}\n`);
		process.exitCode = outcome.exitCode;
	}
}
