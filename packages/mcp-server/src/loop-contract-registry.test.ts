/**
 * `loop-contract-registry`: the Loop Contract registry over the in-memory
 * driver (FSM Program SB-1, SPE-45202).
 *
 * Proved here: a contract minor registers auto-admitted while a new major
 * without a declared admission is refused typed `major_not_admitted` (and
 * with one, registers); versions only move forward; a table pin whose
 * digest is not the SHA-256 of its artefact is refused typed
 * `digest_mismatch` with nothing stored; a pin against an unregistered
 * contract version is refused `unknown_contract`; a redaction-seeded
 * artefact is refused `redaction_refused` naming the firing rule, never
 * the value; re-pinning a table replaces the current pin and is itself
 * reported as a registration; a guard re-put with a different spec under
 * the same major is refused, an identical one is idempotent; a mapping
 * re-put with a different target is refused; every write reports a
 * registration record whose payload carries `action:
 * "loop.contract.register"`; the snapshot lists a pin on an old major in
 * its `drift` section, with its age.
 */
import { describe, expect, test } from "bun:test";
import {
	ContractRegistry,
	ContractRegistryError,
	contractArtefactDigest,
	InMemoryContractRegistryDriver,
	LOOP_CONTRACT_ID,
	LOOP_CONTRACT_REGISTER_ACTION,
	publisherDigest,
	type ContractRegistrationRecord,
} from "./loop-contract-registry.ts";
import { UT_CONFORMANCE_CORPUS, UT_CONFORMANCE_CORPUS_DIGEST, UT_GUARD_CATALOGUE, UT_GUARD_CATALOGUE_DIGEST, UT_LOOP_CONTRACT, UT_LOOP_CONTRACT_DIGEST } from "./loop-conformance.fixtures.ts";

const FIXED_NOW = new Date("2026-12-06T00:00:00.000Z");

function makeRegistry(records: ContractRegistrationRecord[] = []) {
	const registry = new ContractRegistry(new InMemoryContractRegistryDriver(), {
		now: () => FIXED_NOW,
		emit: (record) => {
			records.push(record);
		},
	});
	return { registry, records };
}

async function catchContract(run: () => Promise<unknown>): Promise<ContractRegistryError> {
	try {
		await run();
	} catch (error) {
		if (error instanceof ContractRegistryError) return error;
		throw error;
	}
	throw new Error("expected a ContractRegistryError, but the call succeeded");
}

const ARTEFACT = JSON.stringify({ kind: "fsm-table", table: "example", states: ["A", "B"], transitions: { A: ["B"], B: [] } });

async function registryWithV1() {
	const made = makeRegistry();
	await made.registry.registerContractVersion({
		contract_id: LOOP_CONTRACT_ID,
		major: 1,
		minor: 0,
		admission: { admitted_by: "gate:test" },
	});
	return made;
}

describe("ContractRegistry version admission", () => {
	test("a new major without a declared admission is refused typed, and nothing is stored", async () => {
		const { registry, records } = makeRegistry();
		const error = await catchContract(() => registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 0 }));
		expect(error.rule).toBe("major_not_admitted");
		expect(await registry.listVersions(LOOP_CONTRACT_ID)).toEqual([]);
		expect(records).toEqual([]);
	});

	test("a new major with a declared admission registers, and the registration is reported", async () => {
		const { registry, records } = makeRegistry();
		const row = await registry.registerContractVersion(
			{ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 0, admission: { admitted_by: "gate:test" } },
			"test-actor",
		);
		expect(row.status).toBe("admitted");
		expect(row.admitted_by).toBe("gate:test");
		expect(records).toHaveLength(1);
		expect(records[0]?.artefact_kind).toBe("version");
		expect(records[0]?.payload["action"]).toBe(LOOP_CONTRACT_REGISTER_ACTION);
		expect(records[0]?.payload["ref"]).toBe(`${LOOP_CONTRACT_ID}@1.0`);
	});

	test("a minor under the current major is auto-admitted; re-registering is idempotent and silent", async () => {
		const { registry, records } = await registryWithV1();
		const minor = await registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 1 });
		expect(minor.admitted_by).toBe("auto:minor");
		const again = await registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 1 });
		expect(again).toEqual(minor);
		// One report for 1.0, one for 1.1; the idempotent re-register reports nothing.
		expect(records).toHaveLength(2);
	});

	test("versions only move forward: an unregistered older version is refused", async () => {
		const { registry } = await registryWithV1();
		await registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 2 });
		const error = await catchContract(() => registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 1 }));
		expect(error.rule).toBe("bad_request");
	});

	test("a second major also needs its own admission", async () => {
		const { registry } = await registryWithV1();
		const error = await catchContract(() => registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 2, minor: 0 }));
		expect(error.rule).toBe("major_not_admitted");
		const row = await registry.registerContractVersion({
			contract_id: LOOP_CONTRACT_ID,
			major: 2,
			minor: 0,
			admission: { admitted_by: "gate:test-2" },
		});
		expect(row.major).toBe(2);
	});
});

describe("ContractRegistry table pins", () => {
	test("a pin against an unregistered contract version is refused unknown_contract", async () => {
		const { registry } = makeRegistry();
		const error = await catchContract(() =>
			registry.pinTableVersion({
				project: "agent-example",
				table_name: "example",
				table_version: "1",
				contract_id: LOOP_CONTRACT_ID,
				contract_major: 1,
				contract_minor: 0,
				artefact: ARTEFACT,
				digest: contractArtefactDigest(ARTEFACT),
			}),
		);
		expect(error.rule).toBe("unknown_contract");
	});

	test("put/get round trip: the pin is stored under its digest and reported", async () => {
		const { registry, records } = await registryWithV1();
		const digest = contractArtefactDigest(ARTEFACT);
		const pin = await registry.pinTableVersion({
			project: "agent-example",
			table_name: "example",
			table_version: "1",
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 1,
			contract_minor: 0,
			artefact: ARTEFACT,
			digest,
		});
		expect(pin.digest).toBe(digest);
		expect(await registry.getPin("agent-example", "example")).toEqual(pin);
		const pinRecord = records.find((record) => record.artefact_kind === "table-pin");
		expect(pinRecord?.digest).toBe(digest);
		expect(pinRecord?.payload["action"]).toBe(LOOP_CONTRACT_REGISTER_ACTION);
	});

	test("a digest that is not the artefact's SHA-256 is refused digest_mismatch, with nothing stored", async () => {
		const { registry } = await registryWithV1();
		const wrong = contractArtefactDigest("some other artefact");
		const error = await catchContract(() =>
			registry.pinTableVersion({
				project: "agent-example",
				table_name: "example",
				table_version: "1",
				contract_id: LOOP_CONTRACT_ID,
				contract_major: 1,
				contract_minor: 0,
				artefact: ARTEFACT,
				digest: wrong,
			}),
		);
		expect(error.rule).toBe("digest_mismatch");
		const missing = await catchContract(() => registry.getPin("agent-example", "example"));
		expect(missing.rule).toBe("not_found");
	});

	test("a redaction-seeded artefact is refused typed with the rule name, never the value", async () => {
		const { registry } = await registryWithV1();
		const seeded = JSON.stringify({ kind: "fsm-table", note: "password: hunter2value" });
		const error = await catchContract(() =>
			registry.pinTableVersion({
				project: "agent-example",
				table_name: "example",
				table_version: "1",
				contract_id: LOOP_CONTRACT_ID,
				contract_major: 1,
				contract_minor: 0,
				artefact: seeded,
				digest: contractArtefactDigest(seeded),
			}),
		);
		expect(error.rule).toBe("redaction_refused");
		expect(error.message).toContain("password");
		expect(error.message).not.toContain("hunter2value");
	});

	test("re-pinning a table replaces the current pin", async () => {
		const { registry } = await registryWithV1();
		await registry.registerContractVersion({ contract_id: LOOP_CONTRACT_ID, major: 1, minor: 1 });
		await registry.pinTableVersion({
			project: "agent-example",
			table_name: "example",
			table_version: "1",
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 1,
			contract_minor: 0,
			artefact: ARTEFACT,
			digest: contractArtefactDigest(ARTEFACT),
		});
		const repin = await registry.pinTableVersion({
			project: "agent-example",
			table_name: "example",
			table_version: "2",
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 1,
			contract_minor: 1,
			artefact: ARTEFACT,
			digest: contractArtefactDigest(ARTEFACT),
		});
		expect(repin.table_version).toBe("2");
		expect(repin.contract_minor).toBe(1);
		const snapshot = await registry.snapshot(LOOP_CONTRACT_ID);
		expect(snapshot.pins).toHaveLength(1);
	});
});

describe("ContractRegistry guards and mappings", () => {
	test("a guard put under an unregistered major is refused unknown_contract", async () => {
		const { registry } = makeRegistry();
		const error = await catchContract(() =>
			registry.putGuard({ contract_id: LOOP_CONTRACT_ID, contract_major: 1, guard_name: "g", spec: { name: "g" } }),
		);
		expect(error.rule).toBe("unknown_contract");
	});

	test("a guard is idempotent for the same spec and refuses a changed spec under the same major", async () => {
		const { registry, records } = await registryWithV1();
		const spec = { name: "evidence-present", reads: ["evidenceRefs"] };
		const first = await registry.putGuard({ contract_id: LOOP_CONTRACT_ID, contract_major: 1, guard_name: "evidence-present", spec });
		const again = await registry.putGuard({ contract_id: LOOP_CONTRACT_ID, contract_major: 1, guard_name: "evidence-present", spec });
		expect(again).toEqual(first);
		const error = await catchContract(() =>
			registry.putGuard({
				contract_id: LOOP_CONTRACT_ID,
				contract_major: 1,
				guard_name: "evidence-present",
				spec: { name: "evidence-present", reads: ["somethingElse"] },
			}),
		);
		expect(error.rule).toBe("digest_mismatch");
		expect(records.filter((record) => record.artefact_kind === "guard")).toHaveLength(1);
	});

	test("a mapping is idempotent for the same target and refuses a moved target under the same major", async () => {
		const { registry } = await registryWithV1();
		const input = {
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 1,
			from_project: "agent-swarm",
			from_state: "RUNNING",
			to_project: "agent-substrate",
			to_state: "PHASE_EXECUTING",
		};
		const first = await registry.putMapping(input);
		expect(await registry.putMapping(input)).toEqual(first);
		const error = await catchContract(() => registry.putMapping({ ...input, to_state: "PHASE_IN_REVIEW" }));
		expect(error.rule).toBe("bad_request");
	});
});

describe("ContractRegistry snapshot and drift", () => {
	test("a pin on an old major shows in the drift section with its age; a current pin does not", async () => {
		const { registry } = await registryWithV1();
		await registry.pinTableVersion({
			project: "agent-laggard",
			table_name: "example",
			table_version: "1",
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 1,
			contract_minor: 0,
			artefact: ARTEFACT,
			digest: contractArtefactDigest(ARTEFACT),
		});
		await registry.registerContractVersion({
			contract_id: LOOP_CONTRACT_ID,
			major: 2,
			minor: 0,
			admission: { admitted_by: "gate:test-2" },
		});
		await registry.pinTableVersion({
			project: "agent-current",
			table_name: "example",
			table_version: "3",
			contract_id: LOOP_CONTRACT_ID,
			contract_major: 2,
			contract_minor: 0,
			artefact: ARTEFACT,
			digest: contractArtefactDigest(ARTEFACT),
		});
		const twoHoursLater = FIXED_NOW.getTime() + 2 * 60 * 60 * 1000;
		const snapshot = await registry.snapshot(LOOP_CONTRACT_ID, twoHoursLater);
		expect(snapshot.current_version).toEqual({ major: 2, minor: 0 });
		expect(snapshot.pins).toHaveLength(2);
		expect(snapshot.drift.stale_pins).toHaveLength(1);
		const stale = snapshot.drift.stale_pins[0];
		expect(stale?.project).toBe("agent-laggard");
		expect(stale?.pinned_contract_major).toBe(1);
		expect(stale?.current_contract_major).toBe(2);
		expect(stale?.age_ms).toBe(2 * 60 * 60 * 1000);
	});

	test("an empty registry snapshots to a null current version and no drift", async () => {
		const { registry } = makeRegistry();
		const snapshot = await registry.snapshot(LOOP_CONTRACT_ID);
		expect(snapshot.current_version).toBeNull();
		expect(snapshot.versions).toEqual([]);
		expect(snapshot.drift.stale_pins).toEqual([]);
	});
});

describe("ContractRegistry corpora (SB-3)", () => {
	const CORPUS_SOURCE = { repo: "swcstudiospace/ultrathink", ref: "origin/main", path: "contracts/loop-contract/conformance-corpus.json" };

	async function registryWithLoopContract() {
		const made = makeRegistry();
		await made.registry.registerContractVersion({
			contract_id: "loop-contract",
			major: 1,
			minor: 0,
			admission: { admitted_by: "gate:UT-3 publication (claude-ultrathink PR #416)" },
		});
		return made;
	}

	test("the committed UT fixtures verify under the publisher's digest rule", () => {
		expect(publisherDigest(UT_CONFORMANCE_CORPUS)).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect(publisherDigest(UT_LOOP_CONTRACT)).toBe(UT_LOOP_CONTRACT_DIGEST);
		expect(publisherDigest(UT_GUARD_CATALOGUE)).toBe(UT_GUARD_CATALOGUE_DIGEST);
		expect(UT_CONFORMANCE_CORPUS["digest"]).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
	});

	test("registerCorpus stores the verified corpus and reports a corpus registration", async () => {
		const { registry, records } = await registryWithLoopContract();
		const row = await registry.registerCorpus({
			contract_id: "loop-contract",
			corpus_version: 1,
			fsm_schema_version: 3,
			body: UT_CONFORMANCE_CORPUS,
			source: CORPUS_SOURCE,
		});
		expect(row.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect(row.corpus_version).toBe(1);
		const corpusRecord = records.find((record) => record.artefact_kind === "corpus");
		expect(corpusRecord?.payload["action"]).toBe(LOOP_CONTRACT_REGISTER_ACTION);
		expect(corpusRecord?.ref).toBe("loop-contract/corpus@1");
		expect(corpusRecord?.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		const read = await registry.corpus("loop-contract", 1);
		expect(read?.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect(read === null ? -1 : (read.body["walks"] as unknown[]).length).toBe(130);
		expect((await registry.corpora("loop-contract")).length).toBe(1);
	});

	test("re-registering the same corpus is idempotent and reports no second registration", async () => {
		const { registry, records } = await registryWithLoopContract();
		const input = { contract_id: "loop-contract", corpus_version: 1, fsm_schema_version: 3, body: UT_CONFORMANCE_CORPUS, source: CORPUS_SOURCE };
		await registry.registerCorpus(input);
		const before = records.filter((record) => record.artefact_kind === "corpus").length;
		const again = await registry.registerCorpus(input);
		expect(again.digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect(records.filter((record) => record.artefact_kind === "corpus").length).toBe(before);
	});

	test("a corpus against an unregistered contract is refused unknown_contract", async () => {
		const { registry } = makeRegistry();
		const error = await catchContract(() =>
			registry.registerCorpus({ contract_id: "loop-contract", corpus_version: 1, fsm_schema_version: 3, body: UT_CONFORMANCE_CORPUS, source: CORPUS_SOURCE }),
		);
		expect(error.rule).toBe("unknown_contract");
	});

	test("a body whose declared digest does not recompute is refused digest_mismatch, nothing stored", async () => {
		const { registry } = await registryWithLoopContract();
		const tampered = { ...UT_CONFORMANCE_CORPUS, fsmSchemaVersion: 3, walks: [] };
		const error = await catchContract(() =>
			registry.registerCorpus({ contract_id: "loop-contract", corpus_version: 1, fsm_schema_version: 3, body: tampered, source: CORPUS_SOURCE }),
		);
		expect(error.rule).toBe("digest_mismatch");
		expect(await registry.corpus("loop-contract", 1)).toBeNull();
	});

	test("the same corpus version under a different digest is refused — a registered corpus never changes in place", async () => {
		const { registry } = await registryWithLoopContract();
		await registry.registerCorpus({ contract_id: "loop-contract", corpus_version: 1, fsm_schema_version: 3, body: UT_CONFORMANCE_CORPUS, source: CORPUS_SOURCE });
		const altered = { ...UT_CONFORMANCE_CORPUS, walks: (UT_CONFORMANCE_CORPUS["walks"] as unknown[]).slice(1) };
		const alteredBody = { ...altered, digest: publisherDigest(altered) };
		const error = await catchContract(() =>
			registry.registerCorpus({ contract_id: "loop-contract", corpus_version: 1, fsm_schema_version: 3, body: alteredBody, source: CORPUS_SOURCE }),
		);
		expect(error.rule).toBe("digest_mismatch");
	});

	test("an artefact naming a different contract or version is refused bad_request", async () => {
		const { registry } = await registryWithLoopContract();
		const error = await catchContract(() =>
			registry.registerCorpus({ contract_id: "loop-contract", corpus_version: 2, fsm_schema_version: 3, body: UT_CONFORMANCE_CORPUS, source: CORPUS_SOURCE }),
		);
		expect(error.rule).toBe("bad_request");
	});
});
