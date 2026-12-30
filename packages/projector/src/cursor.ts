#!/usr/bin/env bun
/**
 * Project substrate hooks into Cursor's `hooks.json`.
 *
 *   bun packages/projector/src/cursor.ts [--check] [--remove] [--path P] [--print-desired]
 *
 * The file is GSD-managed: every existing entry carries `gsd-managed: true` and
 * belongs to another owner. This appends its own entries, tagged
 * `substrate-managed: true`, and touches nothing else — so re-running GSD's own
 * projector and this one in either order converges.
 *
 * Only the events this Cursor build actually declares are used. The design doc
 * also names `afterFileEdit` and `afterShellExecution`; whether those fire for
 * the CLI is still unverified (Notion §12), so they are not written here.
 *
 * With `SUBSTRATE_CAPTURE_TOOLS` on when this runs, `postToolUse` and
 * `postToolUseFailure` run tool-capture-hook.ts, which reads the call on stdin
 * and reports a `tool.receipt` (docs/tool-capture.md). Run again with it off to
 * go back to the plain `tool.call` summary.
 *
 * `stop` runs packages/collectors/src/cursor-stop.ts. The script reads the stop
 * envelope on stdin, keeps a redacted transcript and emits session.end.
 * `--print-desired` prints the entries this would write, as JSON, and touches
 * no file.
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord } from "../../cli/src/guards.ts";
import { captureEnabled } from "./tool-capture.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** This checkout's CLI and stop script. A VPS checkout at the historical path resolves to that path. */
const PACKAGE_CLI = join(HERE, "..", "..", "cli", "src", "index.ts");
const PACKAGE_STOP = join(HERE, "..", "..", "collectors", "src", "cursor-stop.ts");

function cursorHome(): string {
	const fromEnv = process.env.HOME?.trim();
	return fromEnv ? fromEnv : homedir();
}

const DEFAULT_PATH = join(cursorHome(), ".cursor", "hooks.json");
const CLI = process.env.SUBSTRATE_CLI?.trim() || PACKAGE_CLI;
const STOP_SCRIPT = process.env.SUBSTRATE_CURSOR_STOP?.trim() || PACKAGE_STOP;
const CAPTURE_SCRIPT = join(HERE, "tool-capture-hook.ts");
const CAPTURE = captureEnabled(process.env);

type HookEntry = {
	type: string;
	command: string;
	"substrate-managed": boolean;
};
/** Only the shape this script reads; every other key, and every foreign entry, is written back untouched. */
interface HooksFile {
	hooks?: Record<string, unknown> | null;
	[key: string]: unknown;
}

function isHooksFile(value: unknown): value is HooksFile {
	return isRecord(value) && (value.hooks === undefined || value.hooks === null || isRecord(value.hooks));
}

function isEntryList(value: unknown): value is Array<Record<string, unknown>> {
	return Array.isArray(value) && value.every(isRecord);
}

/** `|| true` keeps a substrate outage from failing the hook and stalling the turn. */
function command(args: string): HookEntry {
	return {
		type: "command",
		command: `bun ${CLI} ${args} >/dev/null 2>&1 || true`,
		"substrate-managed": true,
	};
}

/** A hook that runs a script directly, stdin inherited; same `|| true` rule. */
function script(path: string): HookEntry {
	return {
		type: "command",
		command: `bun ${path} >/dev/null 2>&1 || true`,
		"substrate-managed": true,
	};
}

/** The capture hook reads the call on stdin; the flag travels in the command, since Cursor's environment may not carry it. */
const capture: HookEntry = {
	type: "command",
	command: `SUBSTRATE_CAPTURE_TOOLS=on bun ${CAPTURE_SCRIPT} --surface cursor >/dev/null 2>&1 || true`,
	"substrate-managed": true,
};

const DESIRED: Record<string, HookEntry> = {
	// Writes .substrate/BRIEF.md into the workspace so the session can read it.
	sessionStart: command("brief --surface cursor --write"),
	postToolUse: CAPTURE ? capture : command("emit --kind tool.call --summary 'cursor tool call' --surface cursor --actor human"),
	...(CAPTURE ? { postToolUseFailure: capture } : {}),
	stop: script(STOP_SCRIPT),
};
/** Events this projector writes only with capture on: with it off its entry there is taken out again. */
const RETIRED = CAPTURE ? [] : ["postToolUseFailure"];

const args = process.argv.slice(2);
if (args.includes("--print-desired")) {
	process.stdout.write(`${JSON.stringify(DESIRED, null, 2)}\n`);
	process.exit(0);
}
const checkOnly = args.includes("--check");
const remove = args.includes("--remove");
const pathIndex = args.indexOf("--path");
const path = pathIndex >= 0 ? (args[pathIndex + 1] ?? DEFAULT_PATH) : DEFAULT_PATH;

if (!existsSync(path)) {
	process.stderr.write(`[projector] ${path} does not exist — is Cursor installed here?\n`);
	process.exit(1);
}

const original = readFileSync(path, "utf8");
let file: unknown;
try {
	file = JSON.parse(original);
} catch (cause) {
	process.stderr.write(`[projector] ${path} is not valid JSON, refusing to touch it: ${String(cause)}\n`);
	process.exit(1);
}
if (!isHooksFile(file)) {
	process.stderr.write(`[projector] ${path} is not a hooks file, refusing to touch it\n`);
	process.exit(1);
}

const hooks = file.hooks ?? {};
file.hooks = hooks;
const changes: string[] = [];

for (const [event, entry] of Object.entries(DESIRED)) {
	const list = hooks[event] ?? [];
	if (!isEntryList(list)) {
		process.stderr.write(`[projector] ${path} hooks.${event} is not a list of hook entries, refusing to touch it\n`);
		process.exit(1);
	}
	hooks[event] = list;
	const mine = list.findIndex((e) => e["substrate-managed"] === true);

	if (remove) {
		if (mine >= 0) {
			list.splice(mine, 1);
			changes.push(`− ${event}`);
		}
		continue;
	}
	if (mine < 0) {
		list.push(entry);
		changes.push(`+ ${event}`);
	} else if (list[mine]?.command !== entry.command) {
		list[mine] = entry;
		changes.push(`~ ${event}`);
	}
}

for (const event of RETIRED) {
	const list = hooks[event];
	if (!isEntryList(list)) continue;
	const mine = list.findIndex((e) => e["substrate-managed"] === true);
	if (mine < 0) continue;
	list.splice(mine, 1);
	changes.push(`− ${event}`);
}

const foreign = Object.values(hooks)
	.flat()
	.filter((e) => isRecord(e) && e["gsd-managed"]).length;

if (changes.length === 0) {
	process.stdout.write(`[projector] ${path} already current (${foreign} gsd-managed entries untouched)\n`);
	process.exit(0);
}

if (checkOnly) {
	process.stdout.write(`[projector] would change: ${changes.join(", ")}\n`);
	process.exit(1);
}

copyFileSync(path, `${path}.substrate-backup`);
writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
process.stdout.write(
	`[projector] ${path}: ${changes.join(", ")} (${foreign} gsd-managed entries untouched, backup at ${path}.substrate-backup)\n`,
);
