/**
 * The MF28 canary and the MF30 lane lesson writer, wired through the real service against a real Postgres index (v1.17 phase 117).
 * Off is a no-op; a settled lane writes one lesson whose provenance is its graph and node, and re-running the settlement writes
 * nothing; the canary with no plane configured is unavailable for every plane, never a regression.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test lessons-canary.service
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";
import type { EventInput } from "./types.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const describeLive = PG_URL ? describe : describe.skip;
const TEI = "http://tei.test";
const teiFetch = (async () => new Response(JSON.stringify([[1, 0]]), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

let store: IndexStore;
let dir: string;

function substrate(env: Record<string, string>): Substrate {
	return new Substrate(loadConfig({ TEI_URL: TEI, SUBSTRATE_PG_URL: defined(PG_URL, "SUBSTRATE_TEST_PG_URL"), ...env }), {
		index: store,
		greptime: null,
		cache: new ReadThroughCache({ redis: null, enabled: false, log: () => {} }),
		teiFetch,
	});
}

describeLive("lane lessons and the golden canary on the real service (MF30, MF28)", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
		dir = mkdtempSync(join(tmpdir(), `lessons-canary-${RUN}-`));
	});

	afterAll(async () => {
		rmSync(dir, { recursive: true, force: true });
		await store.close().catch(() => undefined);
	});

	test("with SUBSTRATE_LESSONS off, a settled lane writes nothing", async () => {
		const lane = `omp-off-${RUN}`;
		await substrate({}).recordLaneLesson(lane, "ut-graph-off", "node-off", "completed off check");
		expect(await store.searchMemory("completed off check", `agent:${lane}`, 10)).toEqual([]);
	});

	test("enforce: a settled lane writes one lesson with its graph and node as provenance; the same settlement re-run writes nothing new", async () => {
		// The lane is a known writer surface ("omp"); the claim carries the run marker so this run's row is the only one it finds.
		const claim = `completed live check ${RUN}`;
		const s = substrate({ SUBSTRATE_LESSONS: "enforce" });
		await s.recordLaneLesson("omp", "ut-graph-live", "node-live", claim);
		const written = await store.searchMemory(claim, "agent:omp", 10);
		expect(written).toHaveLength(1);
		expect(written[0]?.text).toContain(`experience: ${claim}`);
		expect(written[0]?.text).toContain("[sources: node-live, ut-graph-live]");
		await s.recordLaneLesson("omp", "ut-graph-live", "node-live", claim);
		expect(await store.searchMemory(claim, "agent:omp", 10)).toHaveLength(1);
	});

	test("W5-F2: shadow trails one redacted note per lesson, without the lesson body, and writes no row; off trails nothing", async () => {
		const claim = `completed shadow trail ${RUN}`;
		const emitted: EventInput[] = [];
		const capture = (s: Substrate): Substrate => {
			spyOn(s, "emit").mockImplementation(async (event) => {
				emitted.push(event);
				return { event: {} as never, stored: true };
			});
			return s;
		};
		await capture(substrate({})).recordLaneLesson("omp", "ut-graph-shadow", "node-shadow", claim);
		expect(emitted).toEqual([]);
		await capture(substrate({ SUBSTRATE_LESSONS: "shadow" })).recordLaneLesson("omp", "ut-graph-shadow", "node-shadow", claim);
		expect(await store.searchMemory(claim, "agent:omp", 10)).toEqual([]);
		expect(emitted).toHaveLength(1);
		expect(emitted[0]).toMatchObject({ surface: "omp", kind: "note", graph_id: "ut-graph-shadow", summary: "lesson shadow: would write lessons:omp:done for lane omp" });
		expect(emitted[0]?.payload).toMatchObject({ lesson: "shadow", subject: "lessons:omp:done" });
		expect(JSON.stringify(emitted[0])).not.toContain(claim);
	});

	test("W5-F2: enforce trails the written lesson with its entry id once; the re-run settlement trails nothing", async () => {
		const claim = `completed written trail ${RUN}`;
		const emitted: EventInput[] = [];
		const s = substrate({ SUBSTRATE_LESSONS: "enforce" });
		spyOn(s, "emit").mockImplementation(async (event) => {
			emitted.push(event);
			return { event: {} as never, stored: true };
		});
		await s.recordLaneLesson("omp", "ut-graph-written", "node-written", claim);
		await s.recordLaneLesson("omp", "ut-graph-written", "node-written", claim);
		const [written] = await store.searchMemory(claim, "agent:omp", 10);
		expect(emitted).toHaveLength(1);
		expect(emitted[0]).toMatchObject({ surface: "omp", kind: "note", graph_id: "ut-graph-written", summary: `lesson written: ${written?.id} for lane omp` });
		expect(emitted[0]?.payload).toMatchObject({ lesson: "written", entry_id: written?.id });
		expect(JSON.stringify(emitted[0])).not.toContain(claim);
	});

	test("the canary is skipped when off or when no golden set is configured", async () => {
		expect(await substrate({}).canaryGoldenOnce()).toEqual({ state: "skipped", reason: "off" });
		expect(await substrate({ SUBSTRATE_CANARY_GOLDEN: "on" }).canaryGoldenOnce()).toEqual({ state: "skipped", reason: "no-golden-set" });
	});

	test("with a golden set and no plane configured, every plane is unavailable: no regression and no alert", async () => {
		const file = join(dir, "golden.json");
		writeFileSync(
			file,
			JSON.stringify({
				surface: "substrate",
				rows: [{ query: "deploy window", expected: { anda: ["m1"], hindsight: ["h1"], lightrag: ["docs/deploy.md"] } }],
			}),
		);
		const outcome = await substrate({ SUBSTRATE_CANARY_GOLDEN: "on", SUBSTRATE_CANARY_GOLDEN_FILE: file }).canaryGoldenOnce();
		expect(outcome).toMatchObject({ state: "ran", regressions: [], alert: "none" });
		expect(outcome.state === "ran" ? outcome.unavailable : []).toEqual(expect.arrayContaining(["hindsight", "lightrag"]));
	});
});
