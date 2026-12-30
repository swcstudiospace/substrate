import { describe, expect, test } from "bun:test";
import { auditStatus } from "../packages/mcp-server/src/dataplane/catalogue/audit.ts";
import { FEATURES } from "../packages/mcp-server/src/dataplane/catalogue/index.ts";
import type { FeatureSpec } from "../packages/mcp-server/src/dataplane/catalogue/spec.ts";
import { planWaves } from "../packages/mcp-server/src/dataplane/catalogue/waves.ts";
import { implementedFeatures, wavePayloads } from "./catalogue-waves.ts";

const all: readonly FeatureSpec<Record<string, unknown>>[] = FEATURES;

describe("catalogue wave projection", () => {
	test("the catalogue's statuses pass the audit, and everything with code says so", () => {
		const implemented = implementedFeatures();
		expect(auditStatus(FEATURES, implemented)).toEqual([]);
		expect(all.filter((spec) => implemented.has(spec.id) && spec.status !== "built" && spec.status !== "verified").map((spec) => spec.id)).toEqual([]);
	});

	test("a repeated sync emits the same payload, so no duplicate issue is created", () => {
		expect(JSON.stringify(wavePayloads(1))).toBe(JSON.stringify(wavePayloads(1)));
	});

	test("every feature is one issue keyed by its id, in its wave, within the call limit", () => {
		const waves = planWaves(FEATURES);
		const keys: string[] = [];
		for (const [at, ids] of waves.entries()) {
			const payloads = wavePayloads(at + 1);
			expect(payloads.every((payload) => payload.key === "cdp-v123" && payload.issues.length <= 200)).toBe(true);
			const emitted = payloads.flatMap((payload) => payload.issues.map((issue) => issue.key));
			expect(emitted).toEqual(ids.map((id) => `cdp-v123-${id}`));
			keys.push(...emitted);
		}
		expect(new Set(keys).size).toBe(FEATURES.length);
		expect(() => wavePayloads(waves.length + 1)).toThrow(RangeError);
	});
});
