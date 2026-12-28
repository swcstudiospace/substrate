/**
 * The dual-plane embedding router (SB-2, SPE-45245): scripted fake
 * plane clients and a fake clock. The assertions are about the stated
 * selection policy: who was asked, who served, what the answer was
 * stamped with, and how the health state moved.
 */
import { describe, expect, test } from "bun:test";
import { createEmbedRouter, EMBED_PLANE_HEALTH_TTL_MS, EMBED_SPILLOVER_DEFAULTS, type EmbedRouterMember } from "./embed-router.ts";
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

	test("probe asks every member at once, so an unreachable standby costs one deadline, not two", async () => {
		const local = fakePlane();
		const tailnet = fakePlane();
		const primary = Promise.withResolvers<Verdict>();
		const standby = Promise.withResolvers<Verdict>();
		const asked: string[] = [];
		local.client = {
			...local.client,
			probe: () => {
				asked.push("local");
				return primary.promise;
			},
		};
		tailnet.client = {
			...tailnet.client,
			probe: () => {
				asked.push("tailnet");
				return standby.promise;
			},
		};
		const router = routerOf(local, tailnet);
		const answer = router.probe();
		expect(asked).toEqual(["local", "tailnet"]);
		primary.resolve({ ok: true });
		standby.resolve({ ok: false, reason: "timeout" });
		expect(await answer).toEqual({ ok: true });
		expect(router.planesSnapshot()[1]).toMatchObject({ state: "down", reason: "timeout" });
	});

	test("probe waits past a failed primary for a slower ok standby", async () => {
		const local = fakePlane();
		local.setProbe({ ok: false, reason: "unavailable" });
		const tailnet = fakePlane();
		const standby = Promise.withResolvers<Verdict>();
		tailnet.client = { ...tailnet.client, probe: () => standby.promise };
		const router = routerOf(local, tailnet);
		const answer = router.probe();
		standby.resolve({ ok: true });
		expect(await answer).toEqual({ ok: true });
		expect(router.planesSnapshot()[0]).toMatchObject({ state: "down", reason: "unavailable" });
		expect(router.planesSnapshot()[1]).toMatchObject({ state: "up" });
	});

	test("probe with every plane down answers the first member's reason even when it settles last", async () => {
		const local = fakePlane();
		const primary = Promise.withResolvers<Verdict>();
		local.client = { ...local.client, probe: () => primary.promise };
		const tailnet = fakePlane();
		tailnet.setProbe({ ok: false, reason: "unavailable" });
		const answer = routerOf(local, tailnet).probe();
		primary.resolve({ ok: false, reason: "timeout" });
		expect(await answer).toEqual({ ok: false, reason: "timeout" });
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

describe("router economics (SB-9)", () => {
	test("stats count attempts, serves, failures by reason and fall-overs; the ring gives percentiles", async () => {
		let nowMs = 1_000_000;
		const local = fakePlane();
		const tailnet = fakePlane();
		let localCalls = 0;
		local.setEmbed((texts) => {
			localCalls += 1;
			if (localCalls === 1) {
				nowMs += 40;
				return { ok: true, vectors: texts.map(() => new Float32Array(4)), model: "test-model", dim: 4 };
			}
			return { ok: false, reason: "unavailable" };
		});
		tailnet.setEmbed((texts) => {
			nowMs += 300;
			return { ok: true, vectors: texts.map(() => new Float32Array(4)), model: "test-model", dim: 4 };
		});
		const router = createEmbedRouter({
			members: [
				{ plane: "local", client: local.client },
				{ plane: "tailnet", client: tailnet.client },
			],
			now: () => nowMs,
		});

		await router.embed(["a"]);
		const second = await router.embed(["b"]);
		expect(second.ok ? second.plane : null).toBe("tailnet");

		const localStats = router.planesSnapshot().find((entry) => entry.plane === "local")?.stats;
		expect(localStats?.attempts).toBe(2);
		expect(localStats?.served).toBe(1);
		expect(localStats?.failures).toBe(1);
		expect(localStats?.failuresByReason).toEqual({ unavailable: 1 });
		expect(localStats?.latencyP50Ms).toBe(40);
		expect(localStats?.interactiveP95Ms).toBe(40);

		const tailnetStats = router.planesSnapshot().find((entry) => entry.plane === "tailnet")?.stats;
		expect(tailnetStats?.attempts).toBe(1);
		expect(tailnetStats?.served).toBe(1);
		expect(tailnetStats?.falloversServed).toBe(1);
		expect(tailnetStats?.latencyP95Ms).toBe(300);
	});

	test("a request-level refusal is counted on its plane and never falls over", async () => {
		const local = fakePlane();
		const tailnet = fakePlane();
		local.setEmbed(fail("input-refused"));
		const router = routerOf(local, tailnet);
		const result = await router.embed(["x"]);
		expect(result.ok).toBe(false);
		expect(tailnet.embedCalls).toBe(0);
		const stats = router.planesSnapshot().find((entry) => entry.plane === "local")?.stats;
		expect(stats?.failuresByReason).toEqual({ "input-refused": 1 });
		expect(stats?.served).toBe(0);
		expect(stats?.latencyP95Ms).toBeNull();
	});
});

describe("spillover (SB-9.2)", () => {
	function contendedRouter(interactiveMs: number, withPolicy: boolean) {
		let nowMs = 1_000_000;
		const local = fakePlane();
		const tailnet = fakePlane();
		local.setEmbed((texts) => {
			nowMs += texts.length <= 4 ? interactiveMs : 23 * texts.length;
			return { ok: true, vectors: texts.map(() => new Float32Array(4)), model: "test-model", dim: 4 };
		});
		tailnet.setEmbed((texts) => {
			nowMs += 285 + 23 * texts.length;
			return { ok: true, vectors: texts.map(() => new Float32Array(4)), model: "test-model", dim: 4 };
		});
		const router = createEmbedRouter({
			members: [
				{ plane: "local", client: local.client },
				{ plane: "tailnet", client: tailnet.client },
			],
			now: () => nowMs,
			...(withPolicy ? { spillover: EMBED_SPILLOVER_DEFAULTS } : {}),
		});
		return { router, local, tailnet };
	}

	const bulk = Array.from({ length: 32 }, (_, i) => `text ${i}`);

	test("a bulk batch spills to the tailnet plane when the local plane is contended", async () => {
		const { router, tailnet } = contendedRouter(200, true);
		for (let i = 0; i < 6; i++) await router.embed(["one"]);
		const result = await router.embed(bulk);
		expect(result.ok ? result.plane : null).toBe("tailnet");
		expect(tailnet.embedCalls).toBe(1);
	});

	test("a bulk batch stays local while the local plane is calm, and a small batch never spills", async () => {
		const calm = contendedRouter(30, true);
		for (let i = 0; i < 6; i++) await calm.router.embed(["one"]);
		const calmBulk = await calm.router.embed(bulk);
		expect(calmBulk.ok ? calmBulk.plane : null).toBe("local");
		expect(calm.tailnet.embedCalls).toBe(0);

		const contended = contendedRouter(200, true);
		for (let i = 0; i < 6; i++) await contended.router.embed(["one"]);
		const smallBatch = await contended.router.embed(["a", "b", "c", "d", "e", "f", "g", "h"]);
		expect(smallBatch.ok ? smallBatch.plane : null).toBe("local");
	});

	test("no interactive samples means no spill, and without the policy nothing spills", async () => {
		const fresh = contendedRouter(200, true);
		const freshBulk = await fresh.router.embed(bulk);
		expect(freshBulk.ok ? freshBulk.plane : null).toBe("local");

		const noPolicy = contendedRouter(200, false);
		for (let i = 0; i < 6; i++) await noPolicy.router.embed(["one"]);
		const noPolicyBulk = await noPolicy.router.embed(bulk);
		expect(noPolicyBulk.ok ? noPolicyBulk.plane : null).toBe("local");
		expect(noPolicy.tailnet.embedCalls).toBe(0);
	});
});

describe("B8: probe-first gating (F13 analogue)", () => {
	test("a definitive probe negative on a never-seen plane skips its embed and falls over", async () => {
		const local = fakePlane();
		local.setProbe({ ok: false, reason: "unavailable" });
		const tailnet = fakePlane();
		const router = routerOf(local, tailnet);
		const answer = await router.embed(["a"]);
		expect(answer).toMatchObject({ ok: true, plane: "tailnet" });
		expect(local.probeCalls).toBe(1);
		expect(local.embedCalls).toBe(0);
		const snap = router.planesSnapshot().find((row) => row.plane === "local");
		expect(snap?.state).toBe("down");
		expect(snap?.stats.failures).toBe(1);
	});

	test("a positive probe proceeds to embed; a known-up plane is not re-probed", async () => {
		const local = fakePlane();
		const router = routerOf(local, null);
		await router.embed(["a"]);
		expect(local.probeCalls).toBe(1);
		await router.embed(["b"]);
		expect(local.probeCalls).toBe(1);
		expect(local.embedCalls).toBe(2);
	});

	test("single plane, probe negative: the probe reason is the answer, no embed attempted", async () => {
		const local = fakePlane();
		local.setProbe({ ok: false, reason: "timeout" });
		const router = routerOf(local, null);
		const answer = await router.embed(["a"]);
		expect(answer).toEqual({ ok: false, reason: "timeout" });
		expect(local.embedCalls).toBe(0);
	});
});
