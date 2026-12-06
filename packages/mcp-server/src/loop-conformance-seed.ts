/**
 * The SB-3 seed artefacts (FSM Program SB-3, SPE-45219): what the
 * operator-run `conformance-seed-run.ts` registers and submits, kept
 * as data + pure builders so the phase's tests evaluate exactly what
 * the seed would file.
 *
 * - The corpus registration: Ultrathink's UT-3 corpus (the fixtures
 *   in `loop-conformance.fixtures.ts`, fetched from origin/main and
 *   digest-verified) under contract `loop-contract` — the artefacts'
 *   own identity. SB-1's `gspl-loop-contract` (substrate's live
 *   envelope) is a different contract and stays untouched.
 * - The reference submission: the UT-3 contract artefact itself, as
 *   a table — the harness self-test; it must pass 130/130.
 * - Substrate's own submission: substrate's planning-phase table
 *   (`loop-phase-states.ts`, the dialect of record) mapped into the
 *   contract dialect through {@link SUBSTRATE_STATE_MAPPINGS}, with
 *   events synthesized only where the contract dialect has the edge.
 *   The omissions are declared in {@link SUBSTRATE_MAPPING_NOTES};
 *   the verdict is whatever the corpus says — expected: the backbone
 *   passes, the HTIL / pause / audit-self-loop walks fail. That is a
 *   dialect-coverage finding, not a defect in either table.
 */
import { publisherDigest } from "./loop-contract-registry.ts";
import { UT_CONFORMANCE_CORPUS, UT_GUARD_CATALOGUE_DIGEST, UT_LOOP_CONTRACT_DIGEST } from "./loop-conformance.fixtures.ts";
import { LOOP_PHASE_STATES, PHASE_TRANSITIONS, type LoopPhaseState } from "./loop-phase-states.ts";

/** The contract identity the UT-3 artefacts name for themselves. */
export const LOOP_CONTRACT_UT_ID = "loop-contract";
/** The admission declared when the seed registers `loop-contract` major 1. */
export const LOOP_CONTRACT_UT_ADMISSION = "UT-3 publication (claude-ultrathink PR #416); SB-3 hosting admission (SPE-45219)";
/** The corpus version SB-3 registers (the artefact's own `version`). */
export const LOOP_CONTRACT_CORPUS_VERSION = 1;

/** Where the corpus artefact came from, recorded on its registry row. */
export const UT_CORPUS_SOURCE: Record<string, unknown> = {
	repo: "swcstudiospace/ultrathink",
	ref: "origin/main",
	path: "contracts/loop-contract/conformance-corpus.json",
	fetched: "2026-12-07",
	contract_digest: UT_LOOP_CONTRACT_DIGEST,
	guard_catalogue_digest: UT_GUARD_CATALOGUE_DIGEST,
};

/** The corpus registration input the seed files (the fixture body, verbatim). */
export const UT_CORPUS_REGISTRATION = {
	contract_id: LOOP_CONTRACT_UT_ID,
	corpus_version: LOOP_CONTRACT_CORPUS_VERSION,
	fsm_schema_version: 3,
	body: UT_CONFORMANCE_CORPUS,
	source: UT_CORPUS_SOURCE,
};

/** Substrate's planning-phase states in the contract dialect: substrate state → contract state. */
export const SUBSTRATE_STATE_MAPPINGS: ReadonlyArray<{ from_state: LoopPhaseState; to_state: string }> = [
	{ from_state: "PHASE_QUEUED", to_state: "ready" },
	{ from_state: "PHASE_DISCUSSED", to_state: "discussing" },
	{ from_state: "PHASE_PLANNED", to_state: "planning" },
	{ from_state: "PHASE_EXECUTING", to_state: "executing" },
	{ from_state: "PHASE_BLOCKED", to_state: "blocked" },
	{ from_state: "PHASE_IN_REVIEW", to_state: "verifying" },
	{ from_state: "PHASE_MERGED", to_state: "completed" },
	{ from_state: "PHASE_AUDITED", to_state: "cleaned-up" },
];

const CONTRACT_STATE_OF: ReadonlyMap<LoopPhaseState, string> = new Map(SUBSTRATE_STATE_MAPPINGS.map((mapping) => [mapping.from_state, mapping.to_state]));

/**
 * The contract event for a substrate edge, where the contract dialect
 * has one. Edges absent here are the declared omissions: substrate's
 * fall-into-`PHASE_BLOCKED` edges (the contract reaches `blocked` only
 * through HTIL resolution), `PHASE_BLOCKED`'s resumes (the contract's
 * `restore` leaves `paused`, a state substrate does not have), and
 * every HTIL / pause / audit-self-loop move (substrate's dialect has
 * no such states and forbids self-loops).
 */
const EVENT_FOR_EDGE: ReadonlyMap<string, string> = new Map([
	["PHASE_QUEUED>PHASE_DISCUSSED", "attempt(Discuss)"],
	["PHASE_DISCUSSED>PHASE_PLANNED", "attempt(Plan)"],
	["PHASE_PLANNED>PHASE_EXECUTING", "attempt(Execute)"],
	["PHASE_EXECUTING>PHASE_IN_REVIEW", "attempt(Verify)"],
	["PHASE_IN_REVIEW>PHASE_EXECUTING", "attempt(Execute)"],
	["PHASE_IN_REVIEW>PHASE_MERGED", "confirmShip"],
	["PHASE_MERGED>PHASE_AUDITED", "cleanup"],
]);

/** The omissions declared on substrate's submission, verbatim. */
export const SUBSTRATE_MAPPING_NOTES: readonly string[] = [
	"Dialect mapping: substrate's planning-phase states (loop-phase-states.ts) mapped to the contract dialect through the SB-1 registry mappings registered by the seed; events synthesized only where the contract dialect has the edge.",
	"Omitted: every fall-into-PHASE_BLOCKED edge — the contract dialect reaches `blocked` only via resolve(HTIL); substrate's dialect has no HTIL states.",
	"Omitted: PHASE_BLOCKED resume edges — the contract's `restore` event leaves `paused`, and substrate's dialect has no paused state.",
	"Omitted: recordAudit self-loops (verifying, blocked) — substrate's dialect forbids self-loops by construction.",
	"Omitted: the HTIL scenario family (open(HTIL) / resolve(HTIL) / escalate(HTIL)) and the paused/restore family — no corresponding states exist in substrate's planning-phase dialect. The corpus verdict on those walks is expected to fail; that is the dialect-coverage finding this submission exists to record.",
];

/**
 * Substrate's own table in the contract dialect, as a publisher
 * artefact (digest computed under the publisher's rule over the body
 * below). Built from `PHASE_TRANSITIONS` so it can never drift from
 * the dialect of record: an edge with no synthesized event is an
 * omission, never an invented transition.
 */
export function substrateMappedTable(): Record<string, unknown> {
	const transitions: Array<{ from: string; event: string; to: string[]; recorded: boolean }> = [];
	for (const from of LOOP_PHASE_STATES) {
		for (const to of PHASE_TRANSITIONS[from]) {
			const event = EVENT_FOR_EDGE.get(`${from}>${to}`);
			if (event === undefined) continue;
			const mappedFrom = CONTRACT_STATE_OF.get(from) as string;
			const mappedTo = CONTRACT_STATE_OF.get(to) as string;
			const existing = transitions.find((transition) => transition.from === mappedFrom && transition.event === event);
			if (existing !== undefined) {
				if (!existing.to.includes(mappedTo)) existing.to.push(mappedTo);
			} else {
				transitions.push({ from: mappedFrom, event, to: [mappedTo], recorded: true });
			}
		}
	}
	const body: Record<string, unknown> = {
		contract: LOOP_CONTRACT_UT_ID,
		artefact: "fsm-table",
		version: 1,
		fsmSchemaVersion: 3,
		lifecycles: SUBSTRATE_STATE_MAPPINGS.map((mapping) => mapping.to_state),
		transitions,
	};
	return { ...body, digest: publisherDigest(body) };
}
