/**
 * Remote embedding-plane verification harness (TEI-Mac W2).
 *
 * Refs SPE-44278, SPE-44314. Depends on verified W1 (remote-tei-config,
 * remote-tei-pool, remote-tei-faults on branch fix/restore-down-planes).
 *
 * Offline sections (always run, no network, no secrets):
 * - S1 config vectors: `parseRemoteTeiConfig` accept/refuse matrix.
 * - S2 gate matrix: `resolveEmbedTarget` remote-vs-default routing.
 * - S3 pool equivalence: pool-of-1 vs single `createTeiClient` on scripted
 *   fixtures, plus gate/size/shape/close fail-fast checks.
 * - S4 fault matrix: `classifyRemoteFault` class/disposition/attempts,
 *   Retry-After/backoff helpers, value-free descriptions.
 *
 * LIVE section (S5 parity, skipped without env): remote-vs-default cosine
 * >= 0.999 on a fixed corpus, /info model BAAI/bge-small-en-v1.5, dim 384,
 * mirroring infra/vps/embed-standby/parity.py tolerance.
 *
 * Run from the repo root:
 *   bun packages/mcp-server/test/embed-remote.verify.ts
 *
 * Exit 0: every non-skipped check passed. Exit 1: any check failed.
 * New files only; this harness never touches product code, the store lock,
 * or the standby parity script. Fixture hostnames/keys are synthetic.
 */

import type { PlaneFetch } from "@substrate/observability";
import { DEFAULT_TEI_BATCH, DEFAULT_TEI_TIMEOUT_MS, teiFromEnv, type TeiConfig } from "../src/config.ts";
import { parseRemoteTeiConfig, type RemoteTeiConfig } from "../src/remote-tei-config.ts";
import { resolveEmbedTarget } from "../src/remote-tei-route.ts";
import { createRemotePool } from "../src/remote-tei-pool.ts";
import {
	REMOTE_TEI_BACKOFF_CAP_MS,
	classifyRemoteFault,
	describeRemoteFault,
	isRemoteTeiTerminal,
	remoteTeiBackoffMs,
	remoteTeiRetryDelayMs,
} from "../src/remote-tei-faults.ts";
import { createTeiClient } from "../src/planes/tei.ts";

const GATE_ON = { SUBSTRATE_TEI_REMOTE: "on" };
const LIVE_MODEL = "BAAI/bge-small-en-v1.5";
const LIVE_DIM = 384;
const LIVE_TOLERANCE = 0.999;
/** Fixed non-empty corpus for live parity (empty is a compatible 400 on TEI). */
const LIVE_CORPUS: readonly string[] = [
	"the quick brown fox",
	"substrate embedding remote parity fixture sentence",
	"SLSA provenance attestation Sigstore Rekor cosign SBOM CycloneDX SPDX",
	"Café naïve — résumé, piñata… Æsop; 12345 symbols !@#$%^&*()",
	"def embed(texts): return [normalize(v) for v in model.embed(texts)]",
	"0123456789 3.14159 1e10 mixed-case BAAI bge SMALL en V1.5",
];

let passed = 0;
let failed = 0;
let skipped = 0;
const failures: string[] = [];
let section = "";

function check(name: string, cond: boolean, detail?: string): void {
	if (cond) {
		passed += 1;
	} else {
		failed += 1;
		failures.push(`${section} :: ${name}${detail === undefined ? "" : ` — ${detail}`}`);
		console.error(`FAIL ${section} :: ${name}${detail === undefined ? "" : ` — ${detail}`}`);
	}
}

function heading(name: string): void {
	section = name;
	console.log(`--- ${name}`);
}

function skipSection(name: string, why: string): void {
	section = name;
	skipped += 1;
	console.log(`--- ${name}: SKIP (${why})`);
}

function envOf(entries: Readonly<Record<string, string>>): Record<string, string | undefined> {
	return { ...entries };
}

/** Map a parsed remote config onto a client config with the default budgets. */
function remoteToTeiConfig(remote: RemoteTeiConfig): TeiConfig {
	return {
		url: remote.url,
		timeoutMs: DEFAULT_TEI_TIMEOUT_MS,
		batch: DEFAULT_TEI_BATCH,
		...(remote.apiKey === "" ? {} : { apiKey: remote.apiKey }),
		...(remote.model === undefined ? {} : { model: remote.model }),
		...(remote.dim === undefined ? {} : { dim: remote.dim }),
	};
}

function s1ConfigVectors(): void {
	heading("S1 config vectors");
	const KEY = "test-key";

	const disabled = parseRemoteTeiConfig(envOf({}));
	check("unset URL is disabled", !disabled.ok && disabled.reason === "disabled");

	const ok = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	check("https + key parses ok", ok.ok);
	if (ok.ok) {
		check("url kept verbatim", ok.config.url === "https://tei.example.com", ok.config.url);
		check("pins absent until learned", ok.config.model === undefined && ok.config.dim === undefined);
	}

	const slash = parseRemoteTeiConfig(
		envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com///", SUBSTRATE_TEI_REMOTE_API_KEY: ` ${KEY} ` }),
	);
	check("trailing slashes trimmed", slash.ok && slash.ok ? slash.config.url === "https://tei.example.com" : false);

	const http = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "http://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	check("http refused", !http.ok && http.reason === "refused");

	const noKey = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com" }));
	check("missing key refused", !noKey.ok && noKey.reason === "refused");

	const blankKey = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: "  " }));
	check("blank key refused", !blankKey.ok && blankKey.reason === "refused");

	const badUrl = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "not a url", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	check("unparseable URL refused", !badUrl.ok && badUrl.reason === "refused");

	for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
		const overlap = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: `https://${host}:8080`, SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
		check(`loopback ${host}:8080 refused-overlap`, !overlap.ok && overlap.reason === "refused-overlap", host);
	}
	const otherPort = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://localhost:8081", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	check("loopback on another port is ok", otherPort.ok);
	const public8080 = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com:8080", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	check("non-loopback :8080 is ok", public8080.ok);

	const pinned = parseRemoteTeiConfig(
		envOf({
			SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com",
			SUBSTRATE_TEI_REMOTE_API_KEY: KEY,
			SUBSTRATE_TEI_REMOTE_MODEL: LIVE_MODEL,
			SUBSTRATE_TEI_REMOTE_DIM: "384",
		}),
	);
	check("model+dim pins kept", pinned.ok && pinned.ok ? pinned.config.model === LIVE_MODEL && pinned.config.dim === 384 : false);

	for (const dim of ["0", "99999", "abc", ""]) {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY, SUBSTRATE_TEI_REMOTE_DIM: dim }),
		);
		check(`unusable dim ${dim === "" ? "(empty)" : dim} learned later`, parsed.ok && parsed.ok ? parsed.config.dim === undefined : false, dim);
	}
}

function s2GateMatrix(): void {
	heading("S2 gate matrix");
	const KEY = "test-key";
	const parsedOk = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	if (!parsedOk.ok) {
		check("fixture parses ok", false);
		return;
	}
	const refused = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "http://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }));
	if (refused.ok) {
		check("fixture refused", false);
		return;
	}

	for (const gate of ["on", "ON", " On ", "oN"]) {
		const target = resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: gate }), parsedOk);
		check(`gate ${JSON.stringify(gate)} routes remote`, target.kind === "remote", gate);
	}
	for (const gate of ["", "off", "true", "1", "yes"]) {
		const target = resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: gate }), parsedOk);
		check(`gate ${JSON.stringify(gate)} stays default`, target.kind === "default", gate);
	}
	const missing = resolveEmbedTarget(envOf({}), parsedOk);
	check("missing gate stays default", missing.kind === "default");
	const onButBad = resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: "on" }), refused);
	check("gate on + bad config stays default", onButBad.kind === "default");
	const extraKeys = resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: "on", SUBSTRATE_TEI_REMOTE_EXTRA: "ignored" }), parsedOk);
	check("unknown keys ignored", extraKeys.kind === "remote");
}

interface ScriptedTei {
	fetch: PlaneFetch;
	calls: Array<{ path: string; inputs: string[] }>;
	dim: number;
}

/** Deterministic fixture server: vectors are never round numbers. */
function scriptedTei(model = "test-model", dim = 4): ScriptedTei {
	const calls: Array<{ path: string; inputs: string[] }> = [];
	const fetch: PlaneFetch = async (input, init) => {
		const path = new URL(String(input)).pathname;
		if (path === "/info") {
			calls.push({ path, inputs: [] });
			return Response.json({ model_id: model, max_input_length: 512, max_client_batch_size: 64 });
		}
		if (path === "/health") {
			calls.push({ path, inputs: [] });
			return new Response("", { status: 200 });
		}
		if (path === "/embed") {
			const raw: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
			const inputs: string[] =
				raw !== null && typeof raw === "object" && "inputs" in raw && Array.isArray(raw.inputs)
					? raw.inputs.filter((entry: unknown): entry is string => typeof entry === "string")
					: [];
			calls.push({ path, inputs });
			return Response.json(inputs.map((text) => Array.from({ length: dim }, (_, index) => (text.length + index) / 7)));
		}
		return new Response("", { status: 404 });
	};
	return { fetch, calls, dim };
}

function vectorsEqual(a: readonly Float32Array[], b: readonly Float32Array[]): boolean {
	if (a.length !== b.length) return false;
	return a.every((va, i) => {
		const vb = b[i];
		if (vb === undefined || va.length !== vb.length) return false;
		return va.every((v, j) => v === vb[j]);
	});
}

async function s3PoolEquivalence(): Promise<void> {
	heading("S3 pool equivalence");
	const base: TeiConfig = {
		url: "https://tei.example.com",
		apiKey: "test-key",
		model: "test-model",
		dim: 4,
		timeoutMs: 10_000,
		batch: 32,
	};
	const texts = ["alpha", "beta gamma", "delta delta delta"];

	const left = scriptedTei();
	const right = scriptedTei();
	const pool = createRemotePool(base, { size: 1, fetch: left.fetch, env: envOf(GATE_ON) });
	const single = createTeiClient(base, { fetch: right.fetch, sleep: async () => {}, random: () => 0.5 });
	const poolRes = await pool.embed(texts);
	const singleRes = await single.embed(texts);
	check("pool-of-1 embed ok", poolRes.ok, poolRes.ok ? "" : poolRes.reason);
	check("single embed ok", singleRes.ok, singleRes.ok ? "" : singleRes.reason);
	if (poolRes.ok && singleRes.ok) {
		check("vectors identical", vectorsEqual(poolRes.vectors, singleRes.vectors));
		check("model identical", poolRes.model === singleRes.model, `${poolRes.model} vs ${singleRes.model}`);
		check("dim identical", poolRes.dim === singleRes.dim);
	}
	const poolInfo = await pool.info();
	const singleInfo = await single.info();
	check("info ok on both", poolInfo.ok && singleInfo.ok);
	if (poolInfo.ok && singleInfo.ok) {
		check("info model identical", poolInfo.info.modelId === singleInfo.info.modelId);
		check("info batch identical", poolInfo.info.maxClientBatchSize === singleInfo.info.maxClientBatchSize);
	}
	check("snapshot matches", JSON.stringify(pool.snapshot()) === JSON.stringify(single.snapshot()));
	check("pool size exposed", pool.size === 1);
	await pool.close();

	let threw = false;
	try {
		createRemotePool(base, { size: 1, fetch: scriptedTei().fetch, env: envOf({}) });
	} catch {
		threw = true;
	}
	check("missing gate throws before any send", threw);

	for (const size of [0, 65]) {
		let bad = false;
		try {
			createRemotePool(base, { size, fetch: scriptedTei().fetch, env: envOf(GATE_ON) });
		} catch {
			bad = true;
		}
		check(`size ${size} throws`, bad);
	}

	let httpKey = false;
	try {
		createRemotePool({ ...base, url: "http://tei.example.com" }, { size: 1, fetch: scriptedTei().fetch, env: envOf(GATE_ON) });
	} catch {
		httpKey = true;
	}
	check("api key over http throws", httpKey);

	const closing = scriptedTei();
	const closable = createRemotePool(base, { size: 1, fetch: closing.fetch, env: envOf(GATE_ON) });
	await closable.close();
	const sentBefore = closing.calls.length;
	const afterClose = await closable.embed(["alpha"]);
	check("post-close embed refused without send", !afterClose.ok && closing.calls.length === sentBefore);

	const unconfigured = scriptedTei();
	const nullPool = createRemotePool(null, { size: 1, fetch: unconfigured.fetch, env: envOf(GATE_ON) });
	const nullRes = await nullPool.embed(["alpha"]);
	check("null config answers not-configured", !nullRes.ok && nullRes.reason === "not-configured");
	check("null config sends nothing", unconfigured.calls.length === 0);
	await nullPool.close();
}

function s4FaultMatrix(): void {
	heading("S4 fault matrix");
	const transient: Array<{ input: unknown; want: string }> = [
		{ input: { reason: "timeout" }, want: "timeout" },
		{ input: { reason: "unavailable" }, want: "transport" },
		{ input: { reason: "breaker-open" }, want: "breaker-open" },
		{ input: { status: 429 }, want: "rate-limited" },
		{ input: { status: 503 }, want: "server" },
		{ input: { status: 500 }, want: "server" },
		{ input: { code: "ECONNREFUSED" }, want: "connection-refused" },
		{ input: { code: "ENOTFOUND" }, want: "dns" },
		{ input: { code: "ETIMEDOUT" }, want: "timeout" },
		{ input: { code: "ECONNRESET" }, want: "transport" },
		{ input: Object.assign(new Error("boom"), { name: "TimeoutError" }), want: "timeout" },
		{ input: Object.assign(new Error("open"), { name: "BreakerOpenError" }), want: "breaker-open" },
		{ input: new Error("getaddrinfo ENOTFOUND tei"), want: "dns" },
		{ input: { reason: "timeout", status: 401 }, want: "timeout" },
		{ input: {}, want: "transport" },
		{ input: { cause: { reason: "timeout" } }, want: "timeout" },
	];
	for (const { input, want } of transient) {
		const fault = classifyRemoteFault(input);
		check(`transient ${want}`, fault.class === want && fault.disposition === "transient", fault.class);
		check(`transient ${want} retries within budget`, fault.retryable && fault.attempts === 4, String(fault.attempts));
		check(`transient ${want} never writes cache`, fault.mayCacheWrite === false);
	}

	const terminal: Array<{ input: unknown; want: string }> = [
		{ input: { reason: "model-mismatch" }, want: "model-mismatch" },
		{ input: { reason: "dim-mismatch" }, want: "dim-mismatch" },
		{ input: { reason: "input-refused" }, want: "input-refused" },
		{ input: { reason: "bad-response" }, want: "bad-response" },
		{ input: { reason: "not-configured" }, want: "not-configured" },
		{ input: { status: 401 }, want: "auth" },
		{ input: { status: 403 }, want: "auth" },
		{ input: { status: 413 }, want: "input-refused" },
		{ input: { status: 422 }, want: "input-refused" },
		{ input: { status: 418 }, want: "bad-response" },
		{ input: { status: 408 }, want: "timeout" },
		{ input: { cause: { reason: "dim-mismatch" } }, want: "dim-mismatch" },
	];
	for (const { input, want } of terminal) {
		const fault = classifyRemoteFault(input);
		const terminalOk = want === "timeout" ? fault.disposition === "transient" : fault.disposition === "terminal";
		check(`${want} classified`, fault.class === want, fault.class);
		if (want !== "timeout") {
			check(`${want} fails fast`, terminalOk && !fault.retryable && fault.attempts === 1, fault.disposition);
			check(`${want} is terminal`, isRemoteTeiTerminal(fault));
		}
		check(`${want} never writes cache`, fault.mayCacheWrite === false);
	}

	const auth = classifyRemoteFault({ status: 401 });
	check("auth shares unavailable reason", auth.reason === "unavailable", auth.reason);

	const paced = classifyRemoteFault({ status: 429, retryAfterMs: 2 });
	check("retry-after parsed to ms", paced.retryAfterMs === 2000, String(paced.retryAfterMs));
	const delay = remoteTeiRetryDelayMs(paced, 0, 0);
	check("retry delay honors retry-after within cap", delay >= 2000 && delay <= REMOTE_TEI_BACKOFF_CAP_MS, String(delay));
	const misused = remoteTeiRetryDelayMs(classifyRemoteFault({ reason: "dim-mismatch" }), 0, 0);
	check("terminal retry delay is 0", misused === 0, String(misused));
	check("backoff floor deterministic", remoteTeiBackoffMs(0, 0) === 125, String(remoteTeiBackoffMs(0, 0)));

	const secret = "test-key-secret-value";
	const described = describeRemoteFault(classifyRemoteFault({ status: 401, message: secret }));
	check("description names class + reason", described.includes("auth") && described.includes("unavailable"), described);
	check("description carries no values", !described.includes(secret), described);
}

function cosine(a: readonly number[], b: readonly number[]): number {
	let dot = 0;
	let na = 0;
	let nb = 0;
	for (let i = 0; i < a.length; i += 1) {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		dot += x * y;
		na += x * x;
		nb += y * y;
	}
	if (na === 0 || nb === 0) return 0;
	return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

async function s5LiveParity(): Promise<void> {
	const live = (process.env.SUBSTRATE_TEI_REMOTE_LIVE ?? "").trim().toLowerCase() === "on";
	const defaultUrl = (process.env.TEI_URL ?? "").trim();
	if (!live || defaultUrl === "") {
		skipSection("S5 live parity", "set SUBSTRATE_TEI_REMOTE_LIVE=on with TEI_URL + SUBSTRATE_TEI_REMOTE_URL/API_KEY");
		return;
	}
	heading("S5 live parity");
	const parsed = parseRemoteTeiConfig(process.env);
	check("live remote config parses", parsed.ok, parsed.ok ? "" : parsed.reason);
	if (!parsed.ok) return;
	const remote = remoteToTeiConfig(parsed.config);
	const fallback = teiFromEnv(process.env);
	check("live default config present", fallback !== null);
	if (fallback === null) return;

	const timeoutMs = 20_000;
	const infoOf = async (url: string): Promise<{ ok: true; model: string } | { ok: false; note: string }> => {
		try {
			const res = await fetch(`${url}/info`, { signal: AbortSignal.timeout(timeoutMs) });
			if (!res.ok) return { ok: false, note: `status` };
			const body: unknown = await res.json();
			const model: unknown =
				body !== null && typeof body === "object" ? Reflect.get(body, "model_id") : null;
			return typeof model === "string" && model !== "" ? { ok: true, model } : { ok: false, note: "no model_id" };
		} catch {
			return { ok: false, note: "unreachable" };
		}
	};
	const embedOf = async (url: string, texts: readonly string[]): Promise<number[][] | null> => {
		try {
			const res = await fetch(`${url}/embed`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ inputs: [...texts], normalize: true, truncate: true }),
			});
			if (!res.ok) return null;
			const body: unknown = await res.json();
			if (!Array.isArray(body)) return null;
			const rows: number[][] = [];
			for (const row of body) {
				if (!Array.isArray(row) || !row.every((v: unknown) => typeof v === "number")) return null;
				rows.push(row as number[]);
			}
			return rows;
		} catch {
			return null;
		}
	};

	const defaultInfo = await infoOf(fallback.url);
	const remoteInfo = await infoOf(remote.url);
	check("default /info reachable", defaultInfo.ok, defaultInfo.ok ? "" : defaultInfo.note);
	check("remote /info reachable", remoteInfo.ok, remoteInfo.ok ? "" : remoteInfo.note);
	if (!defaultInfo.ok || !remoteInfo.ok) return;
	check("default model pinned", defaultInfo.model === LIVE_MODEL, "model mismatch");
	check("remote model pinned", remoteInfo.model === LIVE_MODEL, "model mismatch");

	const defaultVecs = await embedOf(fallback.url, LIVE_CORPUS);
	const remoteVecs = await embedOf(remote.url, LIVE_CORPUS);
	check("default embed answers", defaultVecs !== null);
	check("remote embed answers", remoteVecs !== null);
	if (defaultVecs === null || remoteVecs === null) return;
	check("vector count matches corpus", defaultVecs.length === LIVE_CORPUS.length && remoteVecs.length === LIVE_CORPUS.length);
	const dimsOk =
		defaultVecs.every((v) => v.length === LIVE_DIM) && remoteVecs.every((v) => v.length === LIVE_DIM);
	check(`dim is ${LIVE_DIM} on both planes`, dimsOk);
	const sims = defaultVecs.map((v, i) => {
		const other = remoteVecs[i];
		return other === undefined ? 0 : cosine(v, other);
	});
	const min = Math.min(...sims);
	check(`min cosine >= ${LIVE_TOLERANCE}`, min >= LIVE_TOLERANCE, `min=${min.toFixed(6)}`);
}

async function main(): Promise<void> {
	s1ConfigVectors();
	s2GateMatrix();
	await s3PoolEquivalence();
	s4FaultMatrix();
	await s5LiveParity();
	console.log(`\npass=${passed} fail=${failed} skip=${skipped}`);
	if (failures.length > 0) {
		console.error("failures:");
		for (const f of failures) console.error(`  - ${f}`);
		process.exit(1);
	}
}

await main();
