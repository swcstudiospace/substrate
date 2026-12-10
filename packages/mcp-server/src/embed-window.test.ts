/**
 * The SB-9 measurement window, harness leg: scripted planes at the
 * window's measured characteristics, driven through the real router
 * (`.planning/fsm-loop-contract/phases/SB-9/measurement-window.md`).
 *
 * The latency model is the window's, not invented: local ~23 ms per
 * text plus overhead (live p50 for a single was 31.4 ms); tailnet a
 * fixed 285 ms round trip (SB-2's 263-295 ms) plus the same compute
 * — the conservative case, since the Mac's per-text compute is
 * unmeasured. A shared fake clock stands in for wall time, so the
 * percentiles the router reports are the model's exactly.
 *
 * The phases pin what the policy and the breaker verdict rest on:
 * local-first while healthy, the contention spill and its bounded
 * cost, complete fall-over in an outage, and the isolation — a down
 * tailnet plane is never attempted while the local plane serves.
 */
import { describe, expect, test } from "bun:test";
import { createEmbedRouter, EMBED_SPILLOVER_DEFAULTS, type EmbedRouter } from "./embed-router.ts";
import type { TeiClient, TeiEmbedResult, TeiReason } from "./planes/tei.ts";

const PER_TEXT_MS = 23;
const OVERHEAD_MS = 8;
const TAILNET_RTT_MS = 285;

interface WindowPlane {
	client: TeiClient;
	attempts: number;
	setMode(mode: "up" | "down" | "contended"): void;
}

function windowPlane(clock: { nowMs: number }, base: number): WindowPlane {
	let mode: "up" | "down" | "contended" = "up";
	const plane: WindowPlane = {
		attempts: 0,
		setMode(next) {
			mode = next;
		},
		client: {
			configured: true,
			embed: async (texts): Promise<TeiEmbedResult> => {
				plane.attempts += 1;
				if (mode === "down") return { ok: false, reason: "unavailable" as TeiReason };
				const interactive = texts.length <= 4;
				clock.nowMs += mode === "contended" && interactive ? 200 : base + PER_TEXT_MS * texts.length;
				return { ok: true, vectors: texts.map(() => new Float32Array(4)), model: "window-model", dim: 4 };
			},
			info: async () => ({ ok: true, info: { modelId: "window-model", maxInputLength: null, maxClientBatchSize: null } }),
			health: async () => ({ ok: true, latencyMs: base }),
			probe: async () => (mode === "down" ? { ok: false, reason: "unavailable" as TeiReason } : { ok: true as const }),
			snapshot: () => ({ model: "window-model", observedModel: "window-model", modelSource: "pinned" as const, dim: 4, lastLatencyMs: base }),
		},
	};
	return plane;
}

function windowRouter(clock: { nowMs: number }): { router: EmbedRouter; local: WindowPlane; tailnet: WindowPlane } {
	const local = windowPlane(clock, OVERHEAD_MS);
	const tailnet = windowPlane(clock, TAILNET_RTT_MS);
	const router = createEmbedRouter({
		members: [
			{ plane: "local", client: local.client },
			{ plane: "tailnet", client: tailnet.client },
		],
		now: () => clock.nowMs,
		spillover: EMBED_SPILLOVER_DEFAULTS,
	});
	return { router, local, tailnet };
}

const singles = (n: number): string[][] => Array.from({ length: n }, () => ["one text"]);
const bulk = Array.from({ length: 32 }, (_, i) => `bulk ${i}`);

describe("the SB-9 measurement window (harness leg)", () => {
	test("healthy: local serves everything, and the model's single matches the live p50", async () => {
		const clock = { nowMs: 0 };
		const { router, local, tailnet } = windowRouter(clock);
		for (const texts of singles(40)) await router.embed(texts);
		for (let i = 0; i < 4; i++) await router.embed(bulk);
		const localStats = router.planesSnapshot().find((entry) => entry.plane === "local")?.stats;
		expect(localStats?.served).toBe(44);
		expect(localStats?.latencyP50Ms).toBe(OVERHEAD_MS + PER_TEXT_MS);
		expect(tailnet.attempts).toBe(0);
		expect(local.attempts).toBe(44);
	});

	test("contention: the bulk spill happens, and its cost is the bounded RTT the policy declares", async () => {
		const clock = { nowMs: 0 };
		const { router, local, tailnet } = windowRouter(clock);
		local.setMode("contended");
		for (const texts of singles(6)) await router.embed(texts);
		const before = clock.nowMs;
		const result = await router.embed(bulk);
		const spilledLatency = clock.nowMs - before;
		expect(result.ok ? result.plane : null).toBe("tailnet");
		expect(spilledLatency).toBe(TAILNET_RTT_MS + PER_TEXT_MS * 32);
		// The local price of the same job, from the window's model.
		expect(spilledLatency - (OVERHEAD_MS + PER_TEXT_MS * 32)).toBe(TAILNET_RTT_MS - OVERHEAD_MS);
		expect(tailnet.attempts).toBe(1);
	});

	test("outage: fall-over is complete, and the accounting stays coherent", async () => {
		const clock = { nowMs: 0 };
		const { router, local } = windowRouter(clock);
		local.setMode("down");
		for (const texts of singles(10)) {
			const result = await router.embed(texts);
			expect(result.ok ? result.plane : null).toBe("tailnet");
		}
		const snapshots = router.planesSnapshot();
		for (const entry of snapshots) {
			expect(entry.stats.attempts).toBe(entry.stats.served + entry.stats.failures);
		}
		// Only the first call fell over inside the request; after it the
		// router routes around the down plane directly — local sees no
		// further attempts inside its down window. That is the health
		// state working, and the accounting says exactly that. B8: the
		// first fall-over is now probe-gated, so local records a failed
		// attempt in stats with zero embed calls (the probe saved them).
		expect(snapshots.find((entry) => entry.plane === "tailnet")?.stats.falloversServed).toBe(1);
		expect(snapshots.find((entry) => entry.plane === "tailnet")?.stats.served).toBe(10);
		expect(local.attempts).toBe(0);
		expect(snapshots.find((entry) => entry.plane === "local")?.state).toBe("down");
	});

	test("the isolation the breaker verdict rests on: while local serves, a down tailnet plane is never attempted", async () => {
		const clock = { nowMs: 0 };
		const { router, local, tailnet } = windowRouter(clock);
		// Both planes down: calls attempt and fail; the tailnet plane is marked down.
		local.setMode("down");
		tailnet.setMode("down");
		for (const texts of singles(3)) {
			const result = await router.embed(texts);
			expect(result.ok).toBe(false);
		}
		const tailnetAttemptsWhileDown = tailnet.attempts;
		expect(tailnetAttemptsWhileDown).toBeGreaterThan(0);
		// Local recovers inside the tailnet plane's down window: the
		// tailnet plane must not be attempted at all while local serves.
		local.setMode("up");
		for (const texts of singles(10)) {
			const result = await router.embed(texts);
			expect(result.ok ? result.plane : null).toBe("local");
		}
		expect(tailnet.attempts).toBe(tailnetAttemptsWhileDown);
	});
});
