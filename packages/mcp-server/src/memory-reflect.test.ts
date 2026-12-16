import { describe, expect, test } from "bun:test";
import {
	REFLECT_ACTION,
	REFLECT_INTERVAL_MS,
	REFLECT_WRITER,
	consolidate,
	createMemoryReflectJob,
	reflectWindow,
	runReflectPass,
	type MemoryReflectJob,
} from "./memory-reflect.ts";
import type { EventInput, MemoryEntry, MemoryWriteRequest, MemoryWriteResult } from "./types.ts";

/** 2026-10-02 06:00 UTC: the window under test is the UTC day 2026-10-01. */
const NOW = new Date("2026-10-02T06:00:00.000Z");

function entry(over: Partial<MemoryEntry> & Pick<MemoryEntry, "id" | "scope" | "kind" | "text" | "created">): MemoryEntry {
	return {
		writer: "claude-code",
		actor: "agent",
		trust: "agent-claimed",
		ttl: "permanent",
		version: 1,
		entry_hash: `h_${over.id}`,
		needs_reverification: false,
		...over,
	};
}

/** A governed store stand-in: writes dedupe by idempotency key, as the gate's explicit-key replay does. */
class FakeGovernedStore {
	readonly rows = new Map<string, MemoryEntry>();
	private readonly byKey = new Map<string, MemoryEntry>();
	private seq = 0;

	seed(rows: MemoryEntry[]): void {
		for (const row of rows) this.rows.set(row.id, row);
	}

	async listSources(startMs: number, endMs: number): Promise<MemoryEntry[]> {
		return [...this.rows.values()].filter((row) => {
			const at = Date.parse(row.created);
			return at >= startMs && at < endMs;
		});
	}

	async writeMemory(request: MemoryWriteRequest): Promise<MemoryWriteResult> {
		const key = request.idempotency_key ?? "";
		const writer = typeof request.writer === "string" ? request.writer : "";
		const existing = this.byKey.get(key);
		if (existing !== undefined) {
			return { outcome: "accepted", reason: "", remedy: "", verified_persisted: true, idempotency_key: key, writer, entry: existing, deduplicated: true };
		}
		this.seq += 1;
		const created = entry({ id: `m_obs_${this.seq}`, scope: request.scope, kind: request.kind, text: request.text, writer, created: NOW.toISOString() });
		this.rows.set(created.id, created);
		this.byKey.set(key, created);
		return { outcome: "accepted", reason: "", remedy: "", verified_persisted: true, idempotency_key: key, writer, entry: created, deduplicated: false };
	}
}

function fixture(): MemoryEntry[] {
	return [
		entry({ id: "m_b", scope: "repo:acme/app", kind: "decision", text: "Ship on Railway", created: "2026-10-01T09:00:00.000Z" }),
		entry({ id: "m_a", scope: "repo:acme/app", kind: "fact", text: "Postgres is 16", created: "2026-10-01T08:00:00.000Z" }),
		entry({ id: "m_g", scope: "global", kind: "fact", text: "Use UTC everywhere", created: "2026-10-01T12:00:00.000Z" }),
		// Outside the window, another kind, an agent scope and an observation from an earlier pass: none may be consolidated.
		entry({ id: "m_old", scope: "repo:acme/app", kind: "fact", text: "From last week", created: "2026-09-25T08:00:00.000Z" }),
		entry({ id: "m_warn", scope: "repo:acme/app", kind: "warning", text: "Beware of cold starts", created: "2026-10-01T10:00:00.000Z" }),
		entry({ id: "m_agent", scope: "agent:claude-code", kind: "fact", text: "Private scratch note", created: "2026-10-01T10:30:00.000Z" }),
		entry({ id: "m_prev", scope: "repo:acme/app", kind: "fact", text: "Yesterday observation", writer: REFLECT_WRITER, created: "2026-10-01T11:00:00.000Z" }),
	];
}

describe("reflectWindow", () => {
	test("is the complete UTC day before now", () => {
		const window = reflectWindow(NOW);
		expect(window.day).toBe("2026-10-01");
		expect(new Date(window.startMs).toISOString()).toBe("2026-10-01T00:00:00.000Z");
		expect(new Date(window.endMs).toISOString()).toBe("2026-10-02T00:00:00.000Z");
	});
});

describe("consolidate", () => {
	test("summarises only durable in-window memories of consolidatable scopes, one observation per scope", () => {
		const observations = consolidate(fixture(), reflectWindow(NOW));
		expect(observations.map((observation) => [observation.scope, observation.consolidated_from])).toEqual([
			["global", ["m_g"]],
			["repo:acme/app", ["m_a", "m_b"]],
		]);
	});

	test("does not depend on the order the entries arrive in", () => {
		const window = reflectWindow(NOW);
		expect(consolidate([...fixture()].reverse(), window)).toEqual(consolidate(fixture(), window));
	});
});

describe("runReflectPass", () => {
	test("a re-run over the same window writes nothing new", async () => {
		const store = new FakeGovernedStore();
		store.seed(fixture());
		const emitted: EventInput[] = [];
		const deps = { listSources: store.listSources.bind(store), writeMemory: store.writeMemory.bind(store), emit: async (event: EventInput) => void emitted.push(event) };

		const first = await runReflectPass(deps, NOW);
		const rowsAfterFirst = store.rows.size;
		const second = await runReflectPass(deps, NOW);

		expect(first).toEqual({ day: "2026-10-01", written: 2, deduplicated: 0, refused: 0 });
		expect(second).toEqual({ day: "2026-10-01", written: 0, deduplicated: 2, refused: 0 });
		expect(store.rows.size).toBe(rowsAfterFirst);
		expect(emitted).toHaveLength(2);
	});

	test("the source entries are byte-identical before and after the passes", async () => {
		const store = new FakeGovernedStore();
		store.seed(fixture());
		const sourceIds = new Set(fixture().map((row) => row.id));
		const snapshot = () => JSON.stringify([...store.rows.values()].filter((row) => sourceIds.has(row.id)));
		const before = snapshot();
		const deps = { listSources: store.listSources.bind(store), writeMemory: store.writeMemory.bind(store), emit: async () => undefined };

		await runReflectPass(deps, NOW);
		await runReflectPass(deps, NOW);

		expect(snapshot()).toBe(before);
	});

	test("each newly written observation's ledger note carries its consolidated_from and source_event_seq", async () => {
		const store = new FakeGovernedStore();
		store.seed(fixture());
		const emitted: EventInput[] = [];
		await runReflectPass({ listSources: store.listSources.bind(store), writeMemory: store.writeMemory.bind(store), emit: async (event) => void emitted.push(event) }, NOW);

		const repoNote = emitted.find((event) => event.payload?.scope === "repo:acme/app");
		expect(repoNote?.payload?.action).toBe(REFLECT_ACTION);
		expect(repoNote?.payload?.consolidated_from).toEqual(["m_a", "m_b"]);
		expect(repoNote?.payload?.source_event_seq).toBe(Date.parse("2026-10-01T09:00:00.000Z"));
	});

	test("the observation is written as a fact by the substrate writer, and never consolidates its own output on the next day", async () => {
		const store = new FakeGovernedStore();
		store.seed(fixture());
		const requests: MemoryWriteRequest[] = [];
		await runReflectPass(
			{
				listSources: store.listSources.bind(store),
				writeMemory: async (request) => {
					requests.push(request);
					return store.writeMemory(request);
				},
				emit: async () => undefined,
			},
			NOW,
		);
		expect(requests.every((request) => request.writer === REFLECT_WRITER && request.kind === "fact")).toBe(true);
		const laterWindow = reflectWindow(new Date("2026-10-03T06:00:00.000Z"));
		const written = [...store.rows.values()].filter((row) => row.writer === REFLECT_WRITER);
		expect(consolidate(written, laterWindow)).toEqual([]);
	});
});

describe("createMemoryReflectJob", () => {
	test("with no pass on there is no job: no timer is armed and nothing reads or writes", () => {
		const armed: number[] = [];
		const timers = {
			setInterval: (_handler: () => void, ms: number) => {
				armed.push(ms);
				return { unref: () => undefined };
			},
			clearInterval: () => undefined,
		};
		const job = createMemoryReflectJob([], { timers });
		expect(job).toBeNull();
		expect(armed).toEqual([]);
	});

	test("with a pass on, the timer runs at one daily cadence and every pass runs on each tick, one failing pass not stopping the next", async () => {
		const ticks: Array<() => void> = [];
		const armed: number[] = [];
		const ran: string[] = [];
		const logged: string[] = [];
		const job: MemoryReflectJob | null = createMemoryReflectJob(
			[
				async () => {
					ran.push("first");
					throw new Error("postgres://user:hunter2@db/x refused");
				},
				async () => {
					ran.push("second");
				},
			],
			{
				log: (line) => logged.push(line),
				timers: {
					setInterval: (handler, ms) => {
						armed.push(ms);
						ticks.push(handler);
						return { unref: () => undefined };
					},
					clearInterval: () => undefined,
				},
			},
		);
		expect(job?.start()).toBe(true);
		expect(armed).toEqual([REFLECT_INTERVAL_MS]);
		for (const fire of ticks) fire();
		await job?.flush();
		expect(ran).toEqual(["first", "second"]);
		expect(logged).toHaveLength(1);
		expect(logged[0]).not.toContain("hunter2");
	});
});
