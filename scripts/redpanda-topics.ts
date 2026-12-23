#!/usr/bin/env bun
/**
 * Diffs the declared Redpanda topics and lag expectations (`packages/mcp-server/src/redpanda-topics.ts`) against a broker (XFD-63).
 *
 *   bun scripts/redpanda-topics.ts --dry-run [--metrics-url URL] [--json]
 *
 * It sends GET requests only: `/topics` on the HTTP Proxy named by `SUBSTRATE_REDPANDA_PROXY_URL`, and `/public_metrics` on the admin
 * API when `--metrics-url` names it (without it every lag row is `unknown`). There is no apply: an operator runs the printed `rpk`
 * lines. With `SUBSTRATE_REDPANDA` off nothing is read and the declared list is printed.
 *
 * Exit codes: 0 the broker matches or the plane is off, 1 a topic is missing or a group lags past its limit, 2 usage or
 * configuration, 3 the broker could not be read.
 */
import { REDPANDA_TOPICS, type TopicPlan, parseOffsetMetrics, planTopics } from "../packages/mcp-server/src/redpanda-topics.ts";
import { parsePlaneUrl } from "../packages/mcp-server/src/planes/plane-kit.ts";
import { parseRedpandaMode } from "../packages/mcp-server/src/planes/redpanda.ts";

const USAGE = "usage: redpanda-topics.ts --dry-run [--metrics-url URL] [--json]\n";
const TIMEOUT_MS = 10_000;

export interface TopicsRunResult {
	code: 0 | 1 | 2 | 3;
	stdout: string;
	stderr: string;
}

function formatPlan(plan: TopicPlan): string {
	const lines = [`redpanda topics (DRY RUN: nothing was created): ${plan.create.length} to create, ${plan.present.length} present, ${plan.undeclared.length} undeclared`];
	for (const { command } of plan.create) lines.push(`  create      ${command}`);
	for (const topic of plan.undeclared) lines.push(`  undeclared  ${topic}`);
	for (const row of plan.lag) lines.push(`  lag         ${row.topic} ${row.group}: ${row.lag ?? "unknown"} of ${row.maxLag} (${row.state})`);
	return `${lines.join("\n")}\n`;
}

export async function main(argv: readonly string[], env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): Promise<TopicsRunResult> {
	const usage = (message: string): TopicsRunResult => ({ code: 2, stdout: "", stderr: `${message}\n${USAGE}` });
	let dryRun = false;
	let json = false;
	let metricsRaw: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--dry-run") dryRun = true;
		else if (argv[i] === "--json") json = true;
		else if (argv[i] === "--metrics-url" && argv[i + 1] !== undefined) metricsRaw = argv[++i];
		else return usage(`unknown argument ${argv[i]}`);
	}
	if (!dryRun) return usage("only --dry-run exists: an operator creates topics with the rpk lines it prints");

	let proxy: string | null;
	let metrics: string | null;
	try {
		proxy = parseRedpandaMode(env.SUBSTRATE_REDPANDA) === "off" ? null : parsePlaneUrl("SUBSTRATE_REDPANDA_PROXY_URL", env.SUBSTRATE_REDPANDA_PROXY_URL);
		metrics = metricsRaw === undefined ? null : parsePlaneUrl("--metrics-url", metricsRaw);
	} catch (cause) {
		return usage(cause instanceof Error ? cause.message : "bad configuration");
	}
	const render = (plan: TopicPlan): string => (json ? `${JSON.stringify(plan, null, 2)}\n` : formatPlan(plan));
	if (proxy === null) return { code: 0, stdout: render(planTopics(REDPANDA_TOPICS, { topics: [], offsets: null })), stderr: "SUBSTRATE_REDPANDA is off: no broker was read, so every declared topic is listed\n" };

	// /public_metrics routinely exceeds 1MiB on a busy broker; the topic list does not. Cap each read at its own bound.
	const MAX_RESPONSE_BYTES = 1_048_576;
	const MAX_METRICS_BYTES = 16_777_216;
	const get = async (url: string, maxBytes = MAX_RESPONSE_BYTES): Promise<string> => {
		const response = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		if (!response.ok) throw new Error(`http ${response.status}`);
		if (response.body === null) {
			const declared = Number(response.headers.get("content-length"));
			if (Number.isFinite(declared) && declared > maxBytes) throw new Error("broker response too large");
			const text = await response.text();
			if (new TextEncoder().encode(text).byteLength > maxBytes) throw new Error("broker response too large");
			return text;
		}
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxBytes) { await reader.cancel().catch(() => undefined); throw new Error("broker response too large"); }
			chunks.push(value);
		}
		return new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
	};
	try {
		const topics: unknown = JSON.parse(await get(`${proxy}/topics`));
		if (!Array.isArray(topics) || topics.some((t) => typeof t !== "string")) throw new Error("the topic list is not a list of names");
		const plan = planTopics(REDPANDA_TOPICS, { topics, offsets: metrics === null ? null : parseOffsetMetrics(await get(`${metrics}/public_metrics`, MAX_METRICS_BYTES)) });
		return { code: plan.create.length > 0 || plan.lag.some((row) => row.state === "lagging") ? 1 : 0, stdout: render(plan), stderr: "" };
	} catch (cause) {
		// The error text may name the URL, so only its class is printed.
		return { code: 3, stdout: "", stderr: `the broker could not be read: ${cause instanceof Error ? cause.name : "error"}\n` };
	}
}

if (import.meta.main) {
	const result = await main(process.argv.slice(2), process.env);
	process.stdout.write(result.stdout);
	process.stderr.write(result.stderr);
	process.exit(result.code);
}
