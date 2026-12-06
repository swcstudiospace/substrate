/**
 * The dual-plane kill-proof (SB-2, SPE-45247): the mechanism proof for
 * the done-when, over real loopback HTTP servers and the real client,
 * router and service. One server is TEI-shaped (the local plane); the
 * other is standby-shaped — bearer-gated `/health`, `/info` and
 * `/embed`, the EmbedStandby contract — standing in for the tailnet
 * plane. Killing either server must leave the reach answering, marked
 * with the surviving plane; a standby naming the wrong model or
 * answering the wrong width must be excluded, never served.
 *
 * The live half of the proof — the same kills against the real Mac
 * standby — waits on the owner provisioning the tailnet URL and key
 * into the server env (the carried HITL item on SPE-45215); this file
 * proves the mechanism, not the deployment.
 */
import { describe, expect, test } from "bun:test";
import { createEmbeddingService, type EmbeddingService } from "./embed.ts";
import { createEmbedRouter } from "./embed-router.ts";
import { createTeiClient, type TeiClient } from "./planes/tei.ts";
import { tailnetToTeiConfig } from "./tailnet-tei-config.ts";
import { defined } from "./test-support.ts";

const MODEL = "proof-model";
const DIM = 4;
const KEY = "proof-key";

interface ProofServer {
	url: string;
	stop(): void;
}

/** A TEI-shaped server; the standby variant demands the bearer <redacted> on every route. */
function proofServer(options: { model?: string; dim?: number; bearer?: string } = {}): ProofServer {
	const model = options.model ?? MODEL;
	const dim = options.dim ?? DIM;
	const server = Bun.serve({
		port: 0,
		fetch(req) {
			if (options.bearer !== undefined && req.headers.get("authorization") !== `Bearer ${options.bearer}`) {
				return Response.json({ error: "unauthorized" }, { status: 401 });
			}
			const path = new URL(req.url).pathname;
			if (path === "/health") return new Response("", { status: 200 });
			if (path === "/info") return Response.json({ model_id: model, max_input_length: 512, max_client_batch_size: 64 });
			if (path === "/embed") {
				return req.json().then((body: unknown) => {
					const raw = body !== null && typeof body === "object" && "inputs" in body ? (body as { inputs?: unknown }).inputs : undefined;
					const inputs = Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string") : [];
					return Response.json(inputs.map((text) => Array.from({ length: dim }, (_, index) => (text.length + index) / 7)));
				});
			}
			return new Response("", { status: 404 });
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}`,
		stop: () => server.stop(true),
	};
}

/** A proof client with the retry backoff slept away: a killed server answers at once. */
function proofClient(url: string, pins: { model?: string; dim?: number } = {}): TeiClient {
	return createTeiClient(
		{ url, timeoutMs: 2_000, batch: 32, ...(pins.model ? { model: pins.model } : {}), ...(pins.dim ? { dim: pins.dim } : {}) },
		{ sleep: async () => {}, random: () => 0 },
	);
}

function dualService(local: ProofServer, standby: ProofServer): { service: EmbeddingService; router: ReturnType<typeof createEmbedRouter> } {
	const localClient = proofClient(local.url, { model: MODEL, dim: DIM });
	// The tailnet client is built exactly as the service builds it: the
	// parsed tailnet config through the verdict's pin chain.
	const tailnetConfig = tailnetToTeiConfig({ url: standby.url, apiKey: KEY }, { model: MODEL, dim: DIM });
	const tailnet = createTeiClient(tailnetConfig, { sleep: async () => {}, random: () => 0 });
	const router = createEmbedRouter({
		members: [
			{ plane: "local", client: localClient },
			{ plane: "tailnet", client: tailnet },
		],
	});
	return { service: createEmbeddingService({ client: router, cache: null, cacheEnabled: false, ttlS: 60 }), router };
}

describe("the kill-proof: an outage on either plane leaves the reach answering, marked, on the other", () => {
	test("both planes up: local serves and the answer is marked local", async () => {
		const local = proofServer();
		const standby = proofServer({ bearer: KEY });
		try {
			const { service } = dualService(local, standby);
			const answer = await service.embed(["alpha"]);
			expect(answer.ok && answer.plane).toBe("local");
			expect(answer.ok && defined(answer.vectors[0]).length).toBe(DIM);
		} finally {
			local.stop();
			standby.stop();
		}
	});

	test("local killed: the tailnet plane serves, marked tailnet", async () => {
		const local = proofServer();
		const standby = proofServer({ bearer: KEY });
		try {
			const { service } = dualService(local, standby);
			expect((await service.embed(["alpha"])).ok).toBe(true);
			local.stop();
			const answer = await service.embed(["beta"]);
			expect(answer.ok && answer.plane).toBe("tailnet");
			expect(answer.ok && defined(answer.vectors[0]).length).toBe(DIM);
		} finally {
			standby.stop();
		}
	});

	test("tailnet killed, then local killed: no stale success — the reach fails rather than inventing an answer", async () => {
		const local = proofServer();
		const standby = proofServer({ bearer: KEY });
		const { service } = dualService(local, standby);
		expect((await service.embed(["alpha"])).ok).toBe(true);
		standby.stop();
		const stillLocal = await service.embed(["beta"]);
		expect(stillLocal.ok && stillLocal.plane).toBe("local");
		local.stop();
		const answer = await service.embed(["gamma"]);
		expect(answer.ok).toBe(false);
	});

	test("a standby without the bearer <redacted> is refused by its own gate and never serves", async () => {
		const local = proofServer();
		const standby = proofServer({ bearer: "a-different-key" });
		try {
			const { service, router } = dualService(local, standby);
			local.stop();
			const answer = await service.embed(["alpha"]);
			expect(answer.ok).toBe(false);
			expect(router.planesSnapshot().find((entry) => entry.plane === "tailnet")?.state).toBe("down");
		} finally {
			standby.stop();
		}
	});
});

describe("the dimension verdict, enforced: a drifting standby is excluded, never mixed in", () => {
	test("a standby naming another model is excluded at probe; with local down it still does not serve", async () => {
		const local = proofServer();
		const standby = proofServer({ bearer: KEY, model: "another-model" });
		try {
			const { service, router } = dualService(local, standby);
			await router.probe();
			const tailnet = router.planesSnapshot().find((entry) => entry.plane === "tailnet");
			expect(tailnet).toMatchObject({ state: "down", reason: "model-mismatch" });
			local.stop();
			const answer = await service.embed(["alpha"]);
			expect(answer.ok).toBe(false);
		} finally {
			standby.stop();
		}
	});

	test("a standby answering another width goes down dim-mismatch and its vectors are never served", async () => {
		const local = proofServer();
		const standby = proofServer({ bearer: KEY, dim: DIM + 1 });
		try {
			const { service, router } = dualService(local, standby);
			local.stop();
			const answer = await service.embed(["alpha"]);
			expect(answer.ok).toBe(false);
			const tailnet = router.planesSnapshot().find((entry) => entry.plane === "tailnet");
			expect(tailnet).toMatchObject({ state: "down", reason: "dim-mismatch" });
		} finally {
			standby.stop();
		}
	});
});
