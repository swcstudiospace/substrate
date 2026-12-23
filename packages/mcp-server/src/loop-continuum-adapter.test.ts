/**
 * `loop-continuum-adapter` (Wave 4): the pure mapping is proved offline —
 * contract state_map coverage, intra-active no-ops, blocked origin via
 * BLOCK/RESUME, the rework sequence shape, and the empty-evidence LAND
 * refusal (guard G1) at the pure-mapping level. The live smoke is
 * env-guarded (`CONTINUUM_LIVE_SMOKE=1`) and skips cleanly when the Texas
 * plane is unreachable.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOP_PHASE_STATES } from "./loop-phase-states.ts";
import {
	deriveNodeId,
	isEnabled,
	kernelStateFor,
	mappedPhaseStates,
	planKernelEvents,
	sanitiseSegment,
} from "./loop-continuum-adapter.ts";

const AT = "2026-12-23T00:00:00.000Z";
const ev = (from_state: string, to_state: string, evidence_refs: string[] = []) => ({
	graph_id: "g-test",
	node_id: "n-test",
	from_state,
	to_state,
	evidence_refs,
});

describe("contract state_map coverage", () => {
	test("every PHASE_* state maps to a kernel state", () => {
		for (const state of LOOP_PHASE_STATES) {
			expect(kernelStateFor(state)).toBeDefined();
		}
		expect(mappedPhaseStates()).toEqual([...LOOP_PHASE_STATES]);
	});

	test("the vendored contract's PHASE_* entries match the adapter map", () => {
		const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "loop-continuum-contract.json"), "utf8");
		const contract = JSON.parse(raw) as { state_map: Record<string, string> };
		for (const state of LOOP_PHASE_STATES) {
			expect(contract.state_map[state]).toBe(kernelStateFor(state));
		}
		expect(contract.state_map["PHASE_QUEUED"]).toBe("proposed");
		expect(contract.state_map["PHASE_AUDITED"]).toBe("landed");
		expect(contract.state_map["PHASE_BLOCKED"]).toBe("held");
	});

	test("an unknown state is refused, never guessed", () => {
		const plan = planKernelEvents(ev("PHASE_NOPE", "PHASE_DISCUSSED"), AT);
		expect(plan.kind).toBe("refused");
		const plan2 = planKernelEvents(ev("PHASE_QUEUED", "PHASE_WHATEVER"), AT);
		expect(plan2.kind).toBe("refused");
	});
});

describe("mapping decisions", () => {
	test("QUEUED -> DISCUSSED is ACTIVATE", () => {
		const plan = planKernelEvents(ev("PHASE_QUEUED", "PHASE_DISCUSSED"), AT);
		expect(plan.kind).toBe("events");
		if (plan.kind === "events") expect(plan.events.map((e) => e.type)).toEqual(["ACTIVATE"]);
	});

	test("intra-active moves are documented no-ops", () => {
		for (const [from, to] of [
			["PHASE_DISCUSSED", "PHASE_PLANNED"],
			["PHASE_PLANNED", "PHASE_EXECUTING"],
			["PHASE_EXECUTING", "PHASE_IN_REVIEW"],
			["PHASE_IN_REVIEW", "PHASE_MERGED"],
		] as const) {
			const plan = planKernelEvents(ev(from, to), AT);
			expect(plan.kind).toBe("noop");
		}
	});

	test("blocked entry is BLOCK and exit is RESUME (origin recorded by the machine)", () => {
		const block = planKernelEvents(ev("PHASE_EXECUTING", "PHASE_BLOCKED"), AT);
		expect(block.kind).toBe("events");
		if (block.kind === "events") expect(block.events.map((e) => e.type)).toEqual(["BLOCK"]);
		// Whatever the GSPL resume target, the kernel event is RESUME to the origin.
		for (const target of ["PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_IN_REVIEW"]) {
			const resume = planKernelEvents(ev("PHASE_BLOCKED", target), AT);
			expect(resume.kind).toBe("events");
			if (resume.kind === "events") expect(resume.events.map((e) => e.type)).toEqual(["RESUME"]);
		}
	});

	test("the rework edge is HOLD(kind=rework) + REPROPOSE + ACTIVATE", () => {
		const plan = planKernelEvents(ev("PHASE_IN_REVIEW", "PHASE_EXECUTING"), AT);
		expect(plan.kind).toBe("events");
		if (plan.kind === "events") {
			expect(plan.events.map((e) => e.type)).toEqual(["HOLD", "REPROPOSE", "ACTIVATE"]);
			const hold = plan.events[0];
			expect(hold?.type === "HOLD" && hold.reason).toContain("kind=rework");
		}
	});

	test("empty-evidence LAND is refused at the pure-mapping level (guard G1)", () => {
		const plan = planKernelEvents(ev("PHASE_MERGED", "PHASE_AUDITED", []), AT);
		expect(plan.kind).toBe("refused");
		if (plan.kind === "refused") {
			expect(plan.event).toBe("LAND");
			expect(plan.why).toContain("G1");
		}
		const withEvidence = planKernelEvents(ev("PHASE_MERGED", "PHASE_AUDITED", ["audit://signoff-x"]), AT);
		expect(withEvidence.kind).toBe("events");
		if (withEvidence.kind === "events") expect(withEvidence.events.map((e) => e.type)).toEqual(["LAND"]);
	});

	test("node identity is sanitised (no dots or whitespace in either segment)", () => {
		expect(sanitiseSegment("a.b c\td")).toBe("a-b-c-d");
		expect(deriveNodeId("g.1 x", "n.2")).toBe("g-1-x/n-2");
	});

	test("the adapter is inert unless SUBSTRATE_CONTINUUM_ADAPTER is exactly '1'", () => {
		expect(isEnabled({})).toBe(false);
		expect(isEnabled({ SUBSTRATE_CONTINUUM_ADAPTER: "0" })).toBe(false);
		expect(isEnabled({ SUBSTRATE_CONTINUUM_ADAPTER: "true" })).toBe(false);
		expect(isEnabled({ SUBSTRATE_CONTINUUM_ADAPTER: "1" })).toBe(true);
	});
});

describe("live smoke (env-guarded)", () => {
	test.skipIf(process.env.CONTINUUM_LIVE_SMOKE !== "1")("guard shape against the live plane", async () => {
		process.env.SUBSTRATE_CONTINUUM_ADAPTER = "1";
		const adapter = await import("./loop-continuum-adapter.ts");
		adapter.initContinuumAdapter();
		const graph = `subw4-smoke-${Date.now()}`;
		const node = "smoke-guard";
		const activate = adapter.mirrorLoopTransition({ graph_id: graph, node_id: node, from_state: "PHASE_QUEUED", to_state: "PHASE_DISCUSSED", evidence_refs: [] });
		expect(activate.some((r) => !r.refused)).toBe(true);
		const refused = adapter.mirrorLoopTransition({ graph_id: graph, node_id: node, from_state: "PHASE_MERGED", to_state: "PHASE_AUDITED", evidence_refs: [] });
		expect(refused[0]?.refused).toBe(true);
		const landed = adapter.mirrorLoopTransition({ graph_id: graph, node_id: node, from_state: "PHASE_MERGED", to_state: "PHASE_AUDITED", evidence_refs: ["audit://smoke"] });
		expect(landed.some((r) => !r.refused && r.toState === "landed")).toBe(true);
	});
});
