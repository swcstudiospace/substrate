/**
 * The dual-plane embedding router (SB-2, SPE-45245): scripted fake
 * plane clients and a fake clock. The assertions are about the stated
 * selection policy: who was asked, who served, what the answer was
 * stamped with, and how the health state moved.
 */
import { describe, expect, test } from "bun:test";
import { createEmbedRouter, EMBED_PLANE_HEALTH_TTL_MS, type EmbedRouterMember } from "./embed-router.ts";
import type { TeiClient, TeiEmbedResult, TeiInfoResult, TeiReason } from "./planes/tei.ts";

type EmbedScript = (texts: readonly string[]) => TeiEmbedResult | Promise<TeiEmbedResult>;
type Verdict = { ok: true } | { ok: false; reason: TeiReason };

interface FakePlane {
	client: TeiClient;
	embedCalls: number;
	probeCalls: number;
	setEmbed(script: EmbedScript): void;
	setProbe(verdict: Verdict): void;
}

function okAnswer(model: string, dim: number): EmbedScript {
	return (texts) => ({ ok: true, vectors: texts.map(() => new Float32Array(dim)), model, dim });
}

function fakePlane(options: { configured?: boolean; model?: string; dim?: number } = {}): FakePlane {
	const model = options.model ?? "test-model";
	const dim = options.dim ?? 4;
	let embedScript: EmbedScript = okAnswer(model, dim);
	let probeVerdict: Verdict = { ok: true };
	const plane: FakePlane = {
		embedCalls: 0,
		probeCalls: 0,
		setEmbed(script) {
			embedScript = script;
		},
		setProbe(verdict) {
			probeVerdict = verdict;
		},
		client: {
			configured: options.configured ?? true,
			embed: async (texts) => {
				plane.embedCalls += 1;
				return embedScript(texts);
			},
			info: async (): Promise<TeiInfoResult> => ({ ok: true, info: { modelId: model, maxInputLength: null, maxClientBatchSize: null } }),
			health: async () => ({ ok: true, latencyMs: 3 }),
			probe: async () => {
				plane.probeCalls += 1;
				return probeVerdict;
			},
			snapshot: () => ({ model, observedModel: model, modelSource: "pinned", dim, lastLatencyMs: 3 }),
		},
	};
	return plane;
}

function fail(reason: TeiReason): EmbedScript {
	return () => ({ ok: false, reason });
}

function routerOf(local: FakePlane, tailnet: FakePlane | null, now: () => number = () => 1_000_000) {
	const members: EmbedRouterMember[] = [{ plane: "local", client: local.client }];
	if (tailnet !== null) members.push({ plane: "tailnet", client: tailnet.client });
	return createEmbedRouter({ members, now });
}

describe("createEmbedRouter construction", () => {
	test("no members and duplicate planes are programming errors", () => {
		expect(() => createEmbedRouter({ members: [] })).toThrow(RangeError);
		const plane = fakePlane();
		expect(() =>
			createEmbedRouter({
				members: [
					{ plane: "local", client: plane.client },
					{ plane: "local", client: plane.client },
				],
			}),
		).toThrow(RangeError);
	});
});

describe("selection: preference and fall-over", () => {
	test("both planes healthy: local serves, tailnet is never asked, the answer is stamped local", async () => {
		const local = fakePlane();
		const tailnet = fakePlane();
		const router = routerOf(local, tailnet);
		const answer = await router.embed(["a", "b"]);
		expect(answer).toMatchObject({ ok: true, plane: "local" });
		expect(local.embedCalls).toBe(1);
		expect(tailnet.embedCalls).toBe(0);
	});

	test("a plane-level failure falls over: tailnet serves, stamped, and local is marked down with the reason", async () => {
		const local = fakePlane();
		local.setEmbed(fail("unavailable"));
		const tailnet = fakePlane();
		const router = routerOf(local, tailnet);
		const answer = await router.embed(["a"]);
		expect(answer).toMatchObject({ ok: true, plane: "tailnet" });
		const planes = router.planesSnapshot();
		expect(planes.find((entry) => entry.plane === "local")).toMatchObject({ state: "down", reason: "unavailable" });
		expect(planes.find((entry) => entry.plane === "tailnet")).toMatchObject({ state: "up", reason: null });
	});

	test("every plane-level reason falls over, model and dimension drift included", async () => {
		for (const reason of ["timeout", "breaker-open", "not-configured", "model-mismatch", "dim-mismatch"] as TeiReason[]) {
			const local = fakePlane();
			local.setEmbed(fail(reason));
			const tailnet = fakePlane();
			const answer = await routerOf(local, tailnet).embed(["a"]);
			expect(answer).toMatchObject({ ok: true, plane: "tailnet" });
			expect(tailnet.embedCalls).toBe(1);
		}
	});

	test("request-level refusals never fall over and never mark the plane down", async () => {
		for (const reason of ["input-refused", "bad-response"] as TeiReason[]) {
			const local = fakePlane();
			local.setEmbed(fail(reason));
			const tailnet = fakePlane();
			const router = routerOf(local, tailnet);
			expect(await router.embed(["a"])).toEqual({ ok: false, reason });
			expect(tailnet.embedCalls).toBe(0);
			expect(router.planesSnapshot().find((entry) => entry.plane === "local")?.state).toBe("unknown");
		}
	});

	test("when every candidate fails, the answer is the first attempted plane's failure", async () => {
		const local = fakePlane();
		local.setEmbed(fail("timeout"));
		const tailnet = fakePlane();
		tailnet.setEmbed(fail("unavailable"));
		expect(await routerOf(local, tailnet).embed(["a"])).toEqual({ ok: false, reason: "timeout" });
	});
});

describe("selection: the down window", () => {
	test("a down plane is skipped inside its window and retried after it", async () => {
		let nowMs = 1_000_000;
		const local = fakePlane();
		local.setEmbed(fail("unavailable"));
		const tailnet = fakePlane();
		const router = routerOf(local, tailnet, () => nowMs);
		await router.embed(["a"]);
		expect(local.embedCalls).toBe(1);
		await router.embed(["a"]);
		expect(local.embedCalls).toBe(1);
		expect(tailnet.embedCalls).toBe(2);
		nowMs += EMBED_PLANE_HEALTH_TTL_MS + 1;
		local.setEmbed(okAnswer("test-model", 4));
		const answer = await router.embed(["a"]);
		expect(answer).toMatchObject({ ok: true, plane: "local" });
		expect(local.embedCalls).toBe(2);
	});

	test("when every configured plane is inside its down window, preference order is attempted anyway", async () => {
		const nowMs = 1_000_000;
		const local = fakePlane();
		local.setEmbed(fail("unavailable"));
		const tailnet = fakePlane();
		tailnet.setEmbed(fail("unavailable"));
		const router = routerOf(local, tailnet, () => nowMs);
		await router.embed(["a"]);
		expect(local.embedCalls).toBe(1);
		expect(tailnet.embedCalls).toBe(1);
		local.setEmbed(okAnswer("test-model", 4));
		const answer = await router.embed(["a"]);
		expect(answer).toMatchObject({ ok: true, plane: "local" });
		expect(local.embedCalls).toBe(2);
	});
});

describe("a single member and an unconfigured door", () => {
	test("a single-member router delegates and stamps its plane", async () => {
		const local = fakePlane();
		const router = routerOf(local, null);
		expect(await router.embed(["a"])).toMatchObject({ ok: true, plane: "local" });
		expect(router.configured).toBe(true);
		expect(router.snapshot().model).toBe("test-model");
		expect(router.planesSnapshot()).toHaveLength(1);
	});

	test("nothing configured: the door answers not-configured, as the bare client did", async () => {
		const local = fakePlane({ configured: false });
		local.setEmbed(fail("not-configured"));
		const router = routerOf(local, null);
		expect(router.configured).toBe(false);
		expect(await router.embed(["a"])).toEqual({ ok: false, reason: "not-configured" });
	});
});

describe("probe and the read surfaces", () => {
	test("probe fans out to every configured plane, refreshes health from each verdict, and is ok when any plane is", async () => {
		const local = fakePlane();
		local.setProbe({ ok: false, reason: "unavailable" });
		const tailnet = fakePlane();
		const router = routerOf(local, tailnet);
		expect(await router.probe()).toEqual({ ok: true });
		expect(local.probeCalls).toBe(1);
		expect(tailnet.probeCalls).toBe(1);
		const planes = router.planesSnapshot();
		expect(planes.find((entry) => entry.plane === "local")).toMatchObject({ state: "down", reason: "unavailable" });
		expect(planes.find((entry) => entry.plane === "tailnet")).toMatchObject({ state: "up" });
	});

	test("probe with every plane down answers the first plane's reason", async () => {
		const local = fakePlane();
		local.setProbe({ ok: false, reason: "timeout" });
		const tailnet = fakePlane();
		tailnet.setProbe({ ok: false, reason: "unavailable" });
		expect(await routerOf(local, tailnet).probe()).toEqual({ ok: false, reason: "timeout" });
	});

	test("info falls over on a plane-level failure and answers from the peer", async () => {
		const local = fakePlane();
		local.client = {
			...local.client,
			info: async (): Promise<TeiInfoResult> => ({ ok: false, reason: "unavailable" }),
		};
		const tailnet = fakePlane({ model: "peer-model" });
		const router = routerOf(local, tailnet);
		const answer = await router.info();
		expect(answer.ok && answer.info.modelId).toBe("peer-model");
	});
});
