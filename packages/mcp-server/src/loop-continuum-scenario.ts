/**
 * Scenario driver for the Substrate continuum adapter (Wave 4).
 *
 * Drives the LOCAL FIXTURE state (`loop-continuum.fixtures.ts`) through the
 * adapter's mirror functions against the Texas continuum plane. Never
 * touches the live Substrate service or the live loop.
 *
 * Usage (adapter must be enabled):
 *   SUBSTRATE_CONTINUUM_ADAPTER=1 bun loop-continuum-scenario.ts \
 *     <conformance-drive.json> <roles.json> <proof-drive.json>
 *
 * Two graphs are driven, both suffixed with the run's UTC timestamp:
 *   - the conformance graph (guard / holds / block / repropose nodes);
 *   - the proof graph (5 fixture-driven nodes under a separate prefix).
 * Steps driven through `driveEvent` (raw kernel events: fabricated-ref
 * LAND attempts, HOLD/RESUME, GATE_REJECT/REPROPOSE/ACTIVATE, post-land
 * attempts) are labelled `via: "driveEvent"` in the drive log; steps driven
 * by mirroring fixture GSPL events are labelled `via: "fixture"`, and HTIL
 * steps `via: "htil-fixture"`. Refusals are recorded as
 * `{ refused: true, event, why, node_id }` step objects.
 */
import { writeFileSync } from "node:fs";
import {
	deriveNodeId,
	driveEvent,
	initContinuumAdapter,
	isEnabled,
	mirrorHtilAnswered,
	mirrorHtilOpen,
	mirrorLoopTransition,
	nodeState,
	type MirrorResult,
} from "./loop-continuum-adapter.ts";
import { BACKBONE_TO_MERGED, fixtureChain, fixtureEvent, htilFixture } from "./loop-continuum.fixtures.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";

const now = (): string => new Date().toISOString();
const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z";
const GRAPH = `subw4-${stamp}`;
const PROOF = `subw4p-${stamp}`;
const TITLE = "substrate wave4 scenario";
const OWNER = "substrate";

interface Step {
	node_id: string;
	via: string;
	[key: string]: unknown;
}

function resultSteps(nodeId: string, via: string, results: MirrorResult[], label: string): Step[] {
	return results.map((r) => ({
		node_id: nodeId,
		via,
		label,
		event: r.refused ? `${r.event} (refused)` : r.event,
		refused: r.refused,
		...(r.refused ? { refused_event: { refused: true, event: r.event, why: r.why ?? "" } } : {}),
		...(r.why ? { why: r.why } : {}),
		...(r.seq !== undefined ? { seq: r.seq } : {}),
		...(r.toState ? { to_state: r.toState } : {}),
		...(r.noop ? { noop: true } : {}),
	}));
}

/** Refusals in the exact drive-log shape: {refused:true, event, why} + node id. */
function refusalSteps(nodeId: string, via: string, results: MirrorResult[], label: string): Step[] {
	const out: Step[] = [];
	for (const s of resultSteps(nodeId, via, results, label)) {
		out.push(s);
		if (s.refused === true) {
			out.push({ node_id: nodeId, via, label, refused: true, event: `${(s as { event: string }).event}`.replace(/ \(refused\)$/, ""), why: String(s.why ?? "") });
		}
	}
	return out;
}

function driveFixture(steps: Step[], ev: LoopTransitionEvent): MirrorResult[] {
	const nodeId = deriveNodeId(ev.graph_id, ev.node_id);
	const results = mirrorLoopTransition(ev);
	steps.push(...refusalSteps(nodeId, "fixture", results, `${ev.from_state}->${ev.to_state}`));
	return results;
}

function driveRaw(steps: Step[], nodeId: string, event: Parameters<typeof driveEvent>[3], label: string): MirrorResult {
	const r = driveEvent(nodeId, TITLE, OWNER, event);
	steps.push(...refusalSteps(nodeId, "driveEvent", [r], label));
	return r;
}

function finalState(nodeId: string): Record<string, unknown> {
	return nodeState(nodeId);
}

interface NodeLog {
	node_id: string;
	role: string;
	steps: Step[];
	final: Record<string, unknown>;
}

function runConformance(): { nodes: NodeLog[]; roles: Record<string, string> } {
	const nodes: NodeLog[] = [];
	const roles: Record<string, string> = {};

	// --- guard node -------------------------------------------------------
	{
		const name = "guard";
		const nodeId = deriveNodeId(GRAPH, name);
		roles.guard = nodeId;
		const steps: Step[] = [];
		for (const ev of fixtureChain(GRAPH, name, [...BACKBONE_TO_MERGED])) driveFixture(steps, ev);
		// Audit attempt with empty evidence -> LAND refused (recorded).
		driveFixture(steps, fixtureEvent(GRAPH, name, "PHASE_MERGED", "PHASE_AUDITED", []));
		// Fabricated-ref LAND attempt via driveEvent -> refused (recorded).
		driveRaw(steps, nodeId, { type: "LAND", at: now(), evidenceRef: "ledger://receipts/rcpt-fabricated-w4" }, "LAND fabricated ref");
		// Audit fixture with real evidence -> receipt seeded -> LAND.
		driveFixture(steps, fixtureEvent(GRAPH, name, "PHASE_MERGED", "PHASE_AUDITED", [`audit://signoff-${name}`]));
		// Post-land attempts -> both refused (landed is terminal).
		driveRaw(steps, nodeId, { type: "ACTIVATE", at: now() }, "ACTIVATE post-land");
		driveRaw(steps, nodeId, { type: "RESUME", at: now() }, "RESUME post-land");
		nodes.push({ node_id: nodeId, role: "guard", steps, final: finalState(nodeId) });
	}

	// --- block node (pure fixture GSPL path) ------------------------------
	{
		const name = "block";
		const nodeId = deriveNodeId(GRAPH, name);
		roles.block = nodeId;
		const steps: Step[] = [];
		const states = [
			"PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING",
			"PHASE_BLOCKED", "PHASE_EXECUTING", "PHASE_IN_REVIEW", "PHASE_MERGED", "PHASE_AUDITED",
		];
		for (const ev of fixtureChain(GRAPH, name, states, [`audit://signoff-${name}`])) driveFixture(steps, ev);
		nodes.push({ node_id: nodeId, role: "block", steps, final: finalState(nodeId) });
	}

	// --- holds node ---------------------------------------------------------
	{
		const name = "holds";
		const nodeId = deriveNodeId(GRAPH, name);
		roles.holds = nodeId;
		const steps: Step[] = [];
		for (const ev of fixtureChain(GRAPH, name, ["PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED"])) driveFixture(steps, ev);
		const htil = htilFixture(GRAPH, name, "Approve the hold-test scope?");
		steps.push(...refusalSteps(nodeId, "htil-fixture", [mirrorHtilOpen(htil)], "HTIL open -> GATE"));
		driveRaw(steps, nodeId, { type: "HOLD", at: now(), reason: "scenario hold while gated" }, "HOLD while gated");
		driveRaw(steps, nodeId, { type: "RESUME", at: now() }, "RESUME to gated origin");
		steps.push(...refusalSteps(nodeId, "htil-fixture", [mirrorHtilAnswered({ ...htil, note: "answered in scenario" })], "HTIL answered -> GATE_APPROVE"));
		for (const ev of fixtureChain(GRAPH, name, ["PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_IN_REVIEW", "PHASE_MERGED", "PHASE_AUDITED"], [`audit://signoff-${name}`])) {
			driveFixture(steps, ev);
		}
		nodes.push({ node_id: nodeId, role: "holds", steps, final: finalState(nodeId) });
	}

	// --- repropose node -----------------------------------------------------
	{
		const name = "repropose";
		const nodeId = deriveNodeId(GRAPH, name);
		roles.repropose = nodeId;
		const steps: Step[] = [];
		for (const ev of fixtureChain(GRAPH, name, ["PHASE_QUEUED", "PHASE_DISCUSSED"])) driveFixture(steps, ev);
		const htil = htilFixture(GRAPH, name, "Approve the repropose-test scope?");
		steps.push(...refusalSteps(nodeId, "htil-fixture", [mirrorHtilOpen(htil)], "HTIL open -> GATE"));
		driveRaw(steps, nodeId, { type: "GATE_REJECT", at: now(), reason: "scope rejected in scenario" }, "GATE_REJECT");
		driveRaw(steps, nodeId, { type: "REPROPOSE", at: now(), note: "reproposed after gate reject" }, "REPROPOSE");
		driveRaw(steps, nodeId, { type: "ACTIVATE", at: now() }, "ACTIVATE after repropose");
		for (const ev of fixtureChain(GRAPH, name, ["PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_IN_REVIEW", "PHASE_MERGED", "PHASE_AUDITED"], [`audit://signoff-${name}`])) {
			driveFixture(steps, ev);
		}
		nodes.push({ node_id: nodeId, role: "repropose", steps, final: finalState(nodeId) });
	}

	return { nodes, roles };
}

function runProof(): NodeLog[] {
	const nodes: NodeLog[] = [];
	const mk = (name: string, role: string, states: string[], extra?: (steps: Step[], nodeId: string) => void) => {
		const nodeId = deriveNodeId(PROOF, name);
		const steps: Step[] = [];
		for (const ev of fixtureChain(PROOF, name, states, [`audit://signoff-${name}`])) driveFixture(steps, ev);
		if (extra) extra(steps, nodeId);
		nodes.push({ node_id: nodeId, role, steps, final: finalState(nodeId) });
	};

	// 1. straight-through audited
	mk("p-straight", "straight", [...BACKBONE_TO_MERGED, "PHASE_AUDITED"]);
	// 2. blocked -> resumed -> audited
	mk("p-blocked-resumed", "blocked-resumed", [
		"PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING",
		"PHASE_BLOCKED", "PHASE_EXECUTING", "PHASE_IN_REVIEW", "PHASE_MERGED", "PHASE_AUDITED",
	]);
	// 3. blocked left held
	mk("p-blocked-held", "blocked-held", ["PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_BLOCKED"]);
	// 4. HTIL-gated left gated
	{
		const name = "p-gated";
		const nodeId = deriveNodeId(PROOF, name);
		const steps: Step[] = [];
		for (const ev of fixtureChain(PROOF, name, ["PHASE_QUEUED", "PHASE_DISCUSSED"])) driveFixture(steps, ev);
		steps.push(...refusalSteps(nodeId, "htil-fixture", [mirrorHtilOpen(htilFixture(PROOF, name, "Proof gate: proceed?"))], "HTIL open -> GATE (left gated)"));
		nodes.push({ node_id: nodeId, role: "gated-held", steps, final: finalState(nodeId) });
	}
	// 5. rework node: IN_REVIEW -> EXECUTING edge, then onward to audited
	mk("p-rework", "rework", [
		"PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_IN_REVIEW",
		"PHASE_EXECUTING", "PHASE_IN_REVIEW", "PHASE_MERGED", "PHASE_AUDITED",
	]);

	return nodes;
}

function main(): void {
	if (!isEnabled()) throw new Error("SUBSTRATE_CONTINUUM_ADAPTER must be '1' to run the scenario");
	initContinuumAdapter();
	const [drivePath, rolesPath, proofPath] = process.argv.slice(2);
	if (!drivePath || !rolesPath || !proofPath) throw new Error("usage: loop-continuum-scenario.ts <drive.json> <roles.json> <proof.json>");
	const conformance = runConformance();
	const proof = runProof();
	writeFileSync(drivePath, `${JSON.stringify({ graph_id: GRAPH, generated_at: now(), nodes: conformance.nodes }, null, 1)}\n`);
	writeFileSync(rolesPath, `${JSON.stringify(conformance.roles, null, 1)}\n`);
	writeFileSync(proofPath, `${JSON.stringify({ graph_id: PROOF, generated_at: now(), nodes: proof }, null, 1)}\n`);
	console.log(JSON.stringify({ graph_id: GRAPH, proof_graph_id: PROOF, conformance: conformance.nodes.map((n) => ({ node: n.node_id, state: n.final.state, transitions: n.final.transitions })), proof: proof.map((n) => ({ node: n.node_id, state: n.final.state, transitions: n.final.transitions })) }, null, 1));
}

main();
