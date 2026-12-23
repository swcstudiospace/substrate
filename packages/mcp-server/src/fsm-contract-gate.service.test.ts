/**
 * The FSM contract registry pipeline and run gate (F22, SPE-51540) through the real registry and conformance store over a live index: the publish pipeline is
 * submit, evaluate against the registered corpus and pin only on a pass, and the gate sits on `graph_claim` for a repository bound to a table. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test fsm-contract-gate.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { IndexStore } from "./index-store.ts";
import { UT_LOOP_CONTRACT } from "./loop-conformance.fixtures.ts";
import { LOOP_CONTRACT_UT_ADMISSION, substrateMappedTable, UT_CORPUS_REGISTRATION } from "./loop-conformance-seed.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const describeLive = PG_URL ? describe : describe.skip;
const GOOD = `good-${RUN}`;
const BAD = `bad-${RUN}`;
const REPO_GOOD = `acme/fsm-good-${RUN}`;
const REPO_BAD = `acme/fsm-bad-${RUN}`;
const REPO_FREE = `acme/fsm-free-${RUN}`;
const BINDINGS = JSON.stringify({ [REPO_GOOD]: { project: GOOD, table_name: "loop" }, [REPO_BAD]: { project: BAD, table_name: "loop" } });

describeLive("the FSM contract pipeline against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	const graphs: string[] = [];
	const make = (mode: string) => new Substrate(loadConfig({ SUBSTRATE_PG_URL: PG_URL as string, SUBSTRATE_FSM_CONTRACT: mode, SUBSTRATE_FSM_CONTRACT_BINDINGS: BINDINGS }), { index, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	let n = 0;
	const graphOn = async (substrate: Substrate, repo: string) => {
		n += 1;
		const id = `ut-fsm-${RUN}-${n}`;
		graphs.push(id);
		await substrate.registerGraph({ graph_id: id, repo, nodes: [{ node_id: "n1" }] });
		return id;
	};
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		await index.migrate();
		const registry = index.contractRegistry();
		await registry.registerContractVersion({ contract_id: "loop-contract", major: 1, minor: 0, admission: { admitted_by: LOOP_CONTRACT_UT_ADMISSION } });
		await registry.registerCorpus(UT_CORPUS_REGISTRATION);
	}, 120_000);
	afterAll(async () => {
		for (const id of graphs) await raw`delete from graph_index where graph_id = ${id}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("off answers disabled; a non-operator is refused before anything is stored", async () => {
		expect((await make("off").fsmContractPublish("claude-code", true, {})).body).toMatchObject({ error: "fsm-contract.disabled" });
		expect((await make("off").fsmContractStatus({ project: GOOD, table_name: "loop" })).status).toBe(503);
		const on = make("enforce");
		expect((await on.fsmContractPublish("omp", false, { project: GOOD, table_name: "loop", table_version: "1", table: UT_LOOP_CONTRACT })).body).toMatchObject({ error: "operator-required" });
		expect((await on.fsmContractPublish("claude-code", true, { project: GOOD })).status).toBe(400);
		expect((await on.fsmContractStatus({ project: GOOD, table_name: "loop" })).body).toMatchObject({ status: "unpublished", allowed_to_run: false });
	});

	test("a conformant table is pinned and becomes allowed to run; a republish is fine; a changed artefact at the same version is immutable; an older version is not forward", async () => {
		const on = make("enforce");
		const published = await on.fsmContractPublish("claude-code", true, { project: GOOD, table_name: "loop", table_version: "1", table: UT_LOOP_CONTRACT });
		expect(published).toMatchObject({ status: 200, body: { ok: true, published: true, outcome: "pass", republish: false, walks_passed: 130 } });
		const status = await on.fsmContractStatus({ project: GOOD, table_name: "loop" });
		expect(status.body).toMatchObject({ status: "conformant", allowed_to_run: true, pin: { table_version: "1" }, versions: [{ table_version: "1", pinned_artefact: true, latest_outcome: "pass" }] });
		expect((await on.fsmContractPublish("claude-code", true, { project: GOOD, table_name: "loop", table_version: "1", table: UT_LOOP_CONTRACT })).body).toMatchObject({ published: true, republish: true });
		const changed = { ...UT_LOOP_CONTRACT, version: 99 };
		expect((await on.fsmContractPublish("claude-code", true, { project: GOOD, table_name: "loop", table_version: "1", table: changed })).body).toMatchObject({ error: "version_immutable", current_version: "1" });
		expect((await on.fsmContractPublish("claude-code", true, { project: GOOD, table_name: "loop", table_version: "0.5", table: changed })).body).toMatchObject({ error: "version_not_forward" });
		expect((await on.fsmContractPublish("claude-code", true, { project: GOOD, table_name: "loop", table_version: "v1", table: changed })).body).toMatchObject({ error: "version_invalid" });
	});

	test("a failing table keeps its submission and verdict as evidence and pins nothing", async () => {
		const on = make("enforce");
		const result = await on.fsmContractPublish("claude-code", true, { project: BAD, table_name: "loop", table_version: "1", table: substrateMappedTable() });
		expect(result.body).toMatchObject({ ok: true, published: false, outcome: "fail" });
		expect((result.body.failing_walk_ids as string[]).length).toBeGreaterThan(0);
		expect((await on.fsmContractStatus({ project: BAD, table_name: "loop" })).body).toMatchObject({ status: "unpublished", allowed_to_run: false });
		expect((await index.conformance().submissions(BAD)).length).toBe(1);
	});

	test("enforce: a claim in a repository bound to a conformant table is granted; bound to an unpublished one it is refused before the lease; an unbound repository is untouched; status by repo", async () => {
		const on = make("enforce");
		const good = await graphOn(on, REPO_GOOD);
		expect((await on.claimNode(good, "n1", "omp", "s-1", "omp")).claimed).toBe(true);
		const bad = await graphOn(on, REPO_BAD);
		const refused = await on.claimNode(bad, "n1", "omp", "s-1", "omp");
		expect(refused).toMatchObject({ claimed: false, reason: "fsm-contract-not-conformant", fsm_contract_advisory: { status: "unpublished", project: BAD } });
		expect((await index.readNode(bad, "n1"))?.claimed_by ?? null).toBeNull();
		const free = await graphOn(on, REPO_FREE);
		expect((await on.claimNode(free, "n1", "omp", "s-1", "omp")).claimed).toBe(true);
		expect((await on.fsmContractStatus({ repo: REPO_BAD.toUpperCase() })).body).toMatchObject({ bound: true, project: BAD, status: "unpublished" });
		expect((await on.fsmContractStatus({ repo: REPO_FREE })).status).toBe(404);
	});

	test("shadow grants the claim and says what would have refused; off is unchanged", async () => {
		const shadow = make("shadow");
		const bad = await graphOn(shadow, REPO_BAD);
		const granted = await shadow.claimNode(bad, "n1", "omp", "s-1", "omp");
		expect(granted).toMatchObject({ claimed: true, fsm_contract_advisory: { status: "unpublished" } });
		const off = make("off");
		const other = await graphOn(off, REPO_BAD);
		const plain = await off.claimNode(other, "n1", "omp", "s-1", "omp");
		expect(plain.claimed).toBe(true);
		expect(plain.fsm_contract_advisory).toBeUndefined();
	});

	test("a malformed binding refuses the boot", () => {
		expect(() => loadConfig({ SUBSTRATE_FSM_CONTRACT_BINDINGS: '{"a":{"project":"p"}}' })).toThrow(/SUBSTRATE_FSM_CONTRACT_BINDINGS/);
	});
});
