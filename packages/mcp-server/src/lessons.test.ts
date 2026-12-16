import { describe, expect, test } from "bun:test";
import type { AdmissionPorts } from "./anda/write-admission.ts";
import { distillLessons, type LessonCandidate, type LessonDeps, type LessonsMode, writeLaneLesson, writeLesson } from "./lessons.ts";
import {
	governMemoryWrite,
	type ClaimResult,
	type GovernanceDeps,
	type MemoryStore,
	type NewMemoryEntry,
	type WriteRecord,
} from "./memory-write.ts";
import type { MemoryEntry } from "./types.ts";

const START = Date.parse("2026-10-01T00:00:00.000Z");
const MUTATIONS = ["claimWrite", "insertEntry", "finishWrite", "releaseWrite", "quarantineEntry", "enqueueReview"];

/**
 * An in-memory `MemoryStore` for the lesson path. It reproduces the two store behaviours the gate relies on:
 * `insertEntry` retires the predecessor it names, and refuses a second standing entry under one identity.
 * `calls` records every method, so a test can prove what was read and what was written.
 */
class LessonStore implements MemoryStore {
	readonly calls: string[] = [];
	readonly rows = new Map<string, { entry: MemoryEntry; conflict_key: string | null }>();
	readonly writes = new Map<string, WriteRecord>();
	/** Makes the standing-entry read throw, as an index that is down would. */
	failStanding = false;
	private holders = 0;

	entries(): MemoryEntry[] {
		return [...this.rows.values()].map((row) => row.entry);
	}

	standing(): MemoryEntry[] {
		return this.entries().filter((entry) => entry.superseded_by === undefined);
	}

	mutations(): number {
		return this.calls.filter((call) => MUTATIONS.includes(call)).length;
	}

	async claimWrite(input: { key: string; explicit: boolean; entryHash: string; requestHash?: string; entryId: string }): Promise<ClaimResult> {
		this.calls.push("claimWrite");
		const existing = this.writes.get(input.key);
		if (existing) return { claimed: false, existing };
		const holder = `hold_${++this.holders}`;
		this.writes.set(input.key, {
			idempotency_key: input.key,
			explicit: input.explicit,
			outcome: "in-flight",
			entry_id: input.entryId,
			entry_hash: input.entryHash,
			request_hash: input.requestHash ?? null,
		});
		return { claimed: true, holder, tookOverFrom: null };
	}

	async finishWrite(key: string, _holder: string, outcome: WriteRecord["outcome"], entryId: string | null): Promise<void> {
		this.calls.push("finishWrite");
		const record = this.writes.get(key);
		if (record) this.writes.set(key, { ...record, outcome, entry_id: entryId });
	}

	async releaseWrite(key: string): Promise<void> {
		this.calls.push("releaseWrite");
		if (this.writes.get(key)?.outcome === "in-flight") this.writes.delete(key);
	}

	async restoreWrite(): Promise<void> {
		this.calls.push("restoreWrite");
	}

	async standingEntry(identity: string): Promise<MemoryEntry | null> {
		this.calls.push("standingEntry");
		if (this.failStanding) throw new Error("index unavailable");
		return this.standing().find((entry) => this.rows.get(entry.id)?.conflict_key === identity) ?? null;
	}

	async insertEntry(
		row: NewMemoryEntry,
		_claim: { key: string; holder: string },
	): Promise<{ ok: true; entry: MemoryEntry } | { ok: false; reason: "standing-moved" | "claim-lost" | "standing-exists" }> {
		this.calls.push("insertEntry");
		if (row.supersedes !== null) {
			const predecessor = this.rows.get(row.supersedes);
			if (!predecessor || predecessor.entry.superseded_by !== undefined) return { ok: false, reason: "standing-moved" };
		}
		if (row.conflict_key !== null) {
			const clash = [...this.rows.values()].some(
				(held) => held.conflict_key === row.conflict_key && held.entry.superseded_by === undefined && held.entry.id !== row.supersedes,
			);
			if (clash) return { ok: false, reason: "standing-exists" };
		}
		if (row.supersedes !== null) {
			const predecessor = this.rows.get(row.supersedes);
			if (predecessor) predecessor.entry = { ...predecessor.entry, superseded_by: row.id };
		}
		const entry: MemoryEntry = {
			id: row.id,
			scope: row.scope,
			kind: row.kind,
			text: row.text,
			writer: row.writer,
			actor: row.actor,
			trust: row.trust,
			ttl: row.ttl,
			created: new Date(START + this.rows.size * 1000).toISOString(),
			version: row.version,
			entry_hash: row.entry_hash,
			needs_reverification: false,
			...(row.subject !== null ? { subject: row.subject } : {}),
			...(row.source_event !== null ? { source_event: row.source_event } : {}),
			...(row.supersedes !== null ? { supersedes: row.supersedes } : {}),
		};
		this.rows.set(row.id, { entry, conflict_key: row.conflict_key });
		return { ok: true, entry };
	}

	async readEntry(id: string): Promise<MemoryEntry | null> {
		this.calls.push("readEntry");
		return this.rows.get(id)?.entry ?? null;
	}

	async quarantineEntry(): Promise<string> {
		this.calls.push("quarantineEntry");
		return "memq_unused";
	}

	async enqueueReview(): Promise<string> {
		this.calls.push("enqueueReview");
		return "memr_unused";
	}

	async releaseReviews(): Promise<number> {
		this.calls.push("releaseReviews");
		return 0;
	}

	async findWrite(key: string): Promise<WriteRecord | null> {
		this.calls.push("findWrite");
		return this.writes.get(key) ?? null;
	}
}

/** No neighbours and no embedding: admission sees nothing to compare with, so it cannot reject a lesson. */
const NO_NEIGHBOURS: AdmissionPorts = { candidates: async () => [], embed: async () => ({ ok: false, reason: "unavailable" }) };

/** One counter for every test, so two writes never reserve the same row id. */
let nextId = 0;

function governance(store: LessonStore): GovernanceDeps {
	return { store, isReviewToken: () => false, now: () => new Date(START), newId: (prefix) => `${prefix}_${++nextId}` };
}

function deps(store: LessonStore, mode: LessonsMode, admission: AdmissionPorts = NO_NEIGHBOURS): LessonDeps {
	return { mode, governance: governance(store), admission };
}

function lesson(text: string, sources: string[]): LessonCandidate {
	return { lane: "omp", outcome: "done", text, provenance: { source_ids: sources } };
}

describe("lessons: provenance", () => {
	test("a lesson without a source is refused provenance-missing and nothing is written", async () => {
		const store = new LessonStore();
		const result = await writeLesson(lesson("Migrations run before deploy.", []), deps(store, "enforce"));
		expect(result).toEqual({ outcome: "refused", reason: "provenance-missing", detail: null });
		expect(store.calls).toEqual([]);
	});

	test("distillation keeps only outcomes that name a source", () => {
		const distilled = distillLessons(
			[
				{ lane: "omp", outcome: "done", summary: "Migrations run before deploy.", source_ids: ["   "] },
				{ lane: "omp", outcome: "done", summary: "Deploys wait for green.", source_ids: ["sess-9"] },
			],
			null,
		);
		expect(distilled.refused).toEqual([{ lane: "omp", reason: "provenance-missing" }]);
		expect(distilled.candidates).toEqual([{ lane: "omp", outcome: "done", text: "Deploys wait for green.", provenance: { source_ids: ["sess-9"] } }]);
	});
});

describe("lessons: supersession and idempotency", () => {
	test("a lesson that contradicts an active one supersedes it: one new row, the old one superseded, never two active", async () => {
		const store = new LessonStore();
		await writeLesson(lesson("Migrations run before deploy.", ["sess-1"]), deps(store, "enforce"));
		const older = store.entries()[0]?.id;
		const second = await writeLesson(lesson("Deploys run before migrations.", ["sess-2"]), deps(store, "enforce"));

		expect(second).toMatchObject({ outcome: "written", supersedes: older });
		expect(store.entries()).toHaveLength(2);
		expect(store.standing()).toHaveLength(1);
		expect(store.standing()[0]?.text).toContain("Deploys run before migrations.");
		expect(store.entries()[0]?.superseded_by).toBe(store.standing()[0]?.id);
	});

	test("a second outcome with the same sources is written, not already-recorded", async () => {
		const store = new LessonStore();
		await writeLesson(lesson("Migrations run before deploy.", ["sess-1"]), deps(store, "enforce"));
		const other = { ...lesson("Deploys wait for green.", ["sess-1"]), outcome: "failed" };
		const second = await writeLesson(other, deps(store, "enforce"));
		expect(second).toMatchObject({ outcome: "written" });
		expect(store.entries()).toHaveLength(2);
		expect(store.standing()).toHaveLength(2);
	});

	test("a corrected claim with the same sources supersedes, not already-recorded", async () => {
		const store = new LessonStore();
		await writeLesson(lesson("Migrations run before deploy.", ["sess-1"]), deps(store, "enforce"));
		const corrected = await writeLesson(lesson("Deploys run before migrations.", ["sess-1"]), deps(store, "enforce"));
		expect(corrected).toMatchObject({ outcome: "written" });
		expect(store.entries()).toHaveLength(2);
		expect(store.standing()).toHaveLength(1);
		expect(store.standing()[0]?.text).toContain("Deploys run before migrations.");
	});

	test("a re-run with the same sources writes nothing new", async () => {
		const store = new LessonStore();
		const candidate = lesson("Migrations run before deploy.", ["sess-1"]);
		await writeLesson(candidate, deps(store, "enforce"));
		const again = await writeLesson(candidate, deps(store, "enforce"));

		expect(again.outcome).toBe("already-recorded");
		expect(store.entries()).toHaveLength(1);
		expect(store.calls.filter((call) => call === "insertEntry")).toHaveLength(1);
	});
});

describe("lessons: flag modes", () => {
	test("shadow decides the supersession and writes nothing", async () => {
		const store = new LessonStore();
		await writeLesson(lesson("Migrations run before deploy.", ["sess-1"]), deps(store, "enforce"));
		const before = store.mutations();
		const older = store.entries()[0]?.id;

		const shadow = await writeLesson(lesson("Deploys run before migrations.", ["sess-2"]), deps(store, "shadow"));

		expect(shadow).toMatchObject({ outcome: "shadow", would_write: { subject: "lessons:omp:done", supersedes: older } });
		expect(store.mutations()).toBe(before);
		expect(store.standing()[0]?.text).toContain("Migrations run before deploy.");
	});

	test("off reads nothing: no store call and no admission call", async () => {
		const store = new LessonStore();
		let admissionCalls = 0;
		const counting: AdmissionPorts = {
			candidates: async () => {
				admissionCalls += 1;
				return [];
			},
			embed: async () => {
				admissionCalls += 1;
				return { ok: false, reason: "unavailable" };
			},
		};
		const result = await writeLesson(lesson("Migrations run before deploy.", ["sess-1"]), deps(store, "off", counting));

		expect(result).toEqual({ outcome: "off" });
		expect(store.calls).toEqual([]);
		expect(admissionCalls).toBe(0);
	});

	test("a standing-entry read that throws is a typed refusal, not a throw, and writes nothing", async () => {
		const store = new LessonStore();
		store.failStanding = true;
		const result = await writeLesson(lesson("Migrations run before deploy.", ["sess-1"]), deps(store, "enforce"));

		expect(result).toEqual({ outcome: "refused", reason: "port-unavailable", detail: "port-failed" });
		expect(store.mutations()).toBe(0);
	});
});

describe("lessons: gate parity", () => {
	test("without the lessons hint the gate appends a second fact under the same subject, as it did before", async () => {
		const store = new LessonStore();
		const request = { scope: "agent:omp", kind: "fact" as const, subject: "lessons:omp:done", writer: "omp" };
		await governMemoryWrite({ ...request, text: "Migrations run before deploy." }, governance(store));
		await governMemoryWrite({ ...request, text: "Deploys run before migrations." }, governance(store));

		expect(store.standing()).toHaveLength(2);
	});
});

describe("lessons: lane settlement (MF30 loop closure)", () => {
	const settlement = { lane: "omp", outcome: "done", summary: "completed PR 12", graphId: "ut-graph-1", nodeId: "node-7" };

	test("a settled lane writes one lesson whose provenance is its graph and node", async () => {
		const store = new LessonStore();
		const result = await writeLaneLesson(settlement, deps(store, "enforce"));
		expect(result).toMatchObject({ outcome: "written" });
		expect(store.standing()).toHaveLength(1);
		expect(store.standing()[0]?.text).toContain("completed PR 12");
		expect(store.standing()[0]?.text).toContain("ut-graph-1");
		expect(store.standing()[0]?.text).toContain("node-7");
	});

	test("the same settlement re-run is already-recorded: one row, one insert", async () => {
		const store = new LessonStore();
		await writeLaneLesson(settlement, deps(store, "enforce"));
		const again = await writeLaneLesson(settlement, deps(store, "enforce"));
		expect(again.outcome).toBe("already-recorded");
		expect(store.entries()).toHaveLength(1);
		expect(store.calls.filter((call) => call === "insertEntry")).toHaveLength(1);
	});

	test("shadow decides and writes nothing; off reads and writes nothing", async () => {
		const shadowStore = new LessonStore();
		expect(await writeLaneLesson(settlement, deps(shadowStore, "shadow"))).toMatchObject({ outcome: "shadow" });
		expect(shadowStore.mutations()).toBe(0);
		const offStore = new LessonStore();
		expect(await writeLaneLesson(settlement, deps(offStore, "off"))).toEqual({ outcome: "off" });
		expect(offStore.calls).toEqual([]);
	});

	test("a lane with neither a graph nor a node id is refused provenance-missing before any port is called", async () => {
		const store = new LessonStore();
		const result = await writeLaneLesson({ ...settlement, graphId: " ", nodeId: "" }, deps(store, "enforce"));
		expect(result).toEqual({ outcome: "refused", reason: "provenance-missing", detail: null });
		expect(store.calls).toEqual([]);
	});
});
