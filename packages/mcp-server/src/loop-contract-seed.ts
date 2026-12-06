/**
 * Loop Contract v1 seed (FSM Program SB-1, SPE-45202): the first citizens
 * of the contract registry — the contract version itself, declared from
 * the live envelope, and substrate's own FSM tables pinned against it.
 *
 * The v1 contract is what the code already speaks: the loop transition
 * envelope (`loop-event.ts`, schema version "1", phases `LOOP_PHASES`),
 * the planning-phase table (`loop-phase-states.ts`: `LOOP_PHASE_STATES` +
 * `PHASE_TRANSITIONS`) and the shared guard catalogue
 * (`loop-guard-registry.ts`: `GUARD_NAMES` at `GUARD_REGISTRY_VERSION`).
 * Each pin's artefact is the canonical JSON of that table, so the digest
 * in the registry is recomputed from the live code every time the seed
 * runs — a code change to a table changes its artefact, and re-running
 * the seed re-pins it as a new registration rather than drifting silently.
 *
 * Sibling projects register their own tables through their own programs
 * (program default Q3); this seed registers substrate's, and only
 * substrate's. The mappings registry ships empty for substrate: its own
 * dialect is the reference, so it has nothing to map from.
 *
 * Run it against a live index with the operator-run
 * `packages/mcp-server/src/contract-seed-run.ts`.
 */
import { LOOP_PHASES, LOOP_TRANSITION_ACTION, LOOP_TRANSITION_SCHEMA_VERSION } from "./loop-event.ts";
import { GUARD_NAMES, GUARD_REGISTRY_VERSION, type GuardName } from "./loop-guard-registry.ts";
import { LOOP_PHASE_STATES, PHASE_TRANSITIONS } from "./loop-phase-states.ts";
import {
	canonicalContractJson,
	contractArtefactDigest,
	LOOP_CONTRACT_ID,
	type ContractRegistry,
	type ContractTablePinRow,
} from "./loop-contract-registry.ts";

/** The project name substrate registers its own tables under. */
export const SUBSTRATE_PROJECT = "agent-substrate";

/** Table names of substrate's first citizens, as pinned. */
export const SUBSTRATE_TABLES = {
	phaseStates: "loop-phase-states",
	guardRegistry: "loop-guard-registry",
	transitionEnvelope: "loop-transition-envelope",
} as const;

/** The canonical artefact text of the planning-phase table, from the live code. */
export function phaseStatesArtefact(): string {
	return canonicalContractJson({
		kind: "fsm-table",
		table: SUBSTRATE_TABLES.phaseStates,
		version: "1",
		states: [...LOOP_PHASE_STATES],
		transitions: PHASE_TRANSITIONS,
	});
}

/** The canonical artefact text of the shared guard catalogue, from the live code. */
export function guardCatalogueArtefact(): string {
	return canonicalContractJson({
		kind: "guard-catalogue",
		table: SUBSTRATE_TABLES.guardRegistry,
		version: GUARD_REGISTRY_VERSION,
		guards: [...GUARD_NAMES],
	});
}

/** The canonical artefact text of the loop transition envelope, from the live code. */
export function transitionEnvelopeArtefact(): string {
	return canonicalContractJson({
		kind: "event-envelope",
		table: SUBSTRATE_TABLES.transitionEnvelope,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
		action: LOOP_TRANSITION_ACTION,
		phases: [...LOOP_PHASES],
	});
}

/** The declared spec of one shared guard, as registered in the catalogue (mirrors `loop-guard-registry.ts`). */
export function guardSpec(name: GuardName): Record<string, unknown> {
	const reads: Record<GuardName, string[]> = {
		"evidence-present": ["evidenceRefs"],
		"lease-valid": ["leaseExpiresAtMs", "nowMs"],
		"anchor-verified": ["anchorVerified"],
	};
	const satisfiedWhen: Record<GuardName, string> = {
		"evidence-present": "at least one evidence ref is non-empty",
		"lease-valid": "the lease expires strictly after nowMs",
		"anchor-verified": "anchorVerified is true",
	};
	return { name, version: GUARD_REGISTRY_VERSION, reads: reads[name], satisfied_when: satisfiedWhen[name], fail_closed: true };
}

/** What {@link seedLoopContractV1} registered, for the caller's receipt. */
export interface LoopContractSeedResult {
	contract_id: string;
	version: { major: number; minor: number };
	pins: ContractTablePinRow[];
	guards: string[];
}

/**
 * Register contract v1.0 (with the declared admission `admittedBy`), pin
 * substrate's three tables against it, and put the shared guard
 * catalogue. Idempotent: re-running re-registers nothing that is already
 * identical, and re-pins a table whose artefact changed in code.
 */
export async function seedLoopContractV1(registry: ContractRegistry, admittedBy: string): Promise<LoopContractSeedResult> {
	await registry.registerContractVersion(
		{ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 0, admission: { admitted_by: admittedBy } },
		admittedBy,
	);
	const pinInputs = [
		{ table_name: SUBSTRATE_TABLES.phaseStates, table_version: "1", artefact: phaseStatesArtefact() },
		{ table_name: SUBSTRATE_TABLES.guardRegistry, table_version: GUARD_REGISTRY_VERSION, artefact: guardCatalogueArtefact() },
		{ table_name: SUBSTRATE_TABLES.transitionEnvelope, table_version: LOOP_TRANSITION_SCHEMA_VERSION, artefact: transitionEnvelopeArtefact() },
	];
	const pins: ContractTablePinRow[] = [];
	for (const pin of pinInputs) {
		pins.push(
			await registry.pinTableVersion(
				{
					project: SUBSTRATE_PROJECT,
					table_name: pin.table_name,
					table_version: pin.table_version,
					contract_id: LOOP_CONTRACT_ID,
					contract_major: 1,
					contract_minor: 0,
					artefact: pin.artefact,
					digest: contractArtefactDigest(pin.artefact),
				},
				admittedBy,
			),
		);
	}
	const guards: string[] = [];
	for (const name of GUARD_NAMES) {
		await registry.putGuard({ contract_id: LOOP_CONTRACT_ID, contract_major: 1, guard_name: name, spec: guardSpec(name) }, admittedBy);
		guards.push(name);
	}
	return { contract_id: LOOP_CONTRACT_ID, version: { major: 1, minor: 0 }, pins, guards };
}
