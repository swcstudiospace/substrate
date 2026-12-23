import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { CLOUD_STORES } from "../packages/mcp-server/src/dataplane-router.ts";
import committed from "../docs/cloud-latency-baseline.json";
import { BASELINE_PATH, GO_P50_MS, LOCAL_PLANES, buildBaseline, latencyVerdict, main, percentile, requireLoopback, sampleReads } from "./cloud-latency-baseline.ts";

describe("cloud latency baseline (XFD-29)", () => {
	test("the committed record has a measured loopback p50 per plane, and no number for any hosted store", () => {
		expect(committed.rows.map((row) => row.plane)).toEqual([...LOCAL_PLANES, ...CLOUD_STORES]);
		for (const row of committed.rows) {
			if (row.endpointClass === "loopback") expect(row).toMatchObject({ status: "measured", p50Ms: expect.any(Number), p95Ms: expect.any(Number) });
			else expect(row).toEqual({ plane: row.plane, endpointClass: "cloud-tls", status: "unmeasured", p50Ms: null, p95Ms: null, monthlyUsd: null });
		}
		expect(committed.decisions).toEqual(CLOUD_STORES.map((store) => ({ store, goWhenP50AtMostMs: GO_P50_MS[store].maxMs, why: GO_P50_MS[store].why, verdict: "undecided" })));
	});

	test("the committed record has the shape the generator writes, and names its command", () => {
		expect(Object.keys(committed)).toEqual(Object.keys(buildBaseline({}, "2026-01-01")));
		expect(committed.generatedBy).toContain("scripts/cloud-latency-baseline.ts");
		expect(BASELINE_PATH).toBe("docs/cloud-latency-baseline.json");
	});

	test("percentiles are nearest-rank, and none exists without samples", () => {
		expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
		expect(percentile([5, 1, 3, 2, 4], 95)).toBe(5);
		expect(percentile([], 50)).toBeNull();
	});

	test("a verdict needs a measurement", () => {
		expect(latencyVerdict("databend-cloud", null)).toBe("undecided");
		expect(latencyVerdict("databend-cloud", 500)).toBe("go");
		expect(latencyVerdict("databend-cloud", 501)).toBe("no-go");
	});

	test("warm-up reads are not samples", async () => {
		let reads = 0;
		let clock = 0;
		const taken = await sampleReads(async () => reads++, 3, () => clock++);
		expect(taken).toEqual([1, 1, 1]);
		expect(reads).toBe(13);
	});

	test("a hosted URL is refused before anything is contacted, and is not echoed", async () => {
		expect(() => requireLoopback("postgres", "postgres://zq-marker.example.test/x")).toThrow("--postgres must be a loopback URL");
		const child = Bun.spawn([process.execPath, "--no-env-file", join(import.meta.dir, "cloud-latency-baseline.ts"), "--databend", "https://zq-marker.example.test"], { stdout: "pipe", stderr: "pipe" });
		const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
		expect(code).toBe(2);
		expect(stderr).toContain("--databend");
		expect(stderr).not.toContain("zq-marker");
		expect(await main(["--samples", "0"])).toBe(2);
	}, 20_000);
});
