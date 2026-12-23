/**
 * The event stream hot tier (G8, SPE-52825) at the service seam, over an in-memory ring: stored events are appended in ingest order, a read resolves each through the ledger under the
 * caller's repository scope and moves past what it may not see, a position that fell off the ring is a gap, and a failed append is counted without failing the emit.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { positionBefore, type StreamBackend, type StreamEntry } from "./event-stream.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

class Ledger extends FakeLedger {
	async eventsByIds(positions: ReadonlyArray<string | { id: string }>): Promise<Array<Record<string, unknown>>> {
		const ids = new Set(positions.map((position) => (typeof position === "string" ? position : position.id)));
		return this.events.filter((event) => ids.has(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts) }));
	}
}

class Ring implements StreamBackend {
	entries: StreamEntry[] = [];
	fail: string | null = null;
	private seq = 0;
	async append(entry: { id: string; kind: string; ts: string }, maxLen: number) {
		if (this.fail !== null) throw new Error(this.fail);
		this.seq += 1;
		this.entries.push({ position: `${1000 + this.seq}-0`, ...entry });
		while (this.entries.length > maxLen) this.entries.shift();
	}
	async read(after: string | null, count: number) {
		return this.entries.filter((entry) => after === null || positionBefore(after, entry.position)).slice(0, count);
	}
	async oldest() {
		return this.entries[0] ?? null;
	}
}

const OMP = { surface: "omp" } as const;

function world(env: Record<string, string> = {}, ring = new Ring()) {
	const ledger = new Ledger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_EVENT_STREAM: "on", ...env }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, eventStream: ring });
	return { substrate, ledger, ring };
}
const emit = async (substrate: Substrate, summary: string, repo?: string) => (await substrate.emit({ surface: "hermes", kind: "note", summary, session_id: "s-pub-0001", ...(repo === undefined ? {} : { repo }), payload: {} })).event;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("events_stream_read", () => {
	test("off and no backend are refused typed; unauthenticated and malformed inputs are refused", async () => {
		const off = new Substrate(loadConfig({}), { index: null, greptime: new Ledger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await off.readEventStream(OMP, {})).body).toMatchObject({ error: "event-stream.disabled" });
		const noBackend = new Substrate(loadConfig({ SUBSTRATE_EVENT_STREAM: "on" }), { index: null, greptime: new Ledger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await noBackend.readEventStream(OMP, {})).body).toMatchObject({ error: "event-stream.unavailable" });
		const { substrate } = world();
		expect((await substrate.readEventStream({ surface: null }, {})).status).toBe(401);
		expect((await substrate.readEventStream(OMP, { after: "$" })).status).toBe(400);
		expect((await substrate.readEventStream(OMP, { count: 0 })).status).toBe(400);
	});

	test("stored events are read back in ingest order, and next_position continues from where the last read ended", async () => {
		const { substrate } = world();
		const a = await emit(substrate, "one");
		const b = await emit(substrate, "two");
		const c = await emit(substrate, "three");
		await settle();
		const first = await substrate.readEventStream(OMP, { count: 2 });
		expect((first.body["events"] as Array<{ id: string }>).map((event) => event.id)).toEqual([a.id, b.id]);
		const second = await substrate.readEventStream(OMP, { after: first.body["next_position"], count: 2 });
		expect((second.body["events"] as Array<{ id: string }>).map((event) => event.id)).toEqual([c.id]);
		expect(second.body).toMatchObject({ gap: false });
		const caughtUp = await substrate.readEventStream(OMP, { after: second.body["next_position"] });
		expect(caughtUp.body).toMatchObject({ events: [], next_position: second.body["next_position"] });
	});

	test("an event the caller's repository grant does not cover is skipped and the position moves past it", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world(scope);
		const inA = await emit(substrate, "in a", "owner/a");
		await emit(substrate, "in b", "owner/b");
		await settle();
		const reply = await substrate.readEventStream(OMP, {});
		expect((reply.body["events"] as Array<{ id: string }>).map((event) => event.id)).toEqual([inA.id]);
		expect(reply.body).toMatchObject({ skipped: 1 });
		expect(JSON.stringify(reply.body)).not.toContain("in b");
	});

	test("a position older than the ring's oldest entry is a gap; a current one is not", async () => {
		const { substrate } = world({ SUBSTRATE_EVENT_STREAM_MAXLEN: "100" });
		for (let i = 0; i < 105; i++) await emit(substrate, `e${i}`);
		await settle();
		expect((await substrate.readEventStream(OMP, { after: "1-0" })).body).toMatchObject({ gap: true });
		expect((await substrate.readEventStream(OMP, { after: "1106-0" })).body).toMatchObject({ gap: false });
	});

	test("a failed append is counted and never fails the emit; a failed read is 503", async () => {
		const { substrate, ring } = world();
		ring.fail = "dragonfly down";
		expect((await substrate.emit({ surface: "hermes", kind: "note", summary: "x", session_id: "s-pub-0001", payload: {} })).stored).toBe(true);
		await settle();
		expect(substrate.eventStreamStats()).toMatchObject({ appended: 0, failed: 1, enabled: true, backend: true });
		ring.read = async () => {
			throw new Error("read failed");
		};
		expect((await substrate.readEventStream(OMP, {})).status).toBe(503);
	});
});
