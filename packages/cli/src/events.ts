/**
 * `substrate events replay --from N --to M [--dry-run] [--json]` (v1.19 phase 129, XFD-08).
 *
 * Spawns `scripts/fabric-replay.ts` with the arguments passed through and its exit code propagated, the way
 * `substrate warehouse sync` spawns its script. The replay is dry-run only: it reports counts per registry family and
 * publishes nothing. `SUBSTRATE_NATS_URL` is read by the script, by name, and never printed.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export const EVENTS_USAGE =
	"usage: substrate events replay --from N --to M [--dry-run] [--json]\n" +
	"       (dry run only: counts per subject family, nothing published; needs SUBSTRATE_NATS_URL)\n" +
	"exit: 0 report, 1 broker unreadable, 2 usage or configuration\n";

export interface EventsDeps {
	env?: NodeJS.ProcessEnv;
	err: (text: string) => void;
	/** Runs the replay script with these arguments; returns its exit code. Tests inject a fake. */
	spawnReplay?: (args: string[]) => number;
	replayScriptPath?: string;
}

export function runEvents(argv: string[], deps: EventsDeps): number {
	if (argv[0] !== "replay") {
		deps.err(EVENTS_USAGE);
		return 2;
	}
	const rest = argv.slice(1);
	let from: number | undefined;
	let to: number | undefined;
	// Validate here so a bad flag gets this CLI's usage, not the script's exit 2 with no context.
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i];
		if (arg === "--from" || arg === "--to") {
			// A repeated range flag is ambiguous (which bound wins depends on parser order): refuse it as usage.
			if ((arg === "--from" && from !== undefined) || (arg === "--to" && to !== undefined)) {
				deps.err(EVENTS_USAGE);
				return 2;
			}
			const raw = rest[i + 1];
			if (raw === undefined || !/^[0-9]+$/.test(raw) || Number(raw) < 1 || !Number.isSafeInteger(Number(raw))) {
				deps.err(EVENTS_USAGE);
				return 2;
			}
			if (arg === "--from") from = Number(raw);
			else to = Number(raw);
			i += 1;
		} else if (arg !== "--dry-run" && arg !== "--json") {
			deps.err(EVENTS_USAGE);
			return 2;
		}
	}
	if (from === undefined || to === undefined || from > to) {
		deps.err(EVENTS_USAGE);
		return 2;
	}
	const run =
		deps.spawnReplay ??
		((args: string[]): number => {
			const script = deps.replayScriptPath ?? join(import.meta.dir, "..", "..", "..", "scripts", "fabric-replay.ts");
			const result = spawnSync(process.execPath, [script, ...args], { stdio: "inherit", env: deps.env ?? process.env });
			if (result.error !== undefined) deps.err("events replay: could not start the replay script\n");
			return result.status ?? 1;
		});
	return run(rest);
}
