/**
 * Remote embedding-plane verification (TEI-Mac W2).
 *
 * Refs SPE-44278, SPE-44314. Depends on verified W1 (remote-tei-config,
 * remote-tei-pool, remote-tei-faults on branch fix/restore-down-planes).
 *
 * Offline sections (always run, no network, no secrets):
 * - S1 config vectors: `parseRemoteTeiConfig` accept/refuse matrix.
 * - S2 gate matrix: `resolveEmbedTarget` remote-vs-default routing.
 * - S3 pool equivalence: pool-of-1 vs single `createTeiClient` on scripted
 *   fixtures, plus determinism, snapshot parity, and close fail-fast checks.
 * - S4 fault matrix: `classifyRemoteFault` class/disposition/attempts,
 *   Retry-After/backoff helpers, value-free descriptions.
 *
 * LIVE section (S5 parity, skipped without env): remote-vs-default cosine
 * >= 0.999 on a fixed corpus, /info model BAAI/bge-small-en-v1.5, dim 384,
 * mirroring infra/vps/embed-standby/parity.py tolerance.
 *
 * Run from the repo root:
 *   bun test packages/mcp-server/src/remote-tei.test.ts
 *
 * New files only; this harness never touches product code, the store lock,
 * or the standby parity script. Fixture hostnames/keys are synthetic.
 */

import { describe, expect, test } from "bun:test";
import type { PlaneFetch } from "@substrate/observability";
import { DEFAULT_TEI_BATCH, DEFAULT_TEI_TIMEOUT_MS, teiFromEnv, type TeiConfig } from "./config.ts";
import { parseRemoteTeiConfig, type RemoteTeiConfig } from "./remote-tei-config.ts";
import { resolveEmbedTarget } from "./remote-tei-route.ts";
import { createRemotePool } from "./remote-tei-pool.ts";
import {
	REMOTE_TEI_BACKOFF_CAP_MS,
	classifyRemoteFault,
	describeRemoteFault,
	isRemoteTeiTerminal,
	remoteTeiBackoffMs,
	remoteTeiRetryDelayMs,
	type RemoteFaultClass,
} from "./remote-tei-faults.ts";
import { createTeiClient } from "./planes/tei.ts";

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

describe("S1 config vectors", () => {
	const KEY = "test-key";

	test("unset URL is disabled", () => {
		const parsed = parseRemoteTeiConfig(envOf({}));
		expect(parsed.ok).toBe(false);
		if (parsed.ok) return;
		expect(parsed.reason).toBe("disabled");
	});

	test("https plus key parses ok with pins absent until learned", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
		);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.config.url).toBe("https://tei.example.com");
		expect(parsed.config.model).toBeUndefined();
		expect(parsed.config.dim).toBeUndefined();
	});

	test("trailing slashes trim", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com///", SUBSTRATE_TEI_REMOTE_API_KEY: ` ${KEY} ` }),
		);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.config.url).toBe("https://tei.example.com");
	});

	test("http is refused", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "http://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
		);
		expect(parsed.ok).toBe(false);
		if (parsed.ok) return;
		expect(parsed.reason).toBe("refused");
	});

	test("missing key is refused", () => {
		const parsed = parseRemoteTeiConfig(envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com" }));
		expect(parsed.ok).toBe(false);
		if (parsed.ok) return;
		expect(parsed.reason).toBe("refused");
	});

	test("blank key is refused", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: "  " }),
		);
		expect(parsed.ok).toBe(false);
		if (parsed.ok) return;
		expect(parsed.reason).toBe("refused");
	});

	test("unparseable URL is refused", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "not a url", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
		);
		expect(parsed.ok).toBe(false);
		if (parsed.ok) return;
		expect(parsed.reason).toBe("refused");
	});

	for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
		test(`loopback ${host} on 8080 is refused-overlap`, () => {
			const parsed = parseRemoteTeiConfig(
				envOf({ SUBSTRATE_TEI_REMOTE_URL: `https://${host}:8080`, SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
			);
			expect(parsed.ok).toBe(false);
			if (parsed.ok) return;
			expect(parsed.reason).toBe("refused-overlap");
		});
	}

	test("loopback on another port is ok", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://localhost:8081", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
		);
		expect(parsed.ok).toBe(true);
	});

	test("non-loopback on 8080 is ok", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com:8080", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
		);
		expect(parsed.ok).toBe(true);
	});

	test("model and dim pins are kept", () => {
		const parsed = parseRemoteTeiConfig(
			envOf({
				SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com",
				SUBSTRATE_TEI_REMOTE_API_KEY: KEY,
				SUBSTRATE_TEI_REMOTE_MODEL: LIVE_MODEL,
				SUBSTRATE_TEI_REMOTE_DIM: "384",
			}),
		);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.config.model).toBe(LIVE_MODEL);
		expect(parsed.config.dim).toBe(384);
	});

	for (const dim of ["0", "99999", "abc", ""]) {
		test(`unusable dim ${dim === "" ? "(empty)" : dim} is learned later`, () => {
			const parsed = parseRemoteTeiConfig(
				envOf({
					SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com",
					SUBSTRATE_TEI_REMOTE_API_KEY: KEY,
					SUBSTRATE_TEI_REMOTE_DIM: dim,
				}),
			);
			expect(parsed.ok).toBe(true);
			if (!parsed.ok) return;
			expect(parsed.config.dim).toBeUndefined();
		});
	}
});

describe("S2 gate matrix", () => {
	const KEY = "test-key";
	const parsedOk = parseRemoteTeiConfig(
		envOf({ SUBSTRATE_TEI_REMOTE_URL: "https://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
	);
	const refused = parseRemoteTeiConfig(
		envOf({ SUBSTRATE_TEI_REMOTE_URL: "http://tei.example.com", SUBSTRATE_TEI_REMOTE_API_KEY: KEY }),
	);

	test("fixtures parse as expected", () => {
		expect(parsedOk.ok).toBe(true);
		expect(refused.ok).toBe(false);
	});

	for (const gate of ["on", "ON", " On ", "oN"]) {
		test(`gate ${JSON.stringify(gate)} routes remote`, () => {
			if (!parsedOk.ok) return;
			expect(resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: gate }), parsedOk).kind).toBe("remote");
		});
	}

	for (const gate of ["", "off", "true", "1", "yes"]) {
		test(`gate ${JSON.stringify(gate)} stays default`, () => {
			if (!parsedOk.ok) return;
			expect(resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: gate }), parsedOk).kind).toBe("default");
		});
	}

	test("missing gate stays default", () => {
		if (!parsedOk.ok) return;
		expect(resolveEmbedTarget(envOf({}), parsedOk).kind).toBe("default");
	});

	test("gate on with bad config stays default", () => {
		if (refused.ok) return;
		expect(resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: "on" }), refused).kind).toBe("default");
	});

	test("unknown keys are ignored", () => {
		if (!parsedOk.ok) return;
		expect(
			resolveEmbedTarget(envOf({ SUBSTRATE_TEI_REMOTE: "on", SUBSTRATE_TEI_REMOTE_EXTRA: "ignored" }), parsedOk)
				.kind,
		).toBe("remote");
	});
});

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

describe("S3 pool equivalence", () => {
	const base: TeiConfig = {
		url: "https://tei.example.com",
		apiKey: "test-key",
		model: "test-model",
		dim: 4,
		timeoutMs: 10_000,
		batch: 32,
	};
	const texts = ["alpha", "beta gamma", "delta delta delta"];

	test("pool-of-1 matches a single client on vectors, model, dim, info and snapshot", async () => {
		const left = scriptedTei();
		const right = scriptedTei();
		const pool = createRemotePool(base, { size: 1, fetch: left.fetch, env: envOf(GATE_ON) });
		const single = createTeiClient(base, { fetch: right.fetch, sleep: async () => {}, random: () => 0.5 });
		try {
			const poolRes = await pool.embed(texts);
			const singleRes = await single.embed(texts);
			expect(poolRes.ok).toBe(true);
			expect(singleRes.ok).toBe(true);
			if (!poolRes.ok || !singleRes.ok) return;
			expect(vectorsEqual(poolRes.vectors, singleRes.vectors)).toBe(true);
			expect(poolRes.model).toBe(singleRes.model);
			expect(poolRes.dim).toBe(singleRes.dim);

			const poolInfo = await pool.info();
			const singleInfo = await single.info();
			expect(poolInfo.ok).toBe(true);
			expect(singleInfo.ok).toBe(true);
			if (poolInfo.ok && singleInfo.ok) {
				expect(poolInfo.info.modelId).toBe(singleInfo.info.modelId);
				expect(poolInfo.info.maxClientBatchSize).toBe(singleInfo.info.maxClientBatchSize);
			}
			expect(pool.snapshot()).toEqual(single.snapshot());
			expect(pool.size).toBe(1);
		} finally {
			await pool.close();
		}
	});

	test("embed is deterministic across calls", async () => {
		const fixture = scriptedTei();
		const pool = createRemotePool(base, { size: 1, fetch: fixture.fetch, env: envOf(GATE_ON) });
		try {
			const first = await pool.embed(texts);
			const second = await pool.embed(texts);
			expect(first.ok).toBe(true);
			expect(second.ok).toBe(true);
			if (!first.ok || !second.ok) return;
			expect(vectorsEqual(first.vectors, second.vectors)).toBe(true);
		} finally {
			await pool.close();
		}
	});

	test("missing gate throws before any send", () => {
		const fixture = scriptedTei();
		expect(() => createRemotePool(base, { size: 1, fetch: fixture.fetch, env: envOf({}) })).toThrow();
		expect(fixture.calls.length).toBe(0);
	});

	for (const size of [0, 65]) {
		test(`size ${size} throws`, () => {
			expect(() => createRemotePool(base, { size, fetch: scriptedTei().fetch, env: envOf(GATE_ON) })).toThrow();
		});
	}

	test("api key over http throws", () => {
		expect(() =>
			createRemotePool(
				{ ...base, url: "http://tei.example.com" },
				{ size: 1, fetch: scriptedTei().fetch, env: envOf(GATE_ON) },
			),
		).toThrow();
	});

	test("post-close embed is refused without sending", async () => {
		const fixture = scriptedTei();
		const pool = createRemotePool(base, { size: 1, fetch: fixture.fetch, env: envOf(GATE_ON) });
		await pool.close();
		const sentBefore = fixture.calls.length;
		const afterClose = await pool.embed(["alpha"]);
		expect(afterClose.ok).toBe(false);
		expect(fixture.calls.length).toBe(sentBefore);
	});

	test("null config answers not-configured and sends nothing", async () => {
		const fixture = scriptedTei();
		const pool = createRemotePool(null, { size: 1, fetch: fixture.fetch, env: envOf(GATE_ON) });
		try {
			const res = await pool.embed(["alpha"]);
			expect(res.ok).toBe(false);
			if (res.ok) return;
			expect(res.reason).toBe("not-configured");
			expect(fixture.calls.length).toBe(0);
		} finally {
			await pool.close();
		}
	});
});

describe("S4 fault matrix", () => {
	const transient: Array<{ input: unknown; want: RemoteFaultClass }> = [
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
		test(`transient ${want} retries within budget and never writes cache`, () => {
			const fault = classifyRemoteFault(input);
			expect(fault.class).toBe(want);
			expect(fault.disposition).toBe("transient");
			expect(fault.retryable).toBe(true);
			expect(fault.attempts).toBe(4);
			expect(fault.mayCacheWrite).toBe(false);
		});
	}

	const terminal: Array<{ input: unknown; want: RemoteFaultClass }> = [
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
		test(`${want} classifies with the right terminality and never writes cache`, () => {
			const fault = classifyRemoteFault(input);
			expect(fault.class).toBe(want);
			if (want === "timeout") {
				expect(fault.disposition).toBe("transient");
			} else {
				expect(fault.disposition).toBe("terminal");
				expect(fault.retryable).toBe(false);
				expect(fault.attempts).toBe(1);
				expect(isRemoteTeiTerminal(fault)).toBe(true);
			}
			expect(fault.mayCacheWrite).toBe(false);
		});
	}

	test("auth shares the unavailable reason", () => {
		expect(classifyRemoteFault({ status: 401 }).reason).toBe("unavailable");
	});

	test("retry-after parses to ms and raises the retry delay within the cap", () => {
		const paced = classifyRemoteFault({ status: 429, retryAfterMs: 2 });
		expect(paced.retryAfterMs).toBe(2000);
		const delay = remoteTeiRetryDelayMs(paced, 0, 0);
		expect(delay).toBeGreaterThanOrEqual(2000);
		expect(delay).toBeLessThanOrEqual(REMOTE_TEI_BACKOFF_CAP_MS);
	});

	test("terminal retry delay is 0", () => {
		expect(remoteTeiRetryDelayMs(classifyRemoteFault({ reason: "dim-mismatch" }), 0, 0)).toBe(0);
	});

	test("backoff floor is deterministic", () => {
		expect(remoteTeiBackoffMs(0, 0)).toBe(125);
	});

	test("description names class and reason and carries no values", () => {
		const secret = "test-key-secret-value";
		const described = describeRemoteFault(classifyRemoteFault({ status: 401, message: secret }));
		expect(described).toContain("auth");
		expect(described).toContain("unavailable");
		expect(described).not.toContain(secret);
	});
});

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

describe("S5 live parity", () => {
	test("remote-vs-default cosine meets tolerance, or SKIP without env", async () => {
		const live = (process.env.SUBSTRATE_TEI_REMOTE_LIVE ?? "").trim().toLowerCase() === "on";
		const defaultUrl = (process.env.TEI_URL ?? "").trim();
		if (!live || defaultUrl === "") {
			console.log("SKIP S5 live parity (set the live gate with the default and remote endpoints to run it)");
			return;
		}
		const parsed = parseRemoteTeiConfig(process.env);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const remote = remoteToTeiConfig(parsed.config);
		const fallback = teiFromEnv(process.env);
		expect(fallback).not.toBeNull();
		if (fallback === null) return;

		const timeoutMs = 20_000;
		const auth = (apiKey: string | undefined): Record<string, string> =>
			apiKey === undefined || apiKey === "" ? {} : { authorization: `Bearer ${apiKey}` };
		const infoOf = async (url: string, apiKey: string | undefined): Promise<{ ok: true; model: string } | { ok: false; note: string }> => {
			try {
				const res = await fetch(`${url}/info`, { headers: { ...auth(apiKey) }, signal: AbortSignal.timeout(timeoutMs) });
				if (!res.ok) return { ok: false, note: "status" };
				const body: unknown = await res.json();
				const model: unknown = body !== null && typeof body === "object" ? Reflect.get(body, "model_id") : null;
				return typeof model === "string" && model !== "" ? { ok: true, model } : { ok: false, note: "no model_id" };
			} catch {
				return { ok: false, note: "unreachable" };
			}
		};
		const embedOf = async (url: string, apiKey: string | undefined, texts: readonly string[]): Promise<number[][] | null> => {
			try {
				const res = await fetch(`${url}/embed`, {
					method: "POST",
					headers: { "content-type": "application/json", ...auth(apiKey) },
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

		const defaultInfo = await infoOf(fallback.url, fallback.apiKey);
		const remoteInfo = await infoOf(remote.url, remote.apiKey);
		expect(defaultInfo.ok).toBe(true);
		expect(remoteInfo.ok).toBe(true);
		if (!defaultInfo.ok || !remoteInfo.ok) return;
		expect(defaultInfo.model).toBe(LIVE_MODEL);
		expect(remoteInfo.model).toBe(LIVE_MODEL);

		const defaultVecs = await embedOf(fallback.url, fallback.apiKey, LIVE_CORPUS);
		const remoteVecs = await embedOf(remote.url, remote.apiKey, LIVE_CORPUS);
		expect(defaultVecs).not.toBeNull();
		expect(remoteVecs).not.toBeNull();
		if (defaultVecs === null || remoteVecs === null) return;
		expect(defaultVecs.length).toBe(LIVE_CORPUS.length);
		expect(remoteVecs.length).toBe(LIVE_CORPUS.length);
		expect(defaultVecs.every((v) => v.length === LIVE_DIM)).toBe(true);
		expect(remoteVecs.every((v) => v.length === LIVE_DIM)).toBe(true);
		const sims = defaultVecs.map((v, i) => {
			const other = remoteVecs[i];
			return other === undefined ? 0 : cosine(v, other);
		});
		expect(Math.min(...sims)).toBeGreaterThanOrEqual(LIVE_TOLERANCE);
	});
});
