/**
 * The TEI probe against a recording fake fetch. No live I/O: the fake is the
 * only fetch the probe ever sees, so the wire contract (method, path, batch
 * size) and the degraded/ok verdicts are asserted without a service.
 */
import { describe, expect, test } from "bun:test";
import { TEI_PROBE_BATCH, TEI_PROBE_DIM, probeTei, type TeiProbeFetch } from "./tei-probe.ts";

const BASE = "http://tei.test:8080";

interface RecordedCall {
	method: string;
	path: string;
	body: unknown;
}

interface FakeOptions {
	healthStatus?: number;
	embedStatus?: number;
	dim?: number;
	nativeShape?: boolean;
	fail?: boolean;
}

function vector(dim: number): number[] {
	return Array.from({ length: dim }, (_, index) => index / dim);
}

function fakeFetch(options: FakeOptions = {}) {
	const calls: RecordedCall[] = [];
	const fetchImpl: TeiProbeFetch = async (input, init) => {
		const url = new URL(input);
		const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		calls.push({ method: init?.method ?? "GET", path: url.pathname, body });
		if (options.fail) throw new Error("connection refused");
		if (url.pathname === "/health") return new Response("", { status: options.healthStatus ?? 200 });
		if (url.pathname === "/v1/embeddings") {
			const inputs =
				body !== null && typeof body === "object" && "input" in body && Array.isArray(body.input) ? body.input : [];
			const dim = options.dim ?? TEI_PROBE_DIM;
			const vectors = inputs.map(() => vector(dim));
			return options.nativeShape
				? Response.json(vectors, { status: options.embedStatus ?? 200 })
				: Response.json({ data: vectors.map((embedding) => ({ embedding })) }, { status: options.embedStatus ?? 200 });
		}
		return new Response("", { status: 404 });
	};
	return { fetchImpl, calls };
}

describe("probeTei", () => {
	test("a hung endpoint settles as unreachable within the deadline and never hangs the probe", async () => {
		const hung: TeiProbeFetch = (_input, init) => {
			const { promise, reject } = Promise.withResolvers<Response>();
			init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
			return promise;
		};
		const result = await probeTei(BASE, hung, 20);
		expect(result).toEqual({ state: "degraded", reason: "unreachable", healthStatus: null, dim: null, batch: 0 });
	});

	test("ok: 200 health and 384-dim first vector at batch 32", async () => {
		const fake = fakeFetch();
		const result = await probeTei(BASE, fake.fetchImpl);
		expect(result).toEqual({ state: "ok", reason: "ok", healthStatus: 200, dim: TEI_PROBE_DIM, batch: TEI_PROBE_BATCH });
		expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual(["GET /health", "POST /v1/embeddings"]);
		const body = fake.calls[1]?.body;
		expect(body !== null && typeof body === "object" && "input" in body && Array.isArray(body.input) ? body.input.length : -1).toBe(
			TEI_PROBE_BATCH,
		);
	});

	test("ok: reads TEI's native array response shape too", async () => {
		const fake = fakeFetch({ nativeShape: true });
		const result = await probeTei(BASE, fake.fetchImpl);
		expect(result.state).toBe("ok");
		expect(result.dim).toBe(TEI_PROBE_DIM);
	});

	test("degraded (not error) on non-200 health, and does not call embeddings", async () => {
		const fake = fakeFetch({ healthStatus: 503 });
		const result = await probeTei(BASE, fake.fetchImpl);
		expect(result.state).toBe("degraded");
		expect(result).not.toBe("error");
		expect(result.reason).toBe("health-not-200");
		expect(result.healthStatus).toBe(503);
		expect(result.dim).toBeNull();
		expect(fake.calls).toHaveLength(1);
		expect(fake.calls[0]?.path).toBe("/health");
	});

	test("degraded on wrong dimension", async () => {
		const fake = fakeFetch({ dim: 768 });
		const result = await probeTei(BASE, fake.fetchImpl);
		expect(result.state).toBe("degraded");
		expect(result.reason).toBe("wrong-dim");
		expect(result.dim).toBe(768);
		expect(result.batch).toBe(TEI_PROBE_BATCH);
	});

	test("degraded on non-200 embeddings", async () => {
		const fake = fakeFetch({ embedStatus: 500 });
		const result = await probeTei(BASE, fake.fetchImpl);
		expect(result.state).toBe("degraded");
		expect(result.reason).toBe("embed-not-200");
		expect(result.healthStatus).toBe(200);
	});

	test("degraded (not thrown) when the service is unreachable", async () => {
		const fake = fakeFetch({ fail: true });
		const result = await probeTei(BASE, fake.fetchImpl);
		expect(result.state).toBe("degraded");
		expect(result.reason).toBe("unreachable");
		expect(result.healthStatus).toBeNull();
	});

	test("exactly one probe per call: one health and one embeddings request", async () => {
		const fake = fakeFetch();
		await probeTei(BASE, fake.fetchImpl);
		expect(fake.calls.filter((call) => call.path === "/health")).toHaveLength(1);
		expect(fake.calls.filter((call) => call.path === "/v1/embeddings")).toHaveLength(1);
		expect(fake.calls).toHaveLength(2);
	});
});
