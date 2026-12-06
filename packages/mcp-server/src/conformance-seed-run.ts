#!/usr/bin/env bun
/**
 * Seed the hosted conformance runner (FSM Program SB-3, SPE-45219).
 * Operator-run, like `contract-seed-run.ts` and `htil-bus-run.ts`:
 * never run by an agent or CI.
 *
 *   bun packages/mcp-server/src/conformance-seed-run.ts
 *
 * Builds the service from `loadConfig()` (so it needs the deployment's
 * env: `SUBSTRATE_PG_URL` for the index, `GREPTIME_URL` for the
 * ledger), runs the index migrations (idempotent), then:
 *
 *   1. registers contract `loop-contract` v1.0 in the SB-1 registry,
 *      with the UT-3 admission declared;
 *   2. registers corpus v1 (the UT-3 fixture artefact, digest-verified
 *      by the registry under the publisher's rule);
 *   3. registers substrate's eight state mappings under major 1;
 *   4. submits + evaluates the UT-3 reference table (the harness
 *      self-test — expected pass 130/130) and substrate's mapped
 *      table (expected: its honest dialect-coverage verdict), and
 *      prints both verdicts.
 *
 * Registration and verdict records are emitted as `note` events with
 * `payload.action` `loop.contract.register` / `loop.conformance.*` —
 * a host job, so the surface is the fixed host-job surface
 * `substrate` with `payload.runtime` `"conformance-seed"`
 * (docs/event-vocabulary.md). The registry + conformance tables are
 * the truth; the events are their mirror, so an emit failure is
 * reported and exits 1 even though the writes landed.
 */
import { loadConfig } from "./config.ts";
import { GreptimeClient } from "./greptime.ts";
import type { ContractRegistrationRecord } from "./loop-contract-registry.ts";
import type { ConformanceRecord } from "./loop-conformance.ts";
import {
	LOOP_CONTRACT_UT_ADMISSION,
	LOOP_CONTRACT_UT_ID,
	SUBSTRATE_MAPPING_NOTES,
	SUBSTRATE_STATE_MAPPINGS,
	substrateMappedTable,
	UT_CORPUS_REGISTRATION,
} from "./loop-conformance-seed.ts";
import { UT_LOOP_CONTRACT } from "./loop-conformance.fixtures.ts";
import { Substrate } from "./service.ts";

function exitUsage(message: string): never {
	process.stderr.write(`conformance-seed: ${message}\n`);
	process.exit(2);
}

const args = process.argv.slice(2);
if (args.length > 0) exitUsage("usage: conformance-seed-run.ts (no arguments)");

const config = loadConfig();
if (!config.postgresUrl) exitUsage("SUBSTRATE_PG_URL is not set");
if (!config.greptime) exitUsage("GREPTIME_URL is not set");

const greptime = new GreptimeClient(config.greptime);
const substrate = new Substrate(config, { greptime });
const index = substrate.index;
if (!index) exitUsage("SUBSTRATE_PG_URL is not set");

await index.migrate();

const sessionId = `conformance-seed-${new Date().toISOString().slice(0, 13)}`;
const emitFailures: string[] = [];

async function emitNote(summary: string, payload: Record<string, unknown>): Promise<void> {
	try {
		await substrate.emit({
			surface: "substrate",
			kind: "note",
			summary,
			session_id: sessionId,
			payload: { runtime: "conformance-seed", ...payload },
		});
	} catch (error) {
		emitFailures.push(`${summary}: ${error instanceof Error ? error.name : String(error)}`);
	}
}

const registry = index.contractRegistry({
	emit: async (record: ContractRegistrationRecord) => {
		await emitNote(`contract register: ${record.ref}`, record.payload);
	},
});
const conformance = index.conformance({
	emit: async (record: ConformanceRecord) => {
		await emitNote(
			record.action === "loop.conformance.verdict"
				? `conformance verdict: ${record.project}/${record.table_name} ${record.outcome ?? "?"}`
				: `conformance submit: ${record.project}/${record.table_name}`,
			record.payload,
		);
	},
});

await registry.registerContractVersion({
	contract_id: LOOP_CONTRACT_UT_ID,
	major: 1,
	minor: 0,
	admission: { admitted_by: LOOP_CONTRACT_UT_ADMISSION },
});
const corpus = await registry.registerCorpus(UT_CORPUS_REGISTRATION);
for (const mapping of SUBSTRATE_STATE_MAPPINGS) {
	await registry.putMapping({
		contract_id: LOOP_CONTRACT_UT_ID,
		contract_major: 1,
		from_project: "agent-substrate",
		from_state: mapping.from_state,
		to_project: "claude-ultrathink",
		to_state: mapping.to_state,
		notes: "SB-3 seed: substrate's planning-phase dialect in the contract dialect (loop-conformance-seed.ts).",
	});
}

const reference = await conformance.submitTable({
	project: "claude-ultrathink",
	table_name: "loop-contract",
	contract_id: LOOP_CONTRACT_UT_ID,
	table_version: "1",
	table: UT_LOOP_CONTRACT,
	submitted_by: "conformance-seed",
});
const referenceVerdict = await conformance.evaluate(reference.submission_id, { contract_id: LOOP_CONTRACT_UT_ID, corpus_version: 1 });

const substrateTable = await conformance.submitTable({
	project: "agent-substrate",
	table_name: "loop-phase-states",
	contract_id: LOOP_CONTRACT_UT_ID,
	table_version: "1",
	table: substrateMappedTable(),
	notes: [...SUBSTRATE_MAPPING_NOTES],
	submitted_by: "conformance-seed",
});
const substrateVerdict = await conformance.evaluate(substrateTable.submission_id, { contract_id: LOOP_CONTRACT_UT_ID, corpus_version: 1 });

process.stdout.write(
	`${JSON.stringify(
		{
			corpus: { contract_id: corpus.contract_id, corpus_version: corpus.corpus_version, digest: corpus.digest },
			mappings_registered: SUBSTRATE_STATE_MAPPINGS.length,
			reference: {
				submission_id: reference.submission_id,
				outcome: referenceVerdict.outcome,
				walks_passed: referenceVerdict.walks_passed,
				walks_total: referenceVerdict.walks_total,
			},
			substrate: {
				submission_id: substrateTable.submission_id,
				outcome: substrateVerdict.outcome,
				walks_passed: substrateVerdict.walks_passed,
				walks_total: substrateVerdict.walks_total,
				failing_walk_ids: substrateVerdict.failing_walks.map((failure) => failure.walk_id),
			},
			emit_failures: emitFailures,
		},
		null,
		2,
	)}\n`,
);
if (emitFailures.length > 0) process.exit(1);
