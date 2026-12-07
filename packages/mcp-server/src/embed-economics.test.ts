/**
 * Embedding economics (SB-9.3, SPE-45284): the D6 budget pattern
 * generalised to two planes. The assertions are about honesty: the
 * cost model states the Mac plane's real price, shares are computed
 * from the counters, and the panel never fabricates a number for a
 * plane that has not served or is not configured.
 */
import { describe, expect, test } from "bun:test";
import { PLANE_COSTS, planeEconomicsRows, renderPlaneEconomicsPanel } from "./embed-economics.ts";
import type { EmbedPlaneSnapshot } from "./embed-router.ts";

function snapshot(plane: "local" | "tailnet", overrides: Partial<EmbedPlaneSnapshot> = {}): EmbedPlaneSnapshot {
	return {
		plane,
		configured: true,
		state: "up",
		reason: null,
		model: "BAAI/bge-small-en-v1.5",
		dim: 384,
		lastLatencyMs: 30,
		stats: { attempts: 0, served: 0, failures: 0, failuresByReason: {}, falloversServed: 0, latencyP50Ms: null, latencyP95Ms: null, interactiveP95Ms: null },
		...overrides,
	};
}

describe("the cost model (SB-9.3)", () => {
	test("both planes are priced, and the tailnet plane's cost is the operator's machine, marked scarce", () => {
		expect(PLANE_COSTS.local.scarce).toBe(false);
		expect(PLANE_COSTS.local.basis).toContain("contention");
		expect(PLANE_COSTS.tailnet.scarce).toBe(true);
		expect(PLANE_COSTS.tailnet.basis).toContain("Mac mini");
		expect(PLANE_COSTS.tailnet.basis).toContain("electricity");
		expect(PLANE_COSTS.tailnet.basis).toContain("desktop");
	});
});

describe("economics rows", () => {
	test("served share is computed across planes; before any serve it is null, not zero", () => {
		const rows = planeEconomicsRows([
			snapshot("local", { stats: { attempts: 32, served: 30, failures: 2, failuresByReason: { unavailable: 2 }, falloversServed: 0, latencyP50Ms: 31, latencyP95Ms: 77, interactiveP95Ms: 77 } }),
			snapshot("tailnet", { stats: { attempts: 10, served: 10, failures: 0, failuresByReason: {}, falloversServed: 10, latencyP50Ms: 300, latencyP95Ms: 320, interactiveP95Ms: 300 } }),
		]);
		expect(rows[0]?.servedShare).toBeCloseTo(0.75);
		expect(rows[1]?.servedShare).toBeCloseTo(0.25);
		expect(rows[0]?.costBasis).toBe(PLANE_COSTS.local.basis);

		const fresh = planeEconomicsRows([snapshot("local"), snapshot("tailnet")]);
		expect(fresh[0]?.servedShare).toBeNull();
		expect(fresh[1]?.servedShare).toBeNull();
	});
});

describe("the panel", () => {
	test("a configured plane shows its numbers; a not-configured plane shows none and says so", () => {
		const lines = renderPlaneEconomicsPanel(
			planeEconomicsRows([
				snapshot("local", { stats: { attempts: 5, served: 5, failures: 0, failuresByReason: {}, falloversServed: 0, latencyP50Ms: 31, latencyP95Ms: 77, interactiveP95Ms: 77 } }),
				snapshot("tailnet", { configured: false, state: "unknown", model: null, dim: null, lastLatencyMs: null }),
			]),
		);
		expect(lines).toHaveLength(3);
		expect(lines[1]).toContain("local: state up, served 5 (100% of served)");
		expect(lines[1]).toContain("p95 77 ms");
		expect(lines[2]).toContain("tailnet: not configured");
		expect(lines[2]).not.toContain("served 0");
		expect(lines[2]).toContain("Mac mini");
	});
});
