#!/usr/bin/env bun
/**
 * Run the work-order queue's watcher (Muse Code Actions programme,
 * design §7): the event-driven wake path for the Session Lane.
 * Operator-run as a long-lived service, like the index sweep — never
 * run by an agent or CI.
 *
 *   bun packages/mcp-server/src/actions-queue-watch-run.ts [--signal <path>]
 *
 * Needs the deployment's env: `SUBSTRATE_PG_URL` for the index (via
 * `loadConfig()`). The signal path is `--signal`, else the
 * `ACTIONS_QUEUE_WAKE_FILE` env var, else `./actions-queue.wake.json`.
 * The watcher LISTENs for the queue's NOTIFY hints and keeps the signal
 * file current (see `loop-actions-queue-watch.ts` for the contract); a
 * Muse session's hook tests the file, and a session wakes only when it
 * names open orders. SIGINT / SIGTERM stop the watcher cleanly.
 */
import { SQL } from "bun";
import { loadConfig } from "./config.ts";
import { IndexStore } from "./index-store.ts";
import { watchActionsQueue } from "./loop-actions-queue-watch.ts";

const WAKE_FILE_ENV = "ACTIONS_QUEUE_WAKE_FILE";

function exitUsage(message: string): never {
	process.stderr.write(`actions-queue-watch: ${message}\n`);
	process.exit(2);
}

const args = process.argv.slice(2);
let signalPath: string | undefined;
for (let i = 0; i < args.length; i++) {
	if (args[i] === "--signal") {
		signalPath = args[++i];
		if (signalPath === undefined || signalPath === "") exitUsage("--signal needs a value");
	} else {
		exitUsage(`unknown argument ${args[i]}`);
	}
}
signalPath ??= process.env[WAKE_FILE_ENV] ?? "actions-queue.wake.json";

const config = loadConfig();
if (!config.postgresUrl) exitUsage("SUBSTRATE_PG_URL is not set");

const store = new IndexStore(config.postgresUrl);
await store.migrate();
const queue = store.actionsQueue();
const watch = await watchActionsQueue({ queue, listenSql: new SQL(config.postgresUrl), signalPath });
process.stderr.write(`actions-queue-watch: running, signal at ${signalPath} (Ctrl-C to stop)\n`);

let stopping = false;
const stop = (signal: string): void => {
	if (stopping) return;
	stopping = true;
	process.stderr.write(`actions-queue-watch: ${signal}, stopping\n`);
	void (async () => {
		await watch.close();
		await store.close();
		process.exit(0);
	})();
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

// The LISTEN connection is the program: stay alive until a signal stops it.
await new Promise<never>(() => {});
