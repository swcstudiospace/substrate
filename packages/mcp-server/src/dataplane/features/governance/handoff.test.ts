import { expect, test } from "bun:test";
import { buildHandoff, signHandoff, verifyHandoff, type HandoffPacket } from "../../../handoff.ts";
import type { Substrate } from "../../../service.ts";
import { DOD_JUDGEMENT_ACTION, type DodData, type StrandedData } from "./handoff.ts";
import { codex, ledgerEvent, node, omp, stateOf, world } from "./testkit.ts";

const O = "CF-GOVERNANCE-09";
const S = "CF-GOVERNANCE-10";
const KEYS = new Map([["k1", "test-signing-key"]]);
const signer = { key_id: "k1", key: "test-signing-key" };
const build = (dod: string[]): HandoffPacket => buildHandoff({ from: { surface: "omp", session_id: "s1" }, to: { surface: "codex", session_id: null }, goal: "finish", dod, graph_id: "g1", node_id: "n1", prev_event_hash: null });
const packetEvent = (packet: HandoffPacket) => ledgerEvent({ kind: "handoff", writer: "omp", graph_id: "g1", payload: { handoff: packet } });

function fixture(options: { keys?: boolean; substrate?: Partial<Substrate> } = {}) {
	const keys = options.keys === false ? new Map<string, string>() : KEYS;
	return world({
		config: { handoffKeys: keys, handoffKeyId: options.keys === false ? null : "k1" },
		substrate: { verifyHandoffPacket: (packet: unknown) => verifyHandoff(packet, keys), ...options.substrate },
	});
}

async function obligation(lines: string[], tamper = false) {
	const w = fixture();
	w.setGraph("g1", [node("g1", "n1", { claimed_by: "codex" })]);
	const signed = signHandoff(build(lines), signer);
	const packet = tamper ? { ...signed, goal: "something else" } : signed;
	const event = packetEvent(packet);
	w.ledger.push(event);
	await w.harness.observe(event);
	const key = `g1|n1|${packet.handoff_id}`;
	const judgement = (writer: "omp" | "codex", line: string) => {
		const proof = ledgerEvent({ graph_id: "g1", payload: {} });
		w.ledger.push(proof, ledgerEvent({ writer, graph_id: "g1", payload: { action: DOD_JUDGEMENT_ACTION, handoff_id: packet.handoff_id, line, status: "evidenced", evidenceEventIds: [proof.id] } }));
	};
	return { w, key, judgement };
}

test("Given a packet with three lines, when the node completes with one unjudged, then the obligation is breached naming that line.", async () => {
	const { w, key, judgement } = await obligation(["tests pass", "docs written", "reviewed"]);
	judgement("omp", "tests pass");
	judgement("omp", "docs written");
	w.setState("g1", "n1", "completed");
	await w.harness.sweep();
	const record = await w.harness.features.get<DodData>(O, key);
	expect(record?.state).toBe("breached");
	expect(record?.data.verdicts.filter((verdict) => verdict.status === "unmet").map((verdict) => verdict.line)).toEqual(["reviewed"]);
});

test("Given the receiver writes matching events itself and judges its own line, then the judgement is refused and the line stays unmet.", async () => {
	const { w, key, judgement } = await obligation(["tests pass"]);
	judgement("codex", "tests pass");
	expect((await w.harness.act(codex, O, key, "evidence", { lines: [{ line: "tests pass", status: "waived" }] })).ok).toBe(false);
	w.setState("g1", "n1", "completed");
	await w.harness.sweep();
	const record = await w.harness.features.get<DodData>(O, key);
	expect(record?.data.verdicts[0]?.status).toBe("unmet");
});

test("a newer packet signed for another graph does not let the receiver waive its own obligation", async () => {
	const w = fixture();
	w.setGraph("g1", [node("g1", "n1")]);
	const original = signHandoff(build(["tests pass"]), signer);
	const event = packetEvent(original);
	w.ledger.push(event);
	await w.harness.observe(event);
	const later = new Date(Date.parse(original.ts) + 60_000).toISOString();
	w.ledger.push(packetEvent(signHandoff({ ...build(["tests pass"]), graph_id: "g2", ts: later }, signer)));
	const key = `g1|n1|${original.handoff_id}`;
	expect((await w.harness.act(codex, O, key, "waive", {})).ok).toBe(false);
	expect(await stateOf(w, O, key)).toBe("pending");
});

test("Given a packet whose signature does not verify, when observed, then no obligation is opened.", async () => {
	const { w, key } = await obligation(["tests pass"], true);
	expect(await stateOf(w, O, key)).toBeUndefined();
});

test("Given no signing key, when a handoff releases a lease, then a stranded record names the node and reason.", async () => {
	const w = fixture({ keys: false });
	w.setGraph("g1", [node("g1", "n1")]);
	const event = packetEvent(build(["tests pass"]));
	w.ledger.push(event);
	await w.harness.sweep();
	const record = await w.harness.features.get<StrandedData>(S, event.id);
	expect(record?.state).toBe("stranded");
	expect(record?.data).toMatchObject({ nodeId: "n1", reason: "no signing key is configured" });
});

async function stranded(during?: () => void) {
	const reissued: { release_lease?: boolean | undefined; packet: HandoffPacket }[] = [];
	const ledger: ReturnType<typeof packetEvent>[] = [];
	const handoff = (async (input: Parameters<Substrate["handoff"]>[0]) => {
		const packet = signHandoff(buildHandoff({ ...input, prev_event_hash: null }), signer);
		reissued.push({ release_lease: input.release_lease, packet });
		ledger.push(packetEvent(packet));
		during?.();
		return { packet, signed: true, stored: true, event: null, gaps: [] };
	}) as Substrate["handoff"];
	const w = fixture({ substrate: { handoff } });
	w.setGraph("g1", [node("g1", "n1")]);
	const original = packetEvent(build(["tests pass"]));
	w.ledger.push(original);
	await w.harness.sweep();
	return { w, key: original.id, reissued, publish: () => w.ledger.push(...ledger.splice(0)) };
}

test("Given the key is configured later, when the sender reissues, then the receiver can acknowledge the new packet.", async () => {
	const { w, key, reissued, publish } = await stranded();
	await w.harness.act(omp, S, key, "reissue", {});
	publish();
	expect(await stateOf(w, S, key)).toBe("reissued");
	const packet = reissued[0]?.packet;
	expect(verifyHandoff(packet, KEYS).ok).toBe(true);
	const ack = signHandoff({ action: "handoff.ack", handoff_id: packet?.handoff_id ?? "", acked_by: "codex", signature: null }, signer);
	w.ledger.push(ledgerEvent({ surface: "codex", payload: { ...ack } }));
	await w.harness.sweep();
	expect(await stateOf(w, S, key)).toBe("taken_over");
});

test("Given the receiver claims the node while a reissue is in flight, then the record ends taken_over and no second lease change happens.", async () => {
	let claim = () => {};
	const { w, key, reissued, publish } = await stranded(() => claim());
	claim = () => w.setGraph("g1", [node("g1", "n1", { claimed_by: "codex", lease_epoch: 2 })]);
	await w.harness.act(omp, S, key, "reissue", {});
	publish();
	await w.harness.sweep();
	expect(await stateOf(w, S, key)).toBe("taken_over");
	expect(reissued).toHaveLength(1);
	expect(reissued[0]?.release_lease).toBe(false);
});
