/**
 * The planning refresh's durable page hashes (v1.7 phase 65): the adapters, and the refresh itself over two `Substrate`
 * instances that share one store, the way a restart shares the index. The docs plane is replaced by a spy on `ingestDocs`, so
 * what is asserted is which pages the refresh sent, not what LightRAG did with them.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { SQL } from "bun";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.ts";
import { type IngestOutcome, type PlanningPage, planningIngestTrigger, planningPageSha } from "./docs-ingest.ts";
import { normalizeEvent } from "./event.ts";
import { IndexStore } from "./index-store.ts";
import { bunPlanningHashStore, memoryPlanningHashStore, planningDestinationKey, planningPageKey, type PlanningHashQuery, type PlanningHashStore } from "./planning-hash-store.ts";
import { planningSessionId } from "./planning/checkout.ts";
import { nodePlanningFs } from "./planning/fs.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";
import type { EventInput } from "./types.ts";
import type { FetchLike } from "./planes/lightrag.ts";

const STATE = ".planning/STATE.md";
const ROADMAP = ".planning/ROADMAP.md";

let dir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "planning-hashes-"));
	mkdirSync(join(dir, ".planning"));
	writeFileSync(join(dir, STATE), "# State\n\nPhase 65.\n");
	writeFileSync(join(dir, ROADMAP), "# Roadmap\n\nPhase 65: doc watch.\n");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

interface Run {
	/** The pages each `ingestDocs` call carried, in order. */
	batches: string[][];
	/** The dataset each `ingestDocs` call named, in order: a planning page is filed under its checkout's dataset. */
	datasets: string[];
	events: EventInput[];
	/** The server under test, for the calls a refresh does not make: the known datasets, a direct request. */
	substrate: Substrate;
	refresh(): Promise<void>;
}

/** A server whose docs plane is a spy: pages succeed unless `failing` names them; calls in `failBatches` fail the whole call, the way a bulk timeout does. */
function server(env: Record<string, string>, store: PlanningHashStore, failing: readonly string[] = [], failBatches: readonly number[] = [], lightragFetch?: FetchLike): Run {
	const substrate = new Substrate(loadConfig({ LIGHTRAG_URL: "http://lightrag.invalid", SUBSTRATE_DOCS_BACKEND: "lightrag", SUBSTRATE_PLANNING_ROOTS: dir, ...env }), {
		index: null,
		greptime: null,
		planningHashes: store,
		...(lightragFetch !== undefined ? { lightragFetch } : {}),
	});
	const batches: string[][] = [];
	const datasets: string[] = [];
	const events: EventInput[] = [];
	let calls = 0;
	spyOn(substrate, "emit").mockImplementation(async (event) => {
		events.push(event);
		return { event: normalizeEvent(event, null), stored: true };
	});
	spyOn(substrate, "ingestDocs").mockImplementation(async (input): Promise<IngestOutcome> => {
		const call = calls++;
		const pages = (Array.isArray(input.pages) ? input.pages : []) as Array<{ path: string; source_url: string }>;
		const paths = pages.map((page) => page.path);
		batches.push(paths);
		datasets.push(input.dataset as string);
		if (failBatches.includes(call)) return { ok: false, refused: true, reason: "timeout", changed: false };
		return {
			ok: true,
			stripped_images: 0,
			changed: true,
			results: pages.map((page) => ({ path: page.path, source_url: page.source_url, status: failing.includes(page.path) ? ("failed" as const) : ("ingested" as const), document_id: `doc-${page.path}`, content_sha256: "x" })),
		};
	});
	return {
		batches,
		datasets,
		events,
		substrate,
		async refresh() {
			substrate.startPlanningPoll();
			await substrate.planningRefreshIdle();
			substrate.stopPlanningPoll();
		},
	};
}

const ON = { SUBSTRATE_PLANNING_HASH_STORE: "on" };
const OFF = { SUBSTRATE_PLANNING_HASH_STORE: "off" };

describe("the in-memory adapter", () => {
	test("save upserts what it is given and keeps the rest; load answers a copy, so a caller cannot edit the store", async () => {
		const store = memoryPlanningHashStore(new Map([["a.md", "1"]]));
		await store.save(new Map([["b.md", "2"]]));
		await store.save(new Map([["a.md", "3"]]));
		const loaded = await store.load();
		expect([...loaded].sort()).toEqual([
			["a.md", "3"],
			["b.md", "2"],
		]);
		loaded.set("c.md", "9");
		expect((await store.load()).has("c.md")).toBe(false);
	});

	test("the destination key is a hash of the docs URL, stable, and not the URL", () => {
		const url = "http://lightrag.internal:9621";
		expect(planningDestinationKey(url)).toBe(planningDestinationKey(url));
		expect(planningDestinationKey(url)).not.toBe(planningDestinationKey("http://other.internal:9621"));
		expect(planningDestinationKey(url)).not.toContain(url);
		expect(planningDestinationKey(url)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("the Postgres adapter's destination scope", () => {
	test("a destination change misses the old hashes, so those pages are not treated as already ingested", async () => {
		const rows: Array<Record<string, unknown>> = [];
		const sql: PlanningHashQuery = async (strings, ...values) => {
			const text = strings.join("?");
			if (text.includes("select")) return rows.filter((row) => row.destination === values[0]);
			const [destination, path, sha256] = values;
			const existing = rows.find((row) => row.destination === destination && row.path === path);
			if (existing === undefined) rows.push({ destination, path, sha256 });
			else existing.sha256 = sha256;
			return [];
		};
		const first = bunPlanningHashStore(sql, planningDestinationKey("http://plane-a"));
		await first.save(new Map([["ROADMAP.md", "hash-1"]]));
		const second = bunPlanningHashStore(sql, planningDestinationKey("http://plane-b"));
		expect(await second.load()).toEqual(new Map());
		expect((await first.load()).get("ROADMAP.md")).toBe("hash-1");
		expect(JSON.stringify(rows)).not.toContain("http://plane-a");
	});
});

describe("the planning refresh with the hash store on", () => {
	test("a second server over the same store ingests nothing unchanged, and exactly the changed page after an edit", async () => {
		const store = memoryPlanningHashStore();
		const first = server(ON, store);
		await first.refresh();
		expect(first.batches.flat().sort()).toEqual([ROADMAP, STATE]);

		// A restart: a new process with no memory, the same store.
		const second = server(ON, store);
		await second.refresh();
		expect(second.batches).toEqual([]);
		expect(second.events).toEqual([]);

		writeFileSync(join(dir, ROADMAP), "# Roadmap\n\nPhase 65: doc watch, shipped.\n");
		const third = server(ON, store);
		await third.refresh();
		expect(third.batches.flat()).toEqual([ROADMAP]);
		expect(third.events.map((event) => event.payload?.paths)).toEqual([[ROADMAP]]);
	});

	test("a checkout outside the repos root is filed under its checkout key, the dataset every batch names", async () => {
		const run = server(ON, memoryPlanningHashStore());
		await run.refresh();
		const checkout = planningSessionId(nodePlanningFs(), dir);
		expect(run.datasets.length).toBeGreaterThan(0);
		expect(run.datasets.every((dataset) => dataset === checkout)).toBe(true);
	});

	test("a page the plane failed is not stored, so the next process sends it again and only it", async () => {
		const store = memoryPlanningHashStore();
		await server(ON, store, [ROADMAP]).refresh();
		const checkout = planningSessionId(nodePlanningFs(), dir);
		expect([...(await store.load()).keys()]).toEqual([planningPageKey(checkout, STATE)]);

		const next = server(ON, store);
		await next.refresh();
		expect(next.batches.flat()).toEqual([ROADMAP]);
	});

	test("with the flag off nothing is read or written: a restart ingests every page again and the store stays empty", async () => {
		const store = memoryPlanningHashStore();
		await server(OFF, store).refresh();
		const restarted = server(OFF, store);
		await restarted.refresh();
		expect(restarted.batches.flat().sort()).toEqual([ROADMAP, STATE]);
		expect((await store.load()).size).toBe(0);
	});

	test("a store that cannot be read costs one full ingest and the pass still completes; one that cannot be written does not fail it either", async () => {
		const unreadable: PlanningHashStore = {
			load: async () => {
				throw new Error("connection refused");
			},
			save: async () => undefined,
		};
		const read = server(ON, unreadable);
		await read.refresh();
		expect(read.batches.flat().sort()).toEqual([ROADMAP, STATE]);
		expect(read.events).toHaveLength(1);

		const unwritable: PlanningHashStore = {
			load: async () => new Map(),
			save: async () => {
				throw new Error("read-only transaction");
			},
		};
		const write = server(ON, unwritable);
		await write.refresh();
		expect(write.batches.flat().sort()).toEqual([ROADMAP, STATE]);
		expect(defined(write.events[0], "the planning note").payload?.action).toBe("docs.planning");
	});
});
describe("the planning refresh's STATE reflect flush", () => {
	const docsState = () => join(dir, "docs-state.json");
	const ingestState = () => join(dir, ".lightrag_ingest_state.json");

	/** A scripted LightRAG fake: route handlers answer per pathname; unknown routes are loud 500s. */
	function planeFetch(routes: Record<string, () => Response>, calls: string[]): FetchLike {
		return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const url = String(input);
			calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
			const handler = routes[new URL(url).pathname];
			if (!handler) return Response.json({ status: "error", message: "no fake route" }, { status: 500 });
			return handler();
		};
	}

	const okPlane = (calls: string[]): FetchLike =>
		planeFetch(
			{
				"/documents/upload": () => Response.json({ status: "success", track_id: "trk-1" }),
				"/documents/text": () => Response.json({ status: "success", track_id: "trk-1" }),
				"/documents/track_status/trk-1": () => Response.json({ track_id: "trk-1", documents: [{ id: "doc-1", status: "processed", file_path: "STATE.md" }], total_count: 1 }),
				"/documents/scan": () => Response.json({ status: "success" }),
				"/documents/pipeline_status": () => Response.json({ busy: false }),
			},
			calls,
		);

	test("a STATE.md change produces a reflect event and a last-good ingest record", async () => {
		const store = memoryPlanningHashStore();
		const calls: string[] = [];
		const fetch = okPlane(calls);
		await server({ ...ON, SUBSTRATE_DOCS_STATE_FILE: docsState() }, store, [], [], fetch).refresh();
		writeFileSync(join(dir, STATE), "# State\n\nPhase 65, shipped.\n");
		const run = server({ ...ON, SUBSTRATE_DOCS_STATE_FILE: docsState() }, store, [], [], fetch);
		await run.refresh();
		const note = defined(run.events[0], "the planning note");
		expect(note.payload?.action).toBe("docs.planning");
		const reflect = note.payload?.state_reflect as Array<{ path: string }> | undefined;
		expect(reflect?.map((event) => event.path)).toEqual([STATE]);
		const saved = JSON.parse(readFileSync(ingestState(), "utf8")) as Record<string, unknown>;
		expect(saved.last_good_state_reflect).toMatchObject({ track_id: "trk-1", doc_ids: ["doc-1"], phase: "STATE" });
		expect((saved.last_attempt as { ok: boolean }).ok).toBe(true);
		expect(calls.some((call) => call.includes("/documents/upload") || call.includes("/documents/text"))).toBe(true);
	});

	test("a STATE.md reflection refused by a busy pipeline is sent again by the next pass", async () => {
		const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {});
		try {
			const store = memoryPlanningHashStore();
			const env = { ...ON, SUBSTRATE_DOCS_STATE_FILE: docsState() };
			const busy = planeFetch(
				{
					"/documents/upload": () => Response.json({ detail: "pipeline busy" }, { status: 409 }),
					"/documents/text": () => Response.json({ detail: "pipeline busy" }, { status: 409 }),
					"/documents/paginated": () => Response.json({ documents: [], pagination: { total_pages: 0, total_count: 0 } }),
				},
				[],
			);
			await server(env, store, [], [], busy).refresh();

			const next = server(env, store, [], [], okPlane([]));
			await next.refresh();
			expect(next.batches.flat()).toEqual([STATE]);
			const saved = JSON.parse(readFileSync(ingestState(), "utf8")) as Record<string, unknown>;
			expect(saved.last_attempt).toMatchObject({ ok: true });
		} finally {
			sleep.mockRestore();
		}
	});

	test("a failing plane keeps the pass green: hashes persist and the attempt is stamped", async () => {
		const store = memoryPlanningHashStore();
		const calls: string[] = [];
		const fetch = planeFetch(
			{ "/documents/upload": () => Response.json({ status: "error", message: "boom" }), "/documents/text": () => Response.json({ status: "error", message: "boom" }) },
			calls,
		);
		await server({ ...ON, SUBSTRATE_DOCS_STATE_FILE: docsState() }, store, [], [], fetch).refresh();
		writeFileSync(join(dir, STATE), "# State\n\nPhase 65, shipped.\n");
		const run = server({ ...ON, SUBSTRATE_DOCS_STATE_FILE: docsState() }, store, [], [], fetch);
		await run.refresh();
		const checkout = planningSessionId(nodePlanningFs(), dir);
		expect([...(await store.load()).keys()]).toContain(planningPageKey(checkout, STATE));
		expect(run.events).toHaveLength(1);
		const saved = JSON.parse(readFileSync(ingestState(), "utf8")) as Record<string, unknown>;
		expect(saved.last_good_state_reflect).toBeNull();
		expect(saved.last_attempt).toMatchObject({ ok: false });
	});
});

describe("the planning refresh pacing", () => {
	test("a large change set goes out in small batches, the pass is capped, and the next pass resumes the rest", async () => {
		for (let i = 0; i < 200; i++) writeFileSync(join(dir, ".planning", `page-${String(i).padStart(3, "0")}.md`), `# Page ${i}\n\nBody ${i}.\n`);
		const all = [ROADMAP, STATE, ...Array.from({ length: 200 }, (_, i) => `.planning/page-${String(i).padStart(3, "0")}.md`)];
		const store = memoryPlanningHashStore();
		const first = server(ON, store);
		await first.refresh();
		expect(first.batches.length).toBe(32);
		for (const batch of first.batches) expect(batch.length).toBeLessThanOrEqual(6);
		const sent = first.batches.flat();
		expect(sent).toHaveLength(192);
		const second = server(ON, store);
		await second.refresh();
		expect(second.batches.flat().sort()).toEqual(all.filter((page) => !sent.includes(page)).sort());
		const third = server(ON, store);
		await third.refresh();
		expect(third.batches).toEqual([]);
	});

	test("a failed batch does not stop the later batches, and the next pass retries only its pages", async () => {
		for (let i = 0; i < 8; i++) writeFileSync(join(dir, ".planning", `page-${String(i).padStart(2, "0")}.md`), `# Page ${i}\n\nBody ${i}.\n`);
		const store = memoryPlanningHashStore();
		const run = server(ON, store, [], [0]);
		await run.refresh();
		expect(run.batches.length).toBe(2);
		expect(run.batches[0]).toHaveLength(6);
		expect(run.batches[1]).toHaveLength(4);
		const next = server(ON, store);
		await next.refresh();
		expect(next.batches.flat().sort()).toEqual(defined(run.batches[0], "the failed first batch").slice().sort());
	});
});

describe("pages the ingest gates refuse", () => {
	// Built at run time so no secret-shaped string sits in the repository.
	const leaked = `paste ${["sk", "proj", "abcdefghij1234567890"].join("-")} here`;

	test("they are never sent, so the pages behind them are ingested, and a fixed one goes out on the next pass", async () => {
		for (let i = 0; i < 200; i++) writeFileSync(join(dir, ".planning", `a-${String(i).padStart(3, "0")}.md`), `# Refused ${i}\n\n${leaked}\n`);
		writeFileSync(join(dir, ".planning", "z-last.md"), "# Last\n\nBehind every refused page.\n");
		const store = memoryPlanningHashStore();
		const run = server(ON, store);
		await run.refresh();
		expect(run.batches.flat().sort()).toEqual([ROADMAP, STATE, ".planning/z-last.md"].sort());

		run.batches.length = 0;
		run.events.length = 0;
		await run.refresh();
		expect(run.batches).toEqual([]);
		expect(run.events).toEqual([]);

		writeFileSync(join(dir, ".planning", "a-000.md"), "# Refused 0\n\nThe key is gone.\n");
		await run.refresh();
		expect(run.batches.flat()).toEqual([".planning/a-000.md"]);
	});
});

describe("the planning pass switch", () => {
	test("off: no pass runs at boot, the poll timer never starts, and nothing is read or written", async () => {
		const intervals = spyOn(globalThis, "setInterval");
		try {
			const run = server({ SUBSTRATE_PLANNING_PASS: "off", SUBSTRATE_LIGHTRAG_POLL_MS: "7777" }, memoryPlanningHashStore());
			await run.refresh();
			expect(intervals.mock.calls.some((call) => call[1] === 7777)).toBe(false);
			expect(run.batches).toEqual([]);
			expect(run.events).toEqual([]);
		} finally {
			intervals.mockRestore();
		}
	});

	test("off: a direct planning request runs no pass and sends nothing", async () => {
		const run = server({ SUBSTRATE_PLANNING_PASS: "off" }, memoryPlanningHashStore());
		// The private entry point every planning trigger goes through, reached directly; the cast is only to name it.
		const seam = run.substrate as unknown as { requestPlanningRefresh(reason: string): void };
		seam.requestPlanningRefresh("planning-changed");
		await run.substrate.planningRefreshIdle();
		expect(run.batches).toEqual([]);
		expect(run.events).toEqual([]);
	});

	test("on, named explicitly, runs the pass as it did before the switch existed", async () => {
		const run = server({ SUBSTRATE_PLANNING_PASS: "on" }, memoryPlanningHashStore());
		await run.refresh();
		expect(run.batches.flat().sort()).toEqual([ROADMAP, STATE]);
		expect(defined(run.events[0], "the planning note").payload?.action).toBe("docs.planning");
	});

	test("the registry is derived from the roots either way: the known datasets match with the switch off and on", async () => {
		const off = server({ SUBSTRATE_PLANNING_PASS: "off" }, memoryPlanningHashStore());
		const on = server({}, memoryPlanningHashStore());
		expect(await off.substrate.knownDocsDatasets()).toContain(planningSessionId(nodePlanningFs(), dir));
		expect(await off.substrate.knownDocsDatasets()).toEqual(await on.substrate.knownDocsDatasets());
	});

	test("an unrecognised value refuses the planning settings at load: the plane is off and the value is never echoed", () => {
		const config = loadConfig({ SUBSTRATE_PLANNING_ROOTS: dir, SUBSTRATE_PLANNING_PASS: "pause-now" });
		expect(config.planning).toEqual({ ok: false, errors: [{ key: "SUBSTRATE_PLANNING_PASS", reason: "unrecognised" }] });
		expect(config.planningCheckouts).toEqual([]);
		expect(JSON.stringify(config.planning)).not.toContain("pause-now");
	});
});

describe("two checkouts with the same relative path", () => {
	const A = "wt-a";
	const B = "wt-b";
	const page = (checkout: string, body: string): PlanningPage => ({ checkout, path: STATE, body });

	test("the store holds each checkout's hash under its own key", async () => {
		const store = memoryPlanningHashStore();
		await store.save(new Map([[planningPageKey(A, STATE), "hash-a"]]));
		await store.save(new Map([[planningPageKey(B, STATE), "hash-b"]]));
		const loaded = await store.load();
		expect(loaded.size).toBe(2);
		expect(loaded.get(planningPageKey(A, STATE))).toBe("hash-a");
		expect(loaded.get(planningPageKey(B, STATE))).toBe("hash-b");
	});

	test("an edit to one checkout's page triggers that page alone, not the same path in the other checkout", () => {
		const previous = new Map([[planningPageKey(A, STATE), planningPageSha(page(A, "alpha"))], [planningPageKey(B, STATE), planningPageSha(page(B, "beta"))]]);
		const trigger = planningIngestTrigger([page(A, "alpha"), page(B, "beta, edited")], previous);
		expect(trigger.triggered).toBe(true);
		expect(trigger.keys).toEqual([planningPageKey(B, STATE)]);
		expect(trigger.paths).toEqual([STATE]);
	});

	test("a first poll triggers both copies, and a repeat of the same pages triggers neither", () => {
		const pages = [page(A, "alpha"), page(B, "beta")];
		expect(planningIngestTrigger(pages, null).keys).toEqual([planningPageKey(A, STATE), planningPageKey(B, STATE)]);
		const previous = new Map(pages.map((p) => [planningPageKey(p.checkout, p.path), planningPageSha(p)] as const));
		expect(planningIngestTrigger(pages, previous).triggered).toBe(false);
	});
});

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const MARKER = `ut-planning-hashes-${Date.now().toString(36)}`;
const describeLive = PG_URL ? describe : describe.skip;

// Needs a database (migration step 39):  SUBSTRATE_TEST_PG_URL=postgres://… bun test planning-hash-store
describeLive("the Postgres adapter against a live index", () => {
	let index: IndexStore;
	let cleanup: SQL;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		cleanup = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await cleanup`delete from planning_page_hashes where path like ${`${MARKER}/%`}`.catch(() => undefined);
		await cleanup.close().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("save upserts by path and load reads it back, so a second store object sees what the first wrote", async () => {
		const destination = planningDestinationKey("http://lightrag.test");
		const written = index.planningHashStore(destination);
		await written.save(
			new Map([
				[`${MARKER}/a.md`, "1"],
				[`${MARKER}/b.md`, "2"],
			]),
		);
		await written.save(new Map([[`${MARKER}/a.md`, "3"]]));
		const loaded = await index.planningHashStore(destination).load();
		expect(loaded.get(`${MARKER}/a.md`)).toBe("3");
		expect(loaded.get(`${MARKER}/b.md`)).toBe("2");
		expect(await index.planningHashStore(planningDestinationKey("http://other.test")).load()).toEqual(new Map());
	});
});
