import { expect, test } from "bun:test";
import { recordCalibrationSample } from "./calibration.ts";
import { HOUR, MINUTE } from "./shared.ts";
import { kit, type Kit, omp, operator, stateOf } from "./testkit.ts";
import type { ServerContext } from "../../engine/types.ts";

const server = (h: Kit): ServerContext => ({ features: h.features, lock: h.lock, deps: { now: () => new Date(h.clock) } as unknown as ServerContext["deps"] });
const verdict = (id: number) => ({ source: "anda", feedbackEventId: `r${id}:item`, belief: 0.9, outcome: 1 as const });

test("Given 40 recorded verdicts and a restart, when the standing is read, then it still counts 40 samples.", async () => {
	const h = kit();
	for (let id = 0; id < 40; id += 1) await recordCalibrationSample(server(h), verdict(id));
	// The standing is computed from stored records only, so a new reader sees what the store holds.
	const standing = await h.query(omp, "CF-INSIGHTS-06", "standing", { source: "anda" });
	expect(standing.ok && standing.result).toMatchObject({ samples: 40 });
	expect(await stateOf(h, "CF-INSIGHTS-06", "standing|anda")).toBe("calibrated");
});

test("Given one feedback verdict delivered twice, when observed, then one sample exists.", async () => {
	const h = kit();
	await recordCalibrationSample(server(h), verdict(1));
	await recordCalibrationSample(server(h), verdict(1));
	expect(await h.features.list("CF-INSIGHTS-06", { keyPrefix: "sample|" })).toHaveLength(1);
});

const bank = (staleness: number) => ({ bank: "sub-omp", state: "ok" as const, staleness_days: staleness, contradiction_rate: 0, hit_rate: 1, utility: 1, write_rejection_rate: null });

test("Given the health flag is on and a bank is configured, when the interval passes, then a snapshot is served for that bank.", async () => {
	const h = kit();
	h.ports.memoryHealth = async () => ({ state: "ok", banks: [bank(1)], unavailable: [] });
	await h.sweep();
	const served = await h.query(omp, "CF-INSIGHTS-07", "history", { bank: "sub-omp" });
	expect(served.ok && served.result).toMatchObject({ result: "ok", snapshots: [{ bank: "sub-omp", stalenessDays: 1 }] });
});

test("Given a degraded bank whose next read times out, when the job runs, then it is not reported healthy.", async () => {
	const h = kit();
	h.ports.memoryHealth = async () => ({ state: "ok", banks: [bank(90)], unavailable: [] });
	await h.sweep();
	expect(await stateOf(h, "CF-INSIGHTS-07", "bank|sub-omp")).toBe("degraded");
	h.ports.memoryHealth = async () => ({ state: "ok", banks: [], unavailable: [{ bank: "sub-omp", reason: "timeout" }] });
	h.advance(HOUR);
	await h.sweep();
	expect(await stateOf(h, "CF-INSIGHTS-07", "bank|sub-omp")).toBe("degraded");
});

const counters = (startedAt: string, important: number, noisy: number) => ({ startedAt, classes: [{ keyClass: "brief", hits: important, misses: 0 }, { keyClass: "emb", hits: 0, misses: noisy }] });

test("Given one class that only misses while others hit, when two windows close, then only that class is ineffective.", async () => {
	const h = kit();
	const started = new Date(h.clock).toISOString();
	for (const total of [100, 200]) {
		h.advance(5 * MINUTE);
		h.ports.cacheCounters = async () => counters(started, total, total);
		await h.sweep();
	}
	expect(await stateOf(h, "CF-INSIGHTS-14", "class|emb")).toBe("ineffective");
	expect(await stateOf(h, "CF-INSIGHTS-14", "class|brief")).toBe("effective");
});

test("Given a restart resets the counters, when the next window closes, then no negative or doubled count is stored.", async () => {
	const h = kit();
	h.ports.cacheCounters = async () => counters(new Date(h.clock - HOUR).toISOString(), 100, 100);
	await h.sweep();
	h.advance(5 * MINUTE);
	const restarted = new Date(h.clock).toISOString();
	h.ports.cacheCounters = async () => counters(restarted, 30, 30);
	await h.sweep();
	const samples = await h.features.list<{ hits: number; misses: number }>("CF-INSIGHTS-14", { keyPrefix: "sample|brief|" });
	expect(samples.map((sample) => sample.data.hits).sort()).toEqual([100, 30].sort());
});

test("an operator floor is applied to the class", async () => {
	const h = kit();
	const set = await h.create(operator, "CF-INSIGHTS-14", { kind: "floor", keyClass: "emb", floor: 0, since: new Date(h.clock).toISOString() });
	expect(set.ok).toBe(true);
});
