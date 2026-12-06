#!/usr/bin/env bun
/**
 * Seed the Loop Contract registry with contract v1 and substrate's own
 * table pins (FSM Program SB-1, SPE-45202). Operator-run, like
 * `anchor-run.ts`: never run by an agent or CI.
 *
 *   bun packages/mcp-server/src/contract-seed-run.ts [--admitted-by <gate>]
 *
 * Builds the service from `loadConfig()` (so it needs the deployment's
 * env: `SUBSTRATE_PG_URL` for the index, `GREPTIME_URL` for the ledger),
 * runs the index migrations (idempotent), then the seed (idempotent).
 * Every registration the seed makes is also emitted as a `note` event
 * with `payload.action: "loop.contract.register"` — a host job, so the
 * surface is the fixed host-job surface `substrate` with
 * `payload.runtime: "contract-seed"` (docs/event-vocabulary.md). The
 * registry tables are the registry's truth; the events are their audit
 * mirror, so an emit failure is reported and exits 1 even though the
 * seed itself landed.
 *
 * `--admitted-by` names the gate that admitted contract major 1; it is
 * recorded on the version row and used as the registration actor.
 * Default: `gate:SB-1/SPE-45202`.
 */
import { loadConfig } from "./config.ts";
import { GreptimeClient } from "./greptime.ts";
import type { ContractRegistrationRecord } from "./loop-contract-registry.ts";
import { seedLoopContractV1 } from "./loop-contract-seed.ts";
import { Substrate } from "./service.ts";

function exitUsage(message: string): never {
	process.stderr.write(`contract-seed: ${message}\n`);
	process.exit(2);
}

let admittedBy = "gate:SB-1/SPE-45202";
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
	if (args[i] === "--admitted-by") {
		const value = args[++i];
		if (value === undefined || value === "") exitUsage("--admitted-by needs a value");
		admittedBy = value;
	} else {
		exitUsage(`unknown argument ${args[i]}`);
	}
}

const config = loadConfig();
if (!config.postgresUrl) exitUsage("SUBSTRATE_PG_URL is not set");
if (!config.greptime) exitUsage("GREPTIME_URL is not set");

const greptime = new GreptimeClient(config.greptime);
const substrate = new Substrate(config, { greptime });
const index = substrate.index;
if (!index) exitUsage("SUBSTRATE_PG_URL is not set");

await index.migrate();

const sessionId = `contract-seed-${new Date().toISOString().slice(0, 13)}`;
const records: ContractRegistrationRecord[] = [];
const emitFailures: string[] = [];
const registry = index.contractRegistry({
	emit: async (record) => {
		records.push(record);
		try {
			await substrate.emit({
				surface: "substrate",
				kind: "note",
				summary: `loop contract registration: ${record.ref}`,
				session_id: sessionId,
				payload: { runtime: "contract-seed", ...record.payload },
			});
		} catch (error) {
			emitFailures.push(`${record.ref}: ${error instanceof Error ? error.name : String(error)}`);
		}
	},
});

const result = await seedLoopContractV1(registry, admittedBy);
process.stdout.write(
	`${JSON.stringify(
		{
			contract_id: result.contract_id,
			version: result.version,
			pins: result.pins.map((pin) => ({ table: pin.table_name, table_version: pin.table_version, digest: pin.digest })),
			guards: result.guards,
			registrations_emitted: records.length - emitFailures.length,
			emit_failures: emitFailures,
		},
		null,
		2,
	)}\n`,
);
await index.close();
process.exit(emitFailures.length === 0 ? 0 : 1);
