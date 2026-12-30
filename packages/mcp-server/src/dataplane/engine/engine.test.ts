import { describe, expect, spyOn, test } from "bun:test";
import { z } from "zod";
import { loadConfig } from "../../config.ts";
import type { RepoScope } from "../../repo-scope.ts";
import type { Substrate } from "../../service.ts";
import type { EventInput, SubstrateEvent } from "../../types.ts";
import { FEATURES } from "../catalogue/index.ts";
import { FeatureEngine, MAX_RUNNING_SWEEPS, serviceLedger, SWEEP_SLOT_MS, type SweepTimers } from "./engine.ts";
import { createLocks, type LockPool } from "./locks.ts";
import { MemoryFeatureStore } from "./memory-store.ts";
import { testHarness } from "./testing.ts";
import { action, type Actor, creation, feature, type FeatureDeps, type FeatureId, type FeatureModule, type FeatureRecord, query, type ReadRule, trustedRunner, walkLedger, walkRecords, writerOf } from "./types.ts";
import { stampWriter } from "./writer.ts";

// The engine only runs catalogued ids, so the probes borrow two and their first states.
const ID: FeatureId = "CF-CORE-01";
const OTHER: FeatureId = "CF-CORE-02";
const statesOf = (id: FeatureId) => {
	const spec = FEATURES.find((candidate) => candidate.id === id);
	if (spec === undefined) throw new Error(`${id} is not catalogued`);
	return spec.states;
};
const [FIRST, SECOND] = statesOf(ID);
const [OTHER_FIRST, OTHER_SECOND] = statesOf(OTHER);

const OWNER: Actor = { surface: "cursor", isOperator: false, isServer: false };
const PEER: Actor = { surface: "codex", isOperator: false, isServer: false };
const OPERATOR: Actor = { surface: "omp", isOperator: true, isServer: false };
const LEDGER_EVENT: SubstrateEvent = { id: "", ts: "", surface: "cursor", session_id: null, graph_id: null, node_id: null, linear_identifier: null, step: null, repo: null, branch: null, actor: "agent", kind: "note", summary: "s", payload: {}, hash: "", prev: null };

/** What a bare engine needs: scope is not enforced, and nothing reads the ledger. */
const deps = (now: () => Date = () => new Date()): FeatureDeps => ({
	substrate: { scopedRepoRefusal: async () => null } as unknown as Substrate,
	config: loadConfig({}),
	sql: null,
	ledger: async () => [],
	now,
});

interface Data {
	readonly note: string;
}

const input = z.object({ name: z.string().max(64), note: z.string().max(200).default(""), repo: z.string().max(200).optional() });
const noted = z.object({ note: z.string().max(200).default("") });

function probe(options: { readonly gate?: () => Promise<void>; readonly creations?: () => void; readonly everySeconds?: number } = {}): FeatureModule {
	return feature<Data>({
		id: ID,
		create: creation<Data, z.infer<typeof input>>({
			role: "surface",
			input,
			key: (value) => value.name,
			repo: (value) => value.repo,
			guard: () => {
				options.creations?.();
				return null;
			},
			data: ({ input }) => ({ note: input.note }),
			event: "probe.made",
		}),
		actions: {
			advance: action<Data, z.infer<typeof noted>>({
				from: [FIRST],
				to: SECOND,
				role: "owner",
				input: noted,
				guard: async () => {
					await options.gate?.();
					return null;
				},
				data: ({ input }) => ({ note: input.note }),
				event: "probe.advanced",
			}),
			approve: action<Data, z.infer<typeof noted>>({ from: [FIRST], to: SECOND, role: "peer", input: noted }),
			beat: action<Data, z.infer<typeof noted>>({ from: [FIRST], to: FIRST, repeat: "move", role: "owner", input: noted }),
			count: action<Data, z.infer<typeof noted>>({ from: [FIRST], to: FIRST, role: "owner", input: noted, data: ({ record }) => ({ note: `${record.data.note}+` }) }),
			explode: action<Data, z.infer<typeof noted>>({
				from: [FIRST],
				to: SECOND,
				role: "owner",
				input: noted,
				data: () => {
					throw new Error("no data");
				},
			}),
		},
		queries: {
			advanced: query({ role: "surface", input: z.object({}), run: async ({ deps }) => (await deps.ledger({ action: "probe.advanced" })).map((event) => event.action) }),
		},
		sweep: {
			everySeconds: options.everySeconds ?? 60,
			run: async ({ features }) => {
				for (const record of await features.list(ID, { state: FIRST, keyPrefix: "stale-" })) await features.act(ID, record.key, "advance", { note: "swept" });
			},
		},
	});
}

/** Follows the probe: each `probe.advanced` event makes and moves its own record. */
const follower: FeatureModule = feature<Data>({
	id: OTHER,
	create: creation<Data, { name: string }>({ role: "server", input: z.object({ name: z.string().max(300) }), key: (value) => value.name, data: () => ({ note: "" }) }),
	actions: { follow: action<Data, unknown>({ from: [OTHER_FIRST], to: OTHER_SECOND, role: "server", input: z.unknown() }) },
	observe: {
		wants: (event) => event.action === "probe.advanced",
		handle: async (event, { features }) => {
			const key = String(event.payload["key"]);
			await features.create(OTHER, { name: key });
			await features.act(OTHER, key, "follow");
		},
	},
});

describe("create and replay", () => {
	test("a repeated create answers the stored record without running the guard again", async () => {
		let guards = 0;
		const harness = testHarness([probe({ creations: () => (guards += 1) })]);
		const first = await harness.create<Data>(OWNER, ID, { name: "a", note: "one" });
		const again = await harness.create<Data>(OWNER, ID, { name: "a", note: "two" });
		expect(first).toMatchObject({ ok: true, replayed: false, record: { state: FIRST, version: 1, owner: "cursor", data: { note: "one" } } });
		expect(again).toMatchObject({ ok: true, replayed: true, record: { data: { note: "one" } } });
		expect(guards).toBe(1);
		expect(harness.emitted).toHaveLength(1);
	});

	test("the same action with the same input replays, and with another input is refused", async () => {
		const harness = testHarness([probe()]);
		await harness.create(OWNER, ID, { name: "a" });
		expect(await harness.act(OWNER, ID, "a", "advance", { note: "x" })).toMatchObject({ ok: true, replayed: false, record: { version: 2 } });
		expect(await harness.act(OWNER, ID, "a", "advance", { note: "x" })).toMatchObject({ ok: true, replayed: true, record: { version: 2 } });
		expect(await harness.act(OWNER, ID, "a", "advance", { note: "y" })).toMatchObject({ ok: false, code: "dataplane.wrong-state" });
	});

	test("on a self-loop an equal call is a retry unless the action counts each call", async () => {
		const harness = testHarness([probe()]);
		await harness.create(OWNER, ID, { name: "a" });
		expect(await harness.act(OWNER, ID, "a", "count")).toMatchObject({ ok: true, replayed: false, record: { version: 2, data: { note: "+" } } });
		expect(await harness.act(OWNER, ID, "a", "count")).toMatchObject({ ok: true, replayed: true, record: { version: 2, data: { note: "+" } } });
		expect(await harness.act(OWNER, ID, "a", "beat")).toMatchObject({ ok: true, replayed: false, record: { version: 3 } });
		expect(await harness.act(OWNER, ID, "a", "beat")).toMatchObject({ ok: true, replayed: false, record: { version: 4 } });
	});

	test("a data function that throws leaves the record where it was", async () => {
		const harness = testHarness([probe()]);
		await harness.create(OWNER, ID, { name: "a" });
		expect(await harness.act(OWNER, ID, "a", "explode")).toMatchObject({ ok: false, code: "dataplane.unavailable" });
		expect(await harness.features.get(ID, "a")).toMatchObject({ state: FIRST, version: 1 });
	});
});

describe("the answer after an effect", () => {
	/** Both effects move their own record on, as a server grant does. */
	const granting: FeatureModule = feature<Data>({
		id: ID,
		create: creation<Data, { name: string }>({
			role: "surface",
			input: z.object({ name: z.string().max(64) }),
			key: (value) => value.name,
			data: () => ({ note: "" }),
			effect: async ({ features, record }) => {
				if (record.key === "granted") await features.act(ID, record.key, "grant", { note: "on create" });
			},
		}),
		actions: {
			ask: action<Data, unknown>({
				from: [FIRST],
				to: FIRST,
				role: "owner",
				input: z.unknown(),
				effect: async ({ features, moved }) => {
					await features.act(ID, moved.key, "grant", { note: "on ask" });
				},
			}),
			grant: action<Data, z.infer<typeof noted>>({ from: [FIRST], to: SECOND, role: "server", input: noted, data: ({ input }) => ({ note: input.note }) }),
		},
	});

	test("create and act answer the record the effect left, not the one before it", async () => {
		const harness = testHarness([granting]);
		expect(await harness.create(OWNER, ID, { name: "granted" })).toMatchObject({ ok: true, replayed: false, record: { state: SECOND, version: 2, data: { note: "on create" } } });
		await harness.create(OWNER, ID, { name: "a" });
		expect(await harness.act(OWNER, ID, "a", "ask")).toMatchObject({ ok: true, replayed: false, record: { state: SECOND, version: 3, data: { note: "on ask" } } });
	});
});

describe("create conflicts", () => {
	const proposing: FeatureModule = feature<Data>({
		id: ID,
		create: creation<Data, { name: string; note: string }>({
			role: "surface",
			input: z.object({ name: z.string().max(64), note: z.string().max(200) }),
			key: (value) => value.name,
			conflict: ({ record, input }) => (record.data.note === input.note ? null : "another proposal holds this key"),
			data: ({ input }) => ({ note: input.note }),
		}),
		actions: {},
	});

	test("an equal create replays and a different one conflicts, leaving the record", async () => {
		const harness = testHarness([proposing]);
		await harness.create(OWNER, ID, { name: "a", note: "one" });
		expect(await harness.create(OWNER, ID, { name: "a", note: "one" })).toMatchObject({ ok: true, replayed: true });
		expect(await harness.create(OWNER, ID, { name: "a", note: "two" })).toMatchObject({ ok: false, code: "dataplane.conflict", error: "another proposal holds this key" });
		expect(await harness.features.get(ID, "a")).toMatchObject({ version: 1, data: { note: "one" } });
	});

	test("of two different creates racing for one key, the loser conflicts", async () => {
		const harness = testHarness([proposing]);
		const outcomes = await Promise.all([harness.create(OWNER, ID, { name: "a", note: "one" }), harness.create(OWNER, ID, { name: "a", note: "two" })]);
		expect(outcomes.map((outcome) => (outcome.ok ? "stored" : outcome.code)).sort()).toEqual(["dataplane.conflict", "stored"]);
	});

	test("a caller that may not read the record learns nothing from the hook", async () => {
		const harness = testHarness([proposing]);
		await harness.create(OWNER, ID, { name: "a", note: "one" });
		expect(await harness.create(PEER, ID, { name: "a", note: "two" })).toMatchObject({ ok: false, code: "dataplane.conflict", error: `${ID} a already exists` });
	});
});

describe("compare-and-swap", () => {
	test("of two moves read at one version, one is stored and the other conflicts", async () => {
		const both = Promise.withResolvers<void>();
		let waiting = 0;
		const gate = () => {
			waiting += 1;
			if (waiting === 2) both.resolve();
			return both.promise;
		};
		const harness = testHarness([probe({ gate })]);
		await harness.create(OWNER, ID, { name: "a" });
		const outcomes = await Promise.all([harness.act(OWNER, ID, "a", "advance", { note: "x" }), harness.act(OWNER, ID, "a", "advance", { note: "y" })]);
		expect(outcomes.map((outcome) => (outcome.ok ? "stored" : outcome.code)).sort()).toEqual(["dataplane.conflict", "stored"]);
		expect(await harness.features.get(ID, "a")).toMatchObject({ version: 2 });
	});
});

describe("roles", () => {
	test("owner actions refuse another surface, peer actions refuse the creator, the server passes both", async () => {
		const harness = testHarness([probe()]);
		for (const name of ["a", "b", "c"]) await harness.create(OWNER, ID, { name });
		expect(await harness.act(PEER, ID, "a", "advance")).toMatchObject({ ok: false, code: "dataplane.forbidden" });
		expect(await harness.act(OWNER, ID, "a", "approve")).toMatchObject({ ok: false, code: "dataplane.forbidden" });
		expect(await harness.act(OPERATOR, ID, "a", "advance")).toMatchObject({ ok: true });
		expect(await harness.act(PEER, ID, "b", "approve")).toMatchObject({ ok: true });
		expect(await harness.features.act(ID, "c", "approve")).toMatchObject({ ok: true });
	});

	test("guest surfaces have no data plane", async () => {
		const harness = testHarness([probe()]);
		expect(await harness.create({ surface: "guest-01", isOperator: false, isServer: false }, ID, { name: "a" })).toMatchObject({ ok: false, code: "dataplane.forbidden" });
	});
});

describe("repository scope", () => {
	const repoScope: RepoScope = { enforced: true, registry: new Map(), grants: new Map([["cursor", new Set(["acme/a"])]]) };

	test("a caller reaches only records of repositories it is granted", async () => {
		const harness = testHarness([probe()], { config: { repoScope } });
		expect(await harness.create(OWNER, ID, { name: "a", repo: "acme/a" })).toMatchObject({ ok: true });
		expect(await harness.create(OWNER, ID, { name: "b", repo: "acme/b" })).toMatchObject({ ok: false, code: "dataplane.forbidden" });
		expect(await harness.features.create(ID, { name: "b", repo: "acme/b" })).toMatchObject({ ok: true });
		expect(await harness.act(OWNER, ID, "b", "advance")).toMatchObject({ ok: false, code: "dataplane.forbidden" });
		expect(await harness.act(PEER, ID, "a", "approve")).toMatchObject({ ok: false, code: "dataplane.forbidden" });
	});
});

describe("redaction", () => {
	test("a credential in a record's data is not stored or returned", async () => {
		const secret = ["Bearer", "q7Vd9xLm2Rk8Tz4Wc6Hb1Np3"].join(" ");
		const harness = testHarness([probe()]);
		const outcome = await harness.create<Data>(OWNER, ID, { name: "a", note: `call with ${secret}` });
		expect(JSON.stringify([outcome, await harness.features.get(ID, "a"), harness.emitted])).not.toContain("q7Vd9xLm2Rk8Tz4Wc6Hb1Np3");
	});
});

describe("events and observers", () => {
	test("a move emits its catalogue event, served by the ledger under that action", async () => {
		const harness = testHarness([probe()]);
		await harness.create(OWNER, ID, { name: "a" });
		await harness.act(OWNER, ID, "a", "advance");
		expect(harness.emitted.map((event) => event.action)).toEqual(["probe.made", "probe.advanced"]);
		expect(harness.emitted[1]?.payload).toMatchObject({ action: "probe.advanced", feature: ID, key: "a", from: FIRST, state: SECOND, version: 2 });
		expect(await harness.query(OWNER, ID, "advanced")).toEqual({ ok: true, result: ["probe.advanced"] });
	});

	test("an observer of that event moves its own record before the call returns", async () => {
		const harness = testHarness([probe(), follower]);
		await harness.create(OWNER, ID, { name: "a" });
		await harness.act(OWNER, ID, "a", "advance");
		expect(await harness.features.get(OTHER, "a")).toMatchObject({ state: OTHER_SECOND, owner: "substrate" });
	});
});

describe("sweeps", () => {
	test("a sweep moves what it finds, as the server", async () => {
		const harness = testHarness([probe()]);
		await harness.create(OWNER, ID, { name: "stale-a" });
		await harness.create(OWNER, ID, { name: "fresh" });
		await harness.sweep();
		expect(await harness.features.get(ID, "stale-a")).toMatchObject({ state: SECOND, data: { note: "swept" } });
		expect(await harness.features.get(ID, "fresh")).toMatchObject({ state: FIRST });
	});
});

describe("sweep scheduling", () => {
	/** A virtual clock: `advance` fires what falls due, in order, and lets the sweeps it started run. */
	const clock = () => {
		let now = 0;
		const due = new Set<{ at: number; readonly period: number | null; readonly run: () => void }>();
		const add = (ms: number, period: number | null, run: () => void) => {
			const task = { at: now + ms, period, run };
			due.add(task);
			return () => void due.delete(task);
		};
		const timers: SweepTimers = { after: (ms, run) => add(ms, null, run), every: (ms, run) => add(ms, ms, run) };
		const advance = async (ms: number) => {
			const until = now + ms;
			for (;;) {
				const next = [...due].filter((task) => task.at <= until).sort((a, b) => a.at - b.at)[0];
				if (next === undefined) break;
				now = next.at;
				if (next.period === null) due.delete(next);
				else next.at += next.period;
				next.run();
				await Bun.sleep(0);
			}
			now = until;
		};
		return { timers, advance, now: () => now, pending: () => due.size };
	};

	const sweeping = (periods: readonly number[], timers: SweepTimers, run: (index: number) => Promise<void> | void) => {
		const modules = periods.map((everySeconds, index): FeatureModule => {
			const spec = FEATURES[index];
			if (spec === undefined) throw new Error("the catalogue is too small");
			return feature<Data>({
				id: spec.id,
				create: creation<Data, { name: string }>({ role: "server", input: z.object({ name: z.string().max(64) }), key: (value) => value.name, data: () => ({ note: "" }) }),
				actions: {},
				sweep: { everySeconds, run: async () => run(index) },
			});
		});
		return new FeatureEngine({ modules, store: new MemoryFeatureStore(), deps: deps(), timers });
	};

	/** Sweeps that stay running until released. */
	const held = () => {
		const gate = Promise.withResolvers<void>();
		const started: number[] = [];
		let running = 0;
		let peak = 0;
		const run = async (index: number) => {
			started.push(index);
			running += 1;
			peak = Math.max(peak, running);
			await gate.promise;
			running -= 1;
		};
		return { run, started, peak: () => peak, release: () => gate.resolve() };
	};

	// A short period: each falls due several times before a slot's deadline.
	const many = Array.from({ length: MAX_RUNNING_SWEEPS + 4 }, () => 10);

	test("sweepers of one period are spread over it and then keep it", async () => {
		const time = clock();
		const runs: number[][] = [[], [], [], [], []];
		const engine = sweeping([60, 60, 60, 30, 30], time.timers, (index) => void runs[index]?.push(time.now()));
		engine.start();
		await time.advance(120_000);
		expect(runs).toEqual([
			[20_000, 80_000],
			[40_000, 100_000],
			[60_000, 120_000],
			[15_000, 45_000, 75_000, 105_000],
			[30_000, 60_000, 90_000, 120_000],
		]);
		await engine.stop();
		expect(time.pending()).toBe(0);
	});

	test("no more than the limit run at once, and a queued sweeper is not queued twice", async () => {
		const time = clock();
		const sweeps = held();
		const engine = sweeping(many, time.timers, sweeps.run);
		engine.start();
		await time.advance(50_000);
		expect(sweeps.started).toHaveLength(MAX_RUNNING_SWEEPS);
		sweeps.release();
		await engine.idle();
		expect([...sweeps.started].sort((a, b) => a - b)).toEqual(many.map((_, index) => index));
		expect(sweeps.peak()).toBe(MAX_RUNNING_SWEEPS);
		await engine.stop();
	});

	test("stop drops the queued sweeps and every timer, waiting only for those running", async () => {
		const time = clock();
		const sweeps = held();
		const engine = sweeping(many, time.timers, sweeps.run);
		engine.start();
		// Some sweepers are on their interval by now and some still await their first run.
		await time.advance(7_000);
		let stopped = false;
		const stop = engine.stop().then(() => {
			stopped = true;
		});
		await Bun.sleep(0);
		expect(stopped).toBe(false);
		sweeps.release();
		await stop;
		expect(time.pending()).toBe(0);
		expect(sweeps.started).toHaveLength(MAX_RUNNING_SWEEPS);
	});

	test("hung sweeps give up their slots at the deadline and are never run over themselves", async () => {
		const time = clock();
		const hung = Promise.withResolvers<void>();
		const later = Promise.withResolvers<void>();
		const starts = many.map(() => 0);
		let released = false;
		let running = 0;
		const engine = sweeping(many, time.timers, async (index) => {
			starts[index] = (starts[index] ?? 0) + 1;
			if (!released) {
				if (index < MAX_RUNNING_SWEEPS) await hung.promise;
				return;
			}
			running += 1;
			await later.promise;
		});
		const written = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			engine.start();
			await time.advance(SWEEP_SLOT_MS);
			expect(starts.slice(MAX_RUNNING_SWEEPS)).toEqual([0, 0, 0, 0]);
			await time.advance(30_000);
			expect(starts.slice(0, MAX_RUNNING_SWEEPS)).toEqual(Array.from({ length: MAX_RUNNING_SWEEPS }, () => 1));
			expect(starts.slice(MAX_RUNNING_SWEEPS).every((count) => count > 0)).toBe(true);
			let idle = false;
			const waited = engine.idle().then(() => {
				idle = true;
			});
			await Bun.sleep(0);
			expect(idle).toBe(false);
			released = true;
			hung.resolve();
			await waited;
			// A run that ends after its deadline frees no second slot.
			await time.advance(10_000);
			expect(running).toBe(MAX_RUNNING_SWEEPS);
			later.resolve();
			await engine.stop();
		} finally {
			written.mockRestore();
		}
	});

	test("each failing sweeper is reported once, and every failure counted", async () => {
		const engine = sweeping([60, 60], clock().timers, (index) => {
			throw new Error(`broken ${index}`);
		});
		const written = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			await engine.sweep();
			await engine.sweep();
			expect(written.mock.calls.map(([line]) => String(line).match(/broken \d/)?.[0])).toEqual(["broken 0", "broken 1"]);
			expect(engine.counts().sweeps).toBe(4);
		} finally {
			written.mockRestore();
		}
	});
});

describe("surfaces", () => {
	test("a feature of a surface that is off answers disabled", async () => {
		const harness = testHarness([probe()], { config: { dataplane: { enabled: true, surfaces: new Set(["swarm"]), runners: new Set() } } });
		expect(await harness.create(OWNER, ID, { name: "a" })).toMatchObject({ ok: false, code: "dataplane.disabled" });
	});
});

describe("writer identity", () => {
	const operators = { tokens: new Map<string, "omp">([["op", "omp"]]), operatorTokens: new Set(["op"]) };
	const config = loadConfig({ SUBSTRATE_DATAPLANE_RUNNERS: "codex" });
	const claimed: EventInput = { surface: "substrate", kind: "note", summary: "window passed", payload: { action: "window.step", substrate_writer: "server" } };

	test("a forged surface and writer are not trusted: the door's surface replaces them, and no door leaves none", () => {
		const stamped = stampWriter(claimed, "cursor");
		expect(writerOf({ payload: stamped.payload ?? {} })).toBe("cursor");
		expect(trustedRunner({ ...config, ...operators }, "cursor")).toBe(false);
		const unstamped = stampWriter(claimed, undefined);
		expect(unstamped.payload).toEqual({ action: "window.step" });
		expect(writerOf({ payload: unstamped.payload ?? {} })).toBeNull();
		expect(trustedRunner(config, null)).toBe(false);
	});

	test("the server, operator surfaces and configured runners are trusted runners", () => {
		for (const writer of ["server", "omp", "codex"] as const) expect(trustedRunner({ ...config, ...operators }, writer)).toBe(true);
	});

	test("the engine's own events are stamped as the server's", async () => {
		const seen: (string | null)[] = [];
		const watcher: FeatureModule = { ...follower, observe: { wants: (event) => event.action === "probe.made", handle: async (event) => void seen.push(writerOf(event)) } };
		const harness = testHarness([probe(), watcher]);
		await harness.create(OWNER, ID, { name: "a" });
		expect(seen).toEqual(["server"]);
	});

	test("an unknown or unusable runner name refuses boot", () => {
		for (const name of ["ci", "substrate", "guest-01"]) expect(() => loadConfig({ SUBSTRATE_DATAPLANE_RUNNERS: name })).toThrow("SUBSTRATE_DATAPLANE_RUNNERS");
	});
});

describe("the read rule", () => {
	const reading = (read?: ReadRule): FeatureModule => ({ ...probe(), ...(read === undefined ? {} : { read }) });
	const made = async (read?: ReadRule) => {
		const harness = testHarness([reading(read)]);
		await harness.create(OWNER, ID, { name: "a", note: "private words" });
		return harness;
	};

	test("by default another surface cannot read a record by replaying its create", async () => {
		const harness = await made();
		const replay = await harness.create(PEER, ID, { name: "a" });
		expect(replay).toMatchObject({ ok: false, code: "dataplane.conflict" });
		expect(JSON.stringify(replay)).not.toContain("private words");
		expect(await harness.create(OPERATOR, ID, { name: "a" })).toMatchObject({ ok: true, replayed: true });
	});

	test("get and list follow the rule", async () => {
		const read = async (rule: ReadRule | undefined, actor: Actor) => {
			const engine = new FeatureEngine({ modules: [reading(rule)], store: new MemoryFeatureStore(), deps: deps(), emit: async (input) => ({ event: input as unknown as SubstrateEvent, stored: true }) });
			await engine.create(OWNER, ID, { name: "a" });
			const got = await engine.get(actor, ID, "a");
			const listed = await engine.list(actor, ID);
			return [got.ok ? "read" : got.code, listed.ok ? listed.records.length : -1];
		};
		expect(await read(undefined, PEER)).toEqual(["dataplane.conflict", 0]);
		expect(await read(undefined, OWNER)).toEqual(["read", 1]);
		expect(await read(undefined, OPERATOR)).toEqual(["read", 1]);
		expect(await read("surface", PEER)).toEqual(["read", 1]);
		expect(await read((actor) => actor.surface === "codex", PEER)).toEqual(["read", 1]);
		expect(await read((actor) => actor.surface === "codex", OWNER)).toEqual(["dataplane.conflict", 0]);
	});
});

describe("paging", () => {
	test("a walk reaches every record past one page, oldest first, once, though the sweep moves them", async () => {
		let tick = 0;
		const harness = testHarness([probe()], {
			now: () => {
				tick += 1;
				return new Date(Date.UTC(2026, 0, 1) + tick);
			},
		});
		const total = 1_203;
		for (let index = 0; index < total; index += 1) await harness.create(OWNER, ID, { name: `r${index}` });
		const context = { features: harness.features, deps: deps(() => new Date(Date.UTC(2026, 0, 1) + tick)) };
		const walked: string[] = [];
		for await (const record of walkRecords<Data>(context, ID, { state: FIRST })) {
			walked.push(record.key);
			await harness.features.act(ID, record.key, "beat");
		}
		expect(walked).toHaveLength(total);
		expect(new Set(walked).size).toBe(total);
		expect(walked[0]).toBe("r0");
		const newest: FeatureRecord[] = await harness.features.list(ID, { limit: 1 });
		expect(newest.map((record) => record.key)).toEqual([`r${total - 1}`]);
	});

	test("a ledger walk through the service's reader reaches events older than one page, ties included", async () => {
		// Newest first, many to a millisecond, paged by the reader's `<ts>|<id>` cursor as the service pages.
		const stored = Array.from({ length: 1_100 }, (_, index) => ({ ...LEDGER_EVENT, id: `evt_${10_000 - index}`, ts: new Date(Date.UTC(2026, 0, 1) - Math.floor(index / 700)).toISOString() }));
		const service = {
			queryEvents: async (input: { after?: string; limit?: number }) => {
				const id = input.after?.split("|")[1];
				const from = id === undefined ? 0 : stored.findIndex((event) => event.id === id) + 1;
				const page = stored.slice(from, from + (input.limit ?? 100));
				const last = page.at(-1);
				return { events: page, count: page.length, truncated: page.length >= (input.limit ?? 100), ...(last === undefined ? {} : { next_cursor: `${last.ts}|${last.id}` }) };
			},
		} as unknown as Substrate;
		const ledger = serviceLedger(service);
		let count = 0;
		for await (const _event of walkLedger({ ledger }, { kind: "note" })) count += 1;
		expect(count).toBe(1_100);
	});
});

describe("locks", () => {
	test("many holders of one name and a nested lock occupy one pool connection, and the store's pool none", async () => {
		let open = 0;
		let peak = 0;
		const tx = async () => [];
		const pool = {
			begin: async (run: (sql: unknown) => Promise<void>) => {
				open += 1;
				peak = Math.max(peak, open);
				try {
					await run(tx);
				} finally {
					open -= 1;
				}
			},
			end: async () => {},
		} as unknown as LockPool;
		const { lock } = createLocks(pool);
		const order: number[] = [];
		await Promise.all(
			Array.from({ length: 20 }, (_, index) =>
				lock("host", () =>
					lock("host", () =>
						lock("provider", async () => {
							await Promise.resolve();
							order.push(index);
						}),
					),
				),
			),
		);
		expect(order).toEqual(Array.from({ length: 20 }, (_, index) => index));
		expect(peak).toBe(1);
	});

	test("a failed holder releases the name", async () => {
		const { lock } = createLocks();
		await expect(lock("a", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
		expect(await lock("a", async () => 1)).toBe(1);
	});
});

describe("locked moves", () => {
	/** A guard over the other records: at most one may be advanced, which only a lock held to the swap keeps true. */
	const exclusive: FeatureModule = feature<Data>({
		id: ID,
		create: creation<Data, { name: string }>({ role: "surface", input: z.object({ name: z.string().max(64) }), key: (value) => value.name, lock: () => "probe-exclusive", data: () => ({ note: "" }) }),
		actions: {
			advance: action<Data, unknown>({
				from: [FIRST],
				to: SECOND,
				role: "owner",
				input: z.unknown(),
				lock: () => "probe-exclusive",
				guard: async ({ features, lock }) =>
					// Taking the held name again runs at once.
					lock("probe-exclusive", async () => {
						const taken = await features.list(ID, { state: SECOND });
						await Bun.sleep(1);
						return taken.length === 0 ? null : "another record holds it";
					}),
			}),
		},
	});

	test("a guard over other records cannot be overtaken by a concurrent move", async () => {
		const harness = testHarness([exclusive]);
		await harness.create(OWNER, ID, { name: "a" });
		await harness.create(OWNER, ID, { name: "b" });
		const moves = await Promise.all([harness.act(OWNER, ID, "a", "advance"), harness.act(OWNER, ID, "b", "advance")]);
		expect(moves.filter((move) => move.ok)).toHaveLength(1);
		expect(await harness.features.list(ID, { state: SECOND })).toHaveLength(1);
	});
});
