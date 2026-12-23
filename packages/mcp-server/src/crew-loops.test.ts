import { describe, expect, test } from "bun:test";
import { crewPhaseOf, parseCrewMode, parseCrewPhaseRequires, planCrew, seamsFor, seamVerdict, type PacketFacts } from "./crew-loops.ts";

describe("mode and requirements", () => {
	test("off unless shadow or enforce", () => {
		expect(["", "on", " SHADOW", "Enforce"].map(parseCrewMode)).toEqual(["off", "off", "shadow", "enforce"]);
	});
	test("per-phase requirements parse; an unknown phase, a bad token, more than 20 tokens or a non-object are refused", () => {
		expect(parseCrewPhaseRequires(undefined)).toMatchObject({ ok: true });
		const ok = parseCrewPhaseRequires('{"verify":["shell","git"],"discuss":["model:long-context"]}');
		expect(ok.ok && ok.value.get("verify")).toEqual(["git", "shell"]);
		for (const bad of ["{", "[]", '{"deploy":["x"]}', '{"verify":["Bad Token"]}', `{"verify":${JSON.stringify(Array.from({ length: 21 }, (_, i) => `c${i}`))}}`]) expect(parseCrewPhaseRequires(bad).ok).toBe(false);
	});
});

describe("phase nodes and seams", () => {
	test("a phase node is <loop>/<phase>; nothing else is; a loop id with a slash takes the last segment", () => {
		expect(crewPhaseOf("l1/plan")).toEqual({ loop: "l1", phase: "plan" });
		expect(crewPhaseOf("a/b/verify")).toEqual({ loop: "a/b", phase: "verify" });
		for (const bad of ["plan", "l1/Plan", "l1/plan/x", "l1/deploy", "l1/"]) expect(crewPhaseOf(bad)).toBeNull();
	});
	test("a seam is a requires or gated_by edge to an earlier phase of the same loop; blocks, cross-loop, same-phase and backward edges are not", () => {
		const edges = [
			{ from_node: "l/verify", to_node: "l/execute", kind: "requires" },
			{ from_node: "l/verify", to_node: "l/plan", kind: "gated_by" },
			{ from_node: "l/verify", to_node: "l/ship", kind: "requires" },
			{ from_node: "l/verify", to_node: "l/verify", kind: "requires" },
			{ from_node: "l/verify", to_node: "other/plan", kind: "requires" },
			{ from_node: "l/verify", to_node: "l/discuss", kind: "blocks" },
			{ from_node: "l/execute", to_node: "l/plan", kind: "requires" },
		];
		expect(seamsFor(edges, "l/verify")).toEqual(["l/execute", "l/plan"]);
		expect(seamsFor(edges, "plain-node")).toEqual([]);
	});
	test("a crew plans its nodes and requires edges; a subset is allowed; order and size are enforced", () => {
		expect(planCrew("l1", ["plan", "execute", "verify"])).toEqual({ ok: true, value: { nodes: ["l1/plan", "l1/execute", "l1/verify"], edges: [{ from_node: "l1/execute", to_node: "l1/plan", kind: "requires" }, { from_node: "l1/verify", to_node: "l1/execute", kind: "requires" }] } });
		for (const bad of [["plan"], ["execute", "plan"], ["plan", "plan"], ["plan", "deploy"], "plan"]) expect(planCrew("l1", bad).ok).toBe(false);
		expect(planCrew("a/b", ["plan", "execute"]).ok).toBe(false);
	});
});

describe("seam verdict", () => {
	const claimant = { surface: "muse", session_id: "s-2" };
	const packet = (over: Partial<PacketFacts> = {}): PacketFacts => ({ event_id: "evt_1", verified: true, to_surface: "muse", to_session: null, dod_count: 2, anchored: true, from_surface: "omp", sender_claimed: true, acked: true, ...over });
	test("no packet, then each contract failure in order", () => {
		expect(seamVerdict([], claimant, false)).toEqual({ ok: false, reason: "no-packet" });
		expect(seamVerdict([packet({ verified: false })], claimant, false)).toMatchObject({ reason: "packet-unverified" });
		expect(seamVerdict([packet({ to_surface: "hermes" })], claimant, false)).toMatchObject({ reason: "wrong-receiver" });
		expect(seamVerdict([packet({ to_session: "s-9" })], claimant, false)).toMatchObject({ reason: "wrong-receiver" });
		expect(seamVerdict([packet({ dod_count: 0 })], claimant, false)).toMatchObject({ reason: "contract-gaps" });
		expect(seamVerdict([packet({ anchored: false })], claimant, false)).toMatchObject({ reason: "contract-gaps" });
		expect(seamVerdict([packet({ sender_claimed: false })], claimant, false)).toMatchObject({ reason: "sender-not-holder" });
	});
	test("the acknowledgement is demanded only when asked for", () => {
		expect(seamVerdict([packet({ acked: false })], claimant, false)).toEqual({ ok: true, packet_event_id: "evt_1" });
		expect(seamVerdict([packet({ acked: false })], claimant, true)).toMatchObject({ ok: false, reason: "unacked" });
		expect(seamVerdict([packet({ to_session: "s-2" })], claimant, true).ok).toBe(true);
	});
	test("any passing packet wins; otherwise the newest packet's reason is reported", () => {
		expect(seamVerdict([packet({ event_id: "new", verified: false }), packet({ event_id: "old" })], claimant, false)).toEqual({ ok: true, packet_event_id: "old" });
		expect(seamVerdict([packet({ event_id: "new", dod_count: 0 }), packet({ event_id: "old", verified: false })], claimant, false)).toEqual({ ok: false, reason: "contract-gaps", packet_event_id: "new" });
	});
});
