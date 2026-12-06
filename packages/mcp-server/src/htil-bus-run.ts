#!/usr/bin/env bun
/**
 * Operate the HTIL bus (FSM Program SB-4, SPE-45222). Operator-run, like
 * `contract-seed-run.ts`: never run by an agent or CI.
 *
 *   bun packages/mcp-server/src/htil-bus-run.ts ask --file <question.json>
 *   bun packages/mcp-server/src/htil-bus-run.ts sweep
 *   bun packages/mcp-server/src/htil-bus-run.ts queue [--project <name>]
 *
 * Builds the service from `loadConfig()` (so it needs the deployment's
 * env: `SUBSTRATE_PG_URL` for the index, `GREPTIME_URL` for the ledger),
 * runs the index migrations (idempotent), then performs the one
 * subcommand. Every lifecycle change the bus makes is also emitted as an
 * event with `payload.action` `loop.htil.*` — a host job, so the surface
 * is the fixed host-job surface `substrate` with `payload.runtime`
 * `"htil-bus"` (docs/event-vocabulary.md). The `htil_questions` table is
 * the queue's truth; the events are its routing mirror, so an emit
 * failure is reported and exits 1 even though the change itself landed.
 *
 * `ask --file` takes one question as JSON: the Clarification fields
 * (`header`, `question`, `why`, `options`, `default`, `blocking`) plus
 * `project`, `graph_id` and the optional `node_id`, `correlation_id`,
 * `question_id`, `severity`, `asked_at`. A repeat ask of an open item's
 * shape attaches to it and reports `deduped: true`.
 */
import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.ts";
import { GreptimeClient } from "./greptime.ts";
import type { HtilBusRecord, HtilQuestionInput } from "./loop-htil-bus.ts";
import { Substrate } from "./service.ts";

function exitUsage(message: string): never {
	process.stderr.write(`htil-bus: ${message}\n`);
	process.exit(2);
}

const args = process.argv.slice(2);
const command = args[0];
if (command !== "ask" && command !== "sweep" && command !== "queue") {
	exitUsage("usage: htil-bus-run.ts ask --file <question.json> | sweep | queue [--project <name>]");
}

let file: string | undefined;
let project: string | undefined;
for (let i = 1; i < args.length; i++) {
	if (args[i] === "--file") {
		file = args[++i];
		if (file === undefined || file === "") exitUsage("--file needs a value");
	} else if (args[i] === "--project") {
		project = args[++i];
		if (project === undefined || project === "") exitUsage("--project needs a value");
	} else {
		exitUsage(`unknown argument ${args[i]}`);
	}
}
if (command === "ask" && file === undefined) exitUsage("ask needs --file <question.json>");

const config = loadConfig();
if (!config.postgresUrl) exitUsage("SUBSTRATE_PG_URL is not set");
if (!config.greptime) exitUsage("GREPTIME_URL is not set");

const greptime = new GreptimeClient(config.greptime);
const substrate = new Substrate(config, { greptime });
const index = substrate.index;
if (!index) exitUsage("SUBSTRATE_PG_URL is not set");

await index.migrate();

const sessionId = `htil-bus-${new Date().toISOString().slice(0, 13)}`;
const records: HtilBusRecord[] = [];
const emitFailures: string[] = [];
const bus = index.htilBus({
	emit: async (record) => {
		records.push(record);
		try {
			await substrate.emit({
				surface: "substrate",
				kind: record.kind,
				summary: `htil ${record.action.replace("loop.htil.", "")}: ${record.question_id}`,
				session_id: sessionId,
				graph_id: record.graph_id,
				...(record.node_id !== null ? { node_id: record.node_id } : {}),
				payload: { runtime: "htil-bus", ...record.payload },
			});
		} catch (error) {
			emitFailures.push(`${record.action}:${record.question_id}: ${error instanceof Error ? error.name : String(error)}`);
		}
	},
});

/** The facade validates every field at runtime; this only shapes the parsed JSON for the type system. */
function questionInputFromJson(value: unknown): HtilQuestionInput {
	if (typeof value !== "object" || value === null) throw new Error("question file must contain a JSON object");
	return value as HtilQuestionInput;
}

if (command === "ask") {
	const input = questionInputFromJson(JSON.parse(await readFile(file as string, "utf8")) as unknown);
	const { item, deduped } = await bus.ask(input);
	process.stdout.write(
		`${JSON.stringify(
			{
				question_id: item.question_id,
				deduped,
				status: item.status,
				severity: item.severity,
				due_at: item.due_at,
				fingerprint: item.fingerprint,
				askers: item.askers.length,
				records_emitted: records.length - emitFailures.length,
				emit_failures: emitFailures,
			},
			null,
			2,
		)}\n`,
	);
} else if (command === "sweep") {
	const flipped = await bus.expireOverdue(Date.now());
	process.stdout.write(
		`${JSON.stringify(
			{
				expired: flipped.map((row) => ({ question_id: row.question_id, project: row.project, due_at: row.due_at })),
				records_emitted: records.length - emitFailures.length,
				emit_failures: emitFailures,
			},
			null,
			2,
		)}\n`,
	);
} else {
	const queue = await bus.queue(Date.now(), project === undefined ? undefined : { project });
	process.stdout.write(
		`${JSON.stringify(
			{
				counts: queue.counts,
				items: queue.items.map((item) => ({
					question_id: item.question.question_id,
					header: item.question.header,
					project: item.question.project,
					graph_id: item.question.graph_id,
					severity: item.question.severity,
					burn: item.burn?.status ?? "unknown",
					due_at: item.question.due_at,
					expiry: item.expiry,
				})),
				expired: queue.expired.map((item) => ({ question_id: item.question.question_id, due_at: item.question.due_at, expired_age_ms: item.expiredAgeMs })),
			},
			null,
			2,
		)}\n`,
	);
}

await index.close();
process.exit(emitFailures.length === 0 ? 0 : 1);
