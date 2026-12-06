/**
 * The Loop Contract registry's Postgres driver, proven against a real
 * Postgres with the same behaviours the in-memory driver passes
 * (`loop-contract-registry.test.ts`). These skip unless a database is
 * given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test loop-contract-registry.pg
 *
 * The tables are the real migrations (steps 54–57). The contract id and
 * project names are namespaced to one run by a marker, so a shared
 * database keeps the rows the cases wrote; point the variable at a
 * disposable database.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";
import { ContractRegistryError, contractArtefactDigest, type ContractRegistry } from "./loop-contract-registry.ts";
import { UT_CONFORMANCE_CORPUS, UT_CONFORMANCE_CORPUS_DIGEST } from "./loop-conformance.fixtures.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const MARKER = `ut-lc-${Date.now().toString(36)}`;
const CONTRACT = `${MARKER}-contract`;
const PROJECT = `${MARKER}-project`;

const describeLive = PG_URL ? describe : describe.skip;

describeLive("the contract registry against a live index", () => {
	let index: IndexStore;
	let registry: ContractRegistry;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		registry = index.contractRegistry();
	});

	afterAll(async () => {
		await index.close().catch(() => undefined);
	});

	test("the admission gate, pins, guards, mappings and drift hold over SQL", async () => {
		// The gate holds over the real driver too.
		const refused = await registry
			.registerContractVersion({ contract_id: CONTRACT, major: 1, minor: 0 })
			.then(() => null)
			.catch((error: unknown) => error);
		expect(refused).toBeInstanceOf(ContractRegistryError);
		expect((refused as ContractRegistryError).rule).toBe("major_not_admitted");

		await registry.registerContractVersion({ contract_id: CONTRACT, major: 1, minor: 0, admission: { admitted_by: "gate:pg-test" } });

		const artefact = JSON.stringify({ kind: "fsm-table", table: "example", states: ["A", "B"] });
		const pin = await registry.pinTableVersion({
			project: PROJECT,
			table_name: "example",
			table_version: "1",
			contract_id: CONTRACT,
			contract_major: 1,
			contract_minor: 0,
			artefact,
			digest: contractArtefactDigest(artefact),
		});
		expect(pin.digest).toBe(contractArtefactDigest(artefact));
		expect(await registry.getPin(PROJECT, "example")).toEqual(pin);

		await registry.putGuard({
			contract_id: CONTRACT,
			contract_major: 1,
			guard_name: "evidence-present",
			spec: { name: "evidence-present", reads: ["evidenceRefs"] },
		});
		await registry.putMapping({
			contract_id: CONTRACT,
			contract_major: 1,
			from_project: PROJECT,
			from_state: "A",
			to_project: "agent-substrate",
			to_state: "PHASE_QUEUED",
		});

		await registry.registerContractVersion({ contract_id: CONTRACT, major: 2, minor: 0, admission: { admitted_by: "gate:pg-test-2" } });
		const snapshot = await registry.snapshot(CONTRACT);
		expect(snapshot.current_version).toEqual({ major: 2, minor: 0 });
		expect(snapshot.versions).toHaveLength(2);
		expect(snapshot.pins).toHaveLength(1);
		// Guards and mappings are listed for the current major (2), which has none yet.
		expect(snapshot.guards).toEqual([]);
		expect(snapshot.mappings).toEqual([]);
		expect(snapshot.drift.stale_pins).toHaveLength(1);
		expect(snapshot.drift.stale_pins[0]?.project).toBe(PROJECT);
		expect(snapshot.drift.stale_pins[0]?.pinned_contract_major).toBe(1);
	});
});

describeLive("the corpus registration against a live index (SB-3)", () => {
	let index: IndexStore;
	let registry: ContractRegistry;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		registry = index.contractRegistry();
	});

	afterAll(async () => {
		await index.close().catch(() => undefined);
	});

	test("the verified UT corpus round-trips through migration 59", async () => {
		await registry.registerContractVersion({
			contract_id: "loop-contract",
			major: 1,
			minor: 0,
			admission: { admitted_by: "gate:pg-test" },
		});
		const row = await registry.registerCorpus({
			contract_id: "loop-contract",
			corpus_version: 1,
			fsm_schema_version: 3,
			body: UT_CONFORMANCE_CORPUS,
			source: { repo: "swcstudiospace/ultrathink", ref: "origin/main", marker: MARKER },
		});
		expect(row.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		const read = await registry.corpus("loop-contract", 1);
		expect(read?.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect(read === null ? -1 : (read.body["walks"] as unknown[]).length).toBe(130);
		expect(read?.source["repo"]).toBe("swcstudiospace/ultrathink");
		const again = await registry.registerCorpus({
			contract_id: "loop-contract",
			corpus_version: 1,
			fsm_schema_version: 3,
			body: UT_CONFORMANCE_CORPUS,
			source: { repo: "swcstudiospace/ultrathink", ref: "origin/main", marker: MARKER },
		});
		expect(again.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect((await registry.corpora("loop-contract")).length).toBe(1);
	});
});
