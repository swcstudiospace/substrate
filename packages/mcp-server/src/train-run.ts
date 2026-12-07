#!/usr/bin/env bun
/**
 * Run the Stack Release Train (FSM Program SB-6, SPE-45225).
 * Operator-run, like `contract-seed-run.ts`: never run by an agent
 * or CI.
 *
 *   bun packages/mcp-server/src/train-run.ts intake --file <closeout.json>
 *   bun packages/mcp-server/src/train-run.ts build --file <run.json>
 *   bun packages/mcp-server/src/train-run.ts cite --project <p> --milestone <m>
 *   bun packages/mcp-server/src/train-run.ts dry-run --file <dry-run.json>
 *
 * Builds the service from `loadConfig()` (so it needs the
 * deployment's env: `SUBSTRATE_PG_URL` for the index, `GREPTIME_URL`
 * for the ledger), runs the index migrations (idempotent), then the
 * command. Intake and run records are also emitted as `note` events
 * with `payload.action: "loop.train.*"` — a host job, so the surface
 * is the fixed host-job surface `substrate` with
 * `payload.runtime: "train-run"` (docs/event-vocabulary.md). The
 * train tables are the train's truth; the events are their audit
 * mirror, so an emit failure is reported and exits 1 even though
 * the write itself landed.
 *
 * File shapes:
 *   closeout.json — one train record in UT-8's format
 *     ({ project, milestone, treeHash, ciVerdictHash }) plus an
 *     optional `closeoutHash`, which must recompute or the intake
 *     refuses.
 *   run.json — { run_id, hourly_root, closeouts: [{ project,
 *     milestone }, …] } over closeouts already taken in.
 *   dry-run.json — { run_id, hourly_root, closeouts: [ <full
 *     closeout records> ] }: built entirely in memory; stores
 *     nothing, submits nothing, and prints every citation plus the
 *     anchor record (submitted: false — the first real submit is
 *     the owner's authorization, SPE-45268, and is not wired here).
 */
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.ts";
import { GreptimeClient } from "./greptime.ts";
import { InMemoryTrainDriver, LoopTrain, TrainError, type TrainCloseoutRecord, type TrainRecord } from "./loop-train.ts";
import { Substrate } from "./service.ts";

function exitUsage(message: string): never {
	process.stderr.write(`train-run: ${message}\n`);
	process.exit(2);
}

function readJsonFile(path: string): Record<string, unknown> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		exitUsage(`could not read ${path}: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) exitUsage(`${path} must hold a JSON object`);
	return parsed as Record<string, unknown>;
}

const [command, ...rest] = process.argv.slice(2);
if (command !== "intake" && command !== "build" && command !== "cite" && command !== "dry-run") {
	exitUsage("usage: train-run.ts <intake|build|cite|dry-run> [--file <path>] [--project <p>] [--milestone <m>]");
}
let file: string | undefined;
let project: string | undefined;
let milestone: string | undefined;
for (let i = 0; i < rest.length; i++) {
	const flag = rest[i];
	const value = rest[++i];
	if (value === undefined || value === "") exitUsage(`${flag} needs a value`);
	if (flag === "--file") file = value;
	else if (flag === "--project") project = value;
	else if (flag === "--milestone") milestone = value;
	else exitUsage(`unknown argument ${flag}`);
}

function closeoutRecordFrom(value: unknown): TrainCloseoutRecord {
	if (value === null || typeof value !== "object" || Array.isArray(value)) exitUsage("the closeout file must hold a JSON object");
	const rec = value as Record<string, unknown>;
	const project = rec.project;
	const milestone = rec.milestone;
	const treeHash = rec.treeHash;
	const ciVerdictHash = rec.ciVerdictHash;
	if (typeof project !== "string" || project.trim() === "") exitUsage("the closeout record's project must be a non-empty string");
	if (typeof milestone !== "string" || milestone.trim() === "") exitUsage("the closeout record's milestone must be a non-empty string");
	if (typeof treeHash !== "string" || treeHash.trim() === "") exitUsage("the closeout record's treeHash must be a non-empty string");
	if (typeof ciVerdictHash !== "string" || ciVerdictHash.trim() === "") exitUsage("the closeout record's ciVerdictHash must be a non-empty string");
	return { project, milestone, treeHash, ciVerdictHash };
}

function print(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function main(): Promise<number> {
	if (command === "dry-run") {
		// No service, no store: the in-memory driver is the whole world.
		if (file === undefined) exitUsage("dry-run needs --file");
		const input = readJsonFile(file);
		const train = new LoopTrain(new InMemoryTrainDriver());
		const records = (input.closeouts ?? []) as TrainCloseoutRecord[];
		for (const rec of records) await train.intake(rec);
		const run = await train.buildRun({
			run_id: input.run_id as string,
			closeouts: records.map((rec) => ({ project: rec.project, milestone: rec.milestone })),
			hourly_root: input.hourly_root as string,
		});
		const citations: Record<string, unknown> = {};
		for (const rec of records) {
			const { citation } = await train.citation(rec.project, rec.milestone);
			citations[`${rec.project}@${rec.milestone}`] = citation;
		}
		print({ dry_run: true, stored: false, submitted: false, run, citations });
		return 0;
	}

	const config = loadConfig();
	if (!config.postgresUrl) exitUsage("SUBSTRATE_PG_URL is not set");
	if (!config.greptime) exitUsage("GREPTIME_URL is not set");
	const greptime = new GreptimeClient(config.greptime);
	const substrate = new Substrate(config, { greptime });
	const index = substrate.index;
	if (!index) exitUsage("SUBSTRATE_PG_URL is not set");
	await index.migrate();

	const emitted: TrainRecord[] = [];
	const emitFailures: string[] = [];
	const sessionId = `train-run-${new Date().toISOString().slice(0, 13)}`;
	const train = index.train({
		emit: async (record) => {
			emitted.push(record);
			try {
				await substrate.emit({
					surface: "substrate",
					kind: "note",
					summary: `release train ${record.kind}: ${record.ref}`,
					session_id: sessionId,
					payload: { runtime: "train-run", ...record.payload },
				});
			} catch (error) {
				emitFailures.push(`${record.ref}: ${error instanceof Error ? error.name : String(error)}`);
			}
		},
	});

	try {
		if (command === "intake") {
			if (file === undefined) exitUsage("intake needs --file");
			const input = readJsonFile(file);
			const { closeoutHash, ...record } = input;
			const row = await train.intake(closeoutRecordFrom(record), typeof closeoutHash === "string" ? closeoutHash : undefined);
			print({ intake: row, records_emitted: emitted.length - emitFailures.length, emit_failures: emitFailures });
		} else if (command === "build") {
			if (file === undefined) exitUsage("build needs --file");
			const input = readJsonFile(file);
			const run = await train.buildRun({
				run_id: input.run_id as string,
				closeouts: (input.closeouts ?? []) as Array<{ project: string; milestone: string }>,
				hourly_root: input.hourly_root as string,
			});
			print({ run, records_emitted: emitted.length - emitFailures.length, emit_failures: emitFailures });
		} else {
			if (project === undefined || milestone === undefined) exitUsage("cite needs --project and --milestone");
			const { citation, run, closeout } = await train.citation(project, milestone);
			print({ project: closeout.project, milestone: closeout.milestone, closeout_hash: closeout.closeout_hash, run_id: run.run_id, citation });
		}
	} finally {
		await index.close().catch(() => undefined);
	}
	return emitFailures.length === 0 ? 0 : 1;
}

main()
	.then((code) => process.exit(code))
	.catch((error: unknown) => {
		if (error instanceof TrainError) {
			print({ error: error.rule, message: error.message });
			process.exit(1);
		}
		throw error;
	});
