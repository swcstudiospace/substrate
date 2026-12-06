/**
 * `loop-contract-seed`: contract v1's first citizens (FSM Program SB-1,
 * SPE-45202).
 *
 * Proved here: the seed registers contract v1.0 with its declared
 * admission, pins substrate's three tables (phase states, guard
 * catalogue, transition envelope) with digests recomputed from the live
 * code, and puts the three shared guards; the seeded snapshot shows the
 * current version, all three pins and all three guards with no drift;
 * re-running the seed is idempotent; and a fixture consumer still pinned
 * to a synthetic old major after a v2 admission shows in the drift
 * section — the SB-1 done-when, at fixture scale.
 */
import { describe, expect, test } from "bun:test";
import {
	ContractRegistry,
	contractArtefactDigest,
	InMemoryContractRegistryDriver,
	LOOP_CONTRACT_ID,
} from "./loop-contract-registry.ts";
import { guardCatalogueArtefact, phaseStatesArtefact, seedLoopContractV1, SUBSTRATE_TABLES, transitionEnvelopeArtefact } from "./loop-contract-seed.ts";
import { GUARD_NAMES } from "./loop-guard-registry.ts";

const FIXED_NOW = new Date("2026-12-06T00:00:00.000Z");

function makeRegistry() {
	return new ContractRegistry(new InMemoryContractRegistryDriver(), { now: () => FIXED_NOW });
}

describe("seedLoopContractV1", () => {
	test("registers v1.0, substrate's three pins and the guard catalogue, with no drift", async () => {
		const registry = makeRegistry();
		const result = await seedLoopContractV1(registry, "gate:SB-1/SPE-45202");
		expect(result.version).toEqual({ major: 1, minor: 0 });
		expect(result.pins.map((pin) => pin.table_name).sort()).toEqual(
			[SUBSTRATE_TABLES.guardRegistry, SUBSTRATE_TABLES.phaseStates, SUBSTRATE_TABLES.transitionEnvelope].sort(),
		);
		expect(result.guards).toEqual([...GUARD_NAMES]);

		const snapshot = await registry.snapshot(LOOP_CONTRACT_ID);
		expect(snapshot.current_version).toEqual({ major: 1, minor: 0 });
		expect(snapshot.versions).toHaveLength(1);
		expect(snapshot.versions[0]?.admitted_by).toBe("gate:SB-1/SPE-45202");
		expect(snapshot.pins).toHaveLength(3);
		expect(snapshot.guards.map((guard) => guard.guard_name)).toEqual([...GUARD_NAMES].sort());
		expect(snapshot.mappings).toEqual([]);
		expect(snapshot.drift.stale_pins).toEqual([]);
	});

	test("the pins' digests are the SHA-256 of the artefacts the live code produces", async () => {
		const registry = makeRegistry();
		const result = await seedLoopContractV1(registry, "gate:SB-1/SPE-45202");
		const byTable = new Map(result.pins.map((pin) => [pin.table_name, pin.digest]));
		expect(byTable.get(SUBSTRATE_TABLES.phaseStates)).toBe(contractArtefactDigest(phaseStatesArtefact()));
		expect(byTable.get(SUBSTRATE_TABLES.guardRegistry)).toBe(contractArtefactDigest(guardCatalogueArtefact()));
		expect(byTable.get(SUBSTRATE_TABLES.transitionEnvelope)).toBe(contractArtefactDigest(transitionEnvelopeArtefact()));
	});

	test("re-running the seed is idempotent", async () => {
		const registry = makeRegistry();
		const first = await seedLoopContractV1(registry, "gate:SB-1/SPE-45202");
		const second = await seedLoopContractV1(registry, "gate:SB-1/SPE-45202");
		expect(second.pins).toEqual(first.pins);
		const snapshot = await registry.snapshot(LOOP_CONTRACT_ID);
		expect(snapshot.versions).toHaveLength(1);
		expect(snapshot.pins).toHaveLength(3);
		expect(snapshot.guards).toHaveLength(3);
	});

	test("a fixture consumer pinned to a synthetic old major shows as drift once v2 is admitted", async () => {
		const registry = makeRegistry();
		await seedLoopContractV1(registry, "gate:SB-1/SPE-45202");
		const fixtureArtefact = JSON.stringify({ kind: "fsm-table", table: "fixture", states: ["X"] });
		await registry.pinTableVersion({
			project: "agent-fixture",
			table_name: "fixture-table",
			table_version: "0",
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 1,
			contract_minor: 0,
			artefact: fixtureArtefact,
			digest: contractArtefactDigest(fixtureArtefact),
		});
		await registry.registerContractVersion({
			contract_id: LOOP_CONTRACT_ID,
			major: 2,
			minor: 0,
			admission: { admitted_by: "gate:fixture-v2" },
		});
		const snapshot = await registry.snapshot(LOOP_CONTRACT_ID, FIXED_NOW.getTime() + 60_000);
		expect(snapshot.drift.stale_pins.map((pin) => pin.project).sort()).toEqual(["agent-fixture", "agent-substrate", "agent-substrate", "agent-substrate"].sort());
		const fixture = snapshot.drift.stale_pins.find((pin) => pin.project === "agent-fixture");
		expect(fixture?.pinned_contract_major).toBe(1);
		expect(fixture?.current_contract_major).toBe(2);
		expect(fixture?.age_ms).toBe(60_000);
	});
});
