/**
 * `loop-conformance`: the hosted federated-conformance runner (FSM
 * Program SB-3, SPE-45219), over the in-memory driver with the SB-1
 * registry's in-memory driver as the corpus source.
 *
 * Proved here: the UT-3 reference table passes the real corpus
 * 130/130 (the harness self-test); a deliberately broken fixture
 * table (the reference minus its cleanup transition) fails with
 * the cleanup walks named; substrate's own mapped table records
 * its honest verdict — the backbone walks pass, the HTIL / pause /
 * recordAudit families fail, as its declared omissions say;
 * submission intake refuses a digest mismatch, a bad shape and
 * redaction-shaped content with typed errors and stores nothing;
 * verdicts are stored and reported as `loop.conformance.*` records
 * naming the corpus digest.
 */
import { describe, expect, test } from "bun:test";
import { ContractRegistry, InMemoryContractRegistryDriver, publisherDigest } from "./loop-contract-registry.ts";
import {
	ConformanceError,
	evaluateTable,
	InMemoryConformanceDriver,
	LoopConformance,
	parseCorpus,
	parseFsmTable,
	type ConformanceRecord,
} from "./loop-conformance.ts";
import { UT_CONFORMANCE_CORPUS, UT_CONFORMANCE_CORPUS_DIGEST, UT_LOOP_CONTRACT } from "./loop-conformance.fixtures.ts";
import { LOOP_CONTRACT_UT_ADMISSION, substrateMappedTable, SUBSTRATE_MAPPING_NOTES, UT_CORPUS_REGISTRATION } from "./loop-conformance-seed.ts";

const FIXED_NOW = new Date("2026-12-07T00:00:00.000Z");

async function catchConformance(run: () => Promise<unknown>): Promise<ConformanceError> {
	try {
		await run();
	} catch (error) {
		if (error instanceof ConformanceError) return error;
		throw error;
	}
	throw new Error("expected a ConformanceError, but the call succeeded");
}

async function makeHosted(records: ConformanceRecord[] = []) {
	const registry = new ContractRegistry(new InMemoryContractRegistryDriver(), { now: () => FIXED_NOW });
	await registry.registerContractVersion({
		contract_id: "loop-contract",
		major: 1,
		minor: 0,
		admission: { admitted_by: LOOP_CONTRACT_UT_ADMISSION },
	});
	await registry.registerCorpus(UT_CORPUS_REGISTRATION);
	const conformance = new LoopConformance(new InMemoryConformanceDriver(), {
		now: () => FIXED_NOW,
		corpus: (contractId, corpusVersion) => registry.corpus(contractId, corpusVersion),
		emit: (record) => {
			records.push(record);
		},
	});
	return { registry, conformance, records };
}

const CORPUS_REF = { contract_id: "loop-contract", corpus_version: 1 };

describe("the evaluator against the real UT-3 corpus", () => {
	const corpus = parseCorpus(UT_CONFORMANCE_CORPUS);

	test("the reference table passes 130/130 — the harness self-test", () => {
		const result = evaluateTable(parseFsmTable(UT_LOOP_CONTRACT), corpus);
		expect(result.walks_total).toBe(130);
		expect(result.walks_passed).toBe(130);
		expect(result.failures).toEqual([]);
	});

	test("a deliberately broken fixture table fails with its walks named", () => {
		const brokenBody: Record<string, unknown> = {
			...UT_LOOP_CONTRACT,
			transitions: (UT_LOOP_CONTRACT["transitions"] as Array<Record<string, unknown>>).filter((transition) => transition["event"] !== "cleanup"),
		};
		const broken = parseFsmTable({ ...brokenBody, digest: publisherDigest(brokenBody) });
		const result = evaluateTable(broken, corpus);
		expect(result.walks_passed).toBeLessThan(130);
		const failingIds = result.failures.map((failure) => failure.walk_id);
		expect(failingIds).toContain("cell-completed-cleanup");
		expect(failingIds).toContain("scenario-golden-path");
		for (const failure of result.failures) {
			expect(failure.walk.steps.some((step) => step.event === "cleanup")).toBe(true);
		}
	});

	test("substrate's mapped table records its honest verdict: backbone passes, HTIL/pause/audit families fail", () => {
		const result = evaluateTable(parseFsmTable(substrateMappedTable()), corpus);
		const failingIds = new Set(result.failures.map((failure) => failure.walk_id));
		// The backbone the mapping covers.
		expect(failingIds.has("scenario-verify-loop-back")).toBe(false);
		expect(failingIds.has("cell-ready-attempt-discuss")).toBe(false);
		expect(failingIds.has("cell-discussing-attempt-plan")).toBe(false);
		expect(failingIds.has("cell-planning-attempt-execute")).toBe(false);
		// The declared omissions, failing as the submission's notes say they will.
		expect(failingIds.has("scenario-htil-round-trip")).toBe(true);
		expect(failingIds.has("cell-verifying-open-htil")).toBe(true);
		expect(failingIds.has("cell-verifying-recordaudit")).toBe(true);
		expect(result.walks_passed).toBeGreaterThan(0);
		expect(result.walks_passed).toBeLessThan(130);
	});
});

describe("submission intake + hosted evaluation (SB-3.2/SB-3.3)", () => {
	test("the reference submission evaluates to a pass verdict, ledgered as records", async () => {
		const { conformance, records } = await makeHosted();
		const submission = await conformance.submitTable({
			project: "claude-ultrathink",
			table_name: "loop-contract",
			contract_id: "loop-contract",
			table_version: "1",
			table: UT_LOOP_CONTRACT,
		});
		const verdict = await conformance.evaluate(submission.submission_id, CORPUS_REF);
		expect(verdict.outcome).toBe("pass");
		expect(verdict.walks_total).toBe(130);
		expect(verdict.walks_passed).toBe(130);
		expect(verdict.corpus_digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);
		expect(records.map((record) => record.action)).toEqual(["loop.conformance.submit", "loop.conformance.verdict"]);
		expect(records[1]?.payload["failing_walk_ids"]).toEqual([]);
	});

	test("substrate's submission evaluates to its honest fail verdict with the failing walks stored", async () => {
		const { conformance } = await makeHosted();
		const submission = await conformance.submitTable({
			project: "agent-substrate",
			table_name: "loop-phase-states",
			contract_id: "loop-contract",
			table_version: "1",
			table: substrateMappedTable(),
			notes: [...SUBSTRATE_MAPPING_NOTES],
		});
		const verdict = await conformance.evaluate(submission.submission_id, CORPUS_REF);
		expect(verdict.outcome).toBe("fail");
		expect(verdict.failing_walks.map((failure) => failure.walk_id)).toContain("scenario-htil-round-trip");
		const stored = await conformance.verdicts({ project: "agent-substrate", outcome: "fail" });
		expect(stored.length).toBe(1);
		expect(stored[0]?.failing_walks[0]?.walk.id).toBe(stored[0]?.failing_walks[0]?.walk_id);
	});

	test("resubmitting the same table is idempotent — one submission, one record", async () => {
		const { conformance, records } = await makeHosted();
		const input = { project: "claude-ultrathink", table_name: "loop-contract", contract_id: "loop-contract", table_version: "1", table: UT_LOOP_CONTRACT };
		const first = await conformance.submitTable(input);
		const second = await conformance.submitTable(input);
		expect(second.submission_id).toBe(first.submission_id);
		expect(records.filter((record) => record.action === "loop.conformance.submit").length).toBe(1);
	});

	test("verdict counts aggregate per submitting surface, and a submission naming no surface is not counted", async () => {
		const { conformance } = await makeHosted();
		const anonymous = await conformance.submitTable({ project: "claude-ultrathink", table_name: "loop-contract", contract_id: "loop-contract", table_version: "1", table: UT_LOOP_CONTRACT });
		await conformance.evaluate(anonymous.submission_id, CORPUS_REF);
		const muse = await conformance.submitTable({
			project: "agent-substrate",
			table_name: "loop-phase-states",
			contract_id: "loop-contract",
			table_version: "1",
			table: substrateMappedTable(),
			submitted_by: "muse",
		});
		await conformance.evaluate(muse.submission_id, CORPUS_REF);
		expect(await conformance.verdictCountsBySubmitter()).toEqual([{ submitted_by: "muse", pass: 0, fail: 1 }]);
	});

	test("a submission evaluated again counts once, by its latest verdict", async () => {
		const driver = new InMemoryConformanceDriver();
		await driver.insertSubmission({ submission_id: "sub-1", project: "p", table_name: "t", contract_id: "loop-contract", table_version: "1", table_digest: "d", table_body: {}, notes: [], submitted_by: "muse", created_at: "2026-01-01T00:00:00.000Z" });
		const verdict = (verdict_id: string, outcome: "pass" | "fail", evaluated_at: string) => ({ verdict_id, submission_id: "sub-1", corpus_contract_id: "loop-contract", corpus_version: 1, corpus_digest: "c", outcome, walks_total: 1, walks_passed: outcome === "pass" ? 1 : 0, failing_walks: [], evaluated_at, created_at: evaluated_at });
		await driver.insertVerdict(verdict("verd-a", "fail", "2026-01-01T00:00:01.000Z"));
		await driver.insertVerdict(verdict("verd-c", "pass", "2026-01-01T00:00:03.000Z"));
		await driver.insertVerdict(verdict("verd-b", "pass", "2026-01-01T00:00:02.000Z"));
		expect(await driver.countVerdictsBySubmitter()).toEqual([{ submitted_by: "muse", pass: 1, fail: 0 }]);
		await driver.insertVerdict(verdict("verd-d", "fail", "2026-01-01T00:00:04.000Z"));
		expect(await driver.countVerdictsBySubmitter()).toEqual([{ submitted_by: "muse", pass: 0, fail: 1 }]);
	});

	test("a table whose declared digest does not recompute is refused digest_mismatch, nothing stored", async () => {
		const { conformance } = await makeHosted();
		const tampered = { ...UT_LOOP_CONTRACT, transitions: [] };
		const error = await catchConformance(() =>
			conformance.submitTable({ project: "claude-ultrathink", table_name: "loop-contract", contract_id: "loop-contract", table_version: "1", table: tampered }),
		);
		expect(error.rule).toBe("digest_mismatch");
		expect(await conformance.submissions()).toEqual([]);
	});

	test("a malformed table is refused bad_request", async () => {
		const { conformance } = await makeHosted();
		const error = await catchConformance(() =>
			conformance.submitTable({
				project: "claude-ultrathink",
				table_name: "loop-contract",
				contract_id: "loop-contract",
				table_version: "1",
				table: { contract: "loop-contract", artefact: "fsm-table", version: 1, fsmSchemaVersion: 3, lifecycles: [], transitions: [], digest: "0".repeat(64) },
			}),
		);
		expect(error.rule).toBe("bad_request");
	});

	test("redaction-shaped content is refused typed with the rule name, never the value", async () => {
		const { conformance } = await makeHosted();
		const error = await catchConformance(() =>
			conformance.submitTable({
				project: "agent-substrate",
				table_name: "loop-phase-states",
				contract_id: "loop-contract",
				table_version: "1",
				table: substrateMappedTable(),
				notes: ["the password: hunter2value is in the vault"],
			}),
		);
		expect(error.rule).toBe("redaction_refused");
		expect(error.message).not.toContain("hunter2value");
	});

	test("evaluating an unknown submission or against an unregistered corpus is refused not_found", async () => {
		const { conformance } = await makeHosted();
		expect((await catchConformance(() => conformance.evaluate("sub-nope", CORPUS_REF))).rule).toBe("not_found");
		const submission = await conformance.submitTable({
			project: "claude-ultrathink",
			table_name: "loop-contract",
			contract_id: "loop-contract",
			table_version: "1",
			table: UT_LOOP_CONTRACT,
		});
		expect((await catchConformance(() => conformance.evaluate(submission.submission_id, { contract_id: "loop-contract", corpus_version: 99 }))).rule).toBe("not_found");
	});
});
