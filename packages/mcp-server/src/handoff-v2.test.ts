/**
 * Handoff v2 (F4, SPE-51529): the v2 block in the packet (decisions, open threads, receipts) is signed with the rest and bounded; a v1 packet is
 * byte-for-byte what it was; and the receiver's acknowledgement is a signed ledger note only the named receiver can write.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { buildHandoff, isStoredHandoff, signHandoff, verifyHandoff } from "./handoff.ts";
import { Substrate } from "./service.ts";
import type { SubstrateEvent } from "./types.ts";

const base = { from: { surface: "omp" as const, session_id: "s-omp" }, to: { surface: "muse" as const, session_id: null }, goal: "ship F4", ts: "2026-12-19T00:00:00.000Z", handoff_id: "hof_t1", prev_event_hash: "h" };

describe("the packet", () => {
	test("without a v2 block the packet is the v1 packet: no v2 field at all, so existing signatures are unchanged", () => {
		const packet = buildHandoff(base);
		expect("v2" in packet).toBe(false);
		expect(isStoredHandoff(packet)).toBe(true);
	});
	test("a v2 block carries decisions, threads and receipts; it is covered by the signature, so altering it fails verification", () => {
		const built = buildHandoff({ ...base, v2: { decisions: ["use CAS", "no CRDT"], open_threads: ["who owns docs"], receipts: ["evt_1", "evt_2"] } });
		expect(built.v2).toEqual({ decisions: ["use CAS", "no CRDT"], open_threads: ["who owns docs"], receipts: ["evt_1", "evt_2"] });
		const signed = signHandoff(built, { key_id: "k1", key: "secret" });
		const keys = new Map([["k1", "secret"]]);
		expect(verifyHandoff(signed, keys).ok).toBe(true);
		const tampered = { ...signed, v2: { ...built.v2, decisions: ["use a CRDT"] } };
		expect(verifyHandoff(tampered, keys).ok).toBe(false);
	});
	test("lines are capped and counted, receipts that are not ids are dropped, and the block is redacted", () => {
		const many = Array.from({ length: 20 }, (_, i) => `decision ${i}`);
		const built = buildHandoff({ ...base, v2: { decisions: many, open_threads: [`token ghp_${"a".repeat(40)}`], receipts: ["evt_ok", "not an id!", "<script>"] } });
		expect(built.v2?.decisions).toHaveLength(16);
		expect(built.truncated?.decisions).toBe(4);
		expect(built.v2?.receipts).toEqual(["evt_ok"]);
		expect(JSON.stringify(built.v2)).not.toContain("ghp_");
	});
	test("a stored packet whose v2 block is malformed is not a packet a reader may use", () => {
		const good = buildHandoff({ ...base, v2: { decisions: ["a"], open_threads: [], receipts: [] } });
		expect(isStoredHandoff(good)).toBe(true);
		expect(isStoredHandoff({ ...good, v2: "x" })).toBe(false);
		expect(isStoredHandoff({ ...good, v2: { decisions: [1], open_threads: [], receipts: [] } })).toBe(false);
	});
});

describe("acknowledgement", () => {
	const ENV = { SUBSTRATE_HANDOFF_KEY: "a-test-signing-key", SUBSTRATE_HANDOFF_KEY_ID: "k1" };
	function service(extra: Record<string, string>) {
		const written: SubstrateEvent[] = [];
		const greptime = {
			ensureAppendMode: async () => true,
			lastHash: async () => "tip",
			eventStored: async () => true,
			insertEvent: async (event: SubstrateEvent) => {
				written.push(event);
			},
			recordIngest: async () => {},
			queryEvents: async (query: { match?: Partial<Record<"session_id" | "graph_id", string>> }) =>
				written
					.filter((event) => Object.entries(query.match ?? {}).every(([column, value]) => event[column as "session_id" | "graph_id"] === value))
					.slice(-5)
					.reverse()
					.map((event) => ({ id: event.id })),
			readEvents: async (column: "session_id" | "graph_id", value: string) =>
				written.filter((event) => event[column] === value).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload), step: null })),
		};
		return { substrate: new Substrate(loadConfig({ ...ENV, ...extra }), { index: null, greptime: greptime as never }), written, greptime };
	}
	const give = (substrate: Substrate) => substrate.handoff({ to: { surface: "muse", session_id: null }, goal: "ship F4", graph_id: "g-1", from: { surface: "omp", session_id: "s-omp" }, v2: { decisions: ["use CAS"], open_threads: ["docs owner"] } });

	test("with the flag on the packet carries decisions, threads and server-read receipts; off a v2 handoff is refused and nothing is recorded", async () => {
		const on = service({ SUBSTRATE_HANDOFF_V2: "on" });
		const sent = await give(on.substrate);
		expect(sent.packet.v2).toMatchObject({ decisions: ["use CAS"], open_threads: ["docs owner"] });
		expect(sent.packet.v2?.receipts.every((id) => typeof id === "string")).toBe(true);
		const elsewhere = await on.substrate.emit({ surface: "omp", kind: "note", summary: "other graph", graph_id: "g-2", session_id: "s-omp" });
		const again = await give(on.substrate);
		expect(again.packet.v2?.receipts).not.toContain(elsewhere.event.id);
		expect(again.packet.v2?.receipts).toContain(sent.event?.id);
		const off = service({});
		const refused = await give(off.substrate);
		expect(refused).toMatchObject({ stored: false, signed: false, error: "handoff-v2-disabled" });
		expect("v2" in refused.packet).toBe(false);
		expect(off.written).toEqual([]);
	});

	test("only the named receiver may acknowledge: anyone else, an unknown id and an unauthenticated caller get the same refusal or not-found", async () => {
		const { substrate, written } = service({ SUBSTRATE_HANDOFF_V2: "on" });
		const sent = await give(substrate);
		const id = sent.packet.handoff_id;
		expect(await substrate.handoffAck("hermes", { graph_id: "g-1", handoff_id: id })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(await substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: "hof_nope" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect((await substrate.handoffAck(null, { graph_id: "g-1", handoff_id: id })).status).toBe(401);
		const before = written.length;
		const acked = await substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: id, note: "taking it" });
		expect(acked).toMatchObject({ status: 200, body: { ok: true, acked_by: "muse", signed: true } });
		expect(written.length).toBe(before + 1);
		const note = written[written.length - 1];
		expect(note?.payload).toMatchObject({ action: "handoff.ack", handoff_id: id, acked_by: "muse", note: "taking it" });
		const keys = new Map([["k1", "a-test-signing-key"]]);
		expect(verifyHandoff(note?.payload, keys).ok).toBe(true);
		const repeat = await substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: id, note: "again" });
		expect(repeat).toEqual({ status: 200, body: { ok: true, handoff_id: id, acked_by: "muse", signed: true, event_id: acked.body.event_id, already_acked: true } });
		expect(written.length).toBe(before + 1);
	});

	test("a configured key id with no key behind it acknowledges unsigned rather than signing with an empty secret", async () => {
		const { substrate, written, greptime } = service({ SUBSTRATE_HANDOFF_V2: "on" });
		const id = (await give(substrate)).packet.handoff_id;
		const keyless = new Substrate({ ...substrate.config, handoffKeyId: "k2" }, { index: null, greptime: greptime as never });
		expect(await keyless.handoffAck("muse", { graph_id: "g-1", handoff_id: id })).toMatchObject({ status: 200, body: { ok: true, signed: false } });
		expect(written.at(-1)?.payload).toMatchObject({ action: "handoff.ack", signature: null });
	});

	test("a packet that names a receiving session is acknowledged only by that session, and concurrent acknowledgements write one note", async () => {
		const { substrate, written } = service({ SUBSTRATE_HANDOFF_V2: "on" });
		const sent = await substrate.handoff({ to: { surface: "muse", session_id: "s-muse" }, goal: "ship F4", graph_id: "g-1", from: { surface: "omp", session_id: "s-omp" } });
		const id = sent.packet.handoff_id;
		expect(await substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: id })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(await substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: id, session_id: "s-other" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		const before = written.length;
		const [first, second] = await Promise.all([substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: id, session_id: "s-muse" }), substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: id, session_id: "s-muse" })]);
		expect(written.length).toBe(before + 1);
		expect(first.body.event_id).toBe(second.body.event_id);
		expect([first.body.already_acked, second.body.already_acked].filter((flag) => flag === true)).toHaveLength(1);
	});

	test("off, an acknowledgement answers handoff-v2-disabled", async () => {
		const { substrate } = service({});
		expect(await substrate.handoffAck("muse", { graph_id: "g-1", handoff_id: "x" })).toMatchObject({ status: 503, body: { error: "handoff-v2-disabled" } });
	});
});
