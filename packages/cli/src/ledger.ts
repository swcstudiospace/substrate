/**
 * `substrate ledger coverage|hour-leaves|archive|verify-archive` (uplift-3 N6).
 *
 * Like `substrate index sweep`, the work runs in
 * `packages/mcp-server/src/ledger-run.ts` from this checkout (or the pinned
 * release the CLI is installed in) with the operator's environment: the ledger
 * credentials are read only inside the server package, so this module never
 * imports the ledger client and never names its variables. What it owns is the
 * command grammar — a wrong flag is refused here, before a process is spawned —
 * and the exit code, which is the runner's: 0 done, 1 failed, 2 usage, a
 * refusal, an uncovered-hours breach or a verify mismatch.
 */
import type { Args } from "./args.ts";

export const LEDGER_USAGE =
	"usage: substrate ledger coverage [--json]\n" +
	"       substrate ledger archive [--until YYYY-MM-DD] [--out DIR] [--page-size N] [--json]\n" +
	"       substrate ledger verify-archive <dir> [--day YYYY-MM-DD] [--json]\n" +
	"       substrate ledger hour-leaves <YYYY-MM-DDTHH:00:00Z>\n" +
	"       substrate ledger export-period <YYYY-MM-DD> [--json]\n" +
	"       substrate ledger verify-period <YYYY-MM-DD> [--json]\n" +
	"  verify-period re-verifies the archive alone; the live comparison runs in the TTL gate.\n";

const SUBCOMMANDS = ["coverage", "hour-leaves", "archive", "verify-archive", "export-period", "verify-period"] as const;
const FLAGS: Record<(typeof SUBCOMMANDS)[number], readonly string[]> = {
	coverage: ["json"],
	"hour-leaves": [],
	archive: ["json", "until", "out", "page-size"],
	"verify-archive": ["json", "day"],
	"export-period": ["json"],
	"verify-period": ["json"],
};

/**
 * The runner's argv for `substrate ledger <argv>`, or `null` when the
 * subcommand or a flag is not one the runner takes. Values pass through as
 * given — the runner validates days and sizes and refuses an empty `--out`,
 * which is what systemd expands an unset `SUBSTRATE_LEDGER_ARCHIVE_DIR` to.
 */
export function ledgerRunnerArgs(argv: readonly string[], args: Args): string[] | null {
	const sub = argv[0];
	if (sub === undefined || !(SUBCOMMANDS as readonly string[]).includes(sub)) return null;
	const allowed = FLAGS[sub as (typeof SUBCOMMANDS)[number]];
	for (const key of Object.keys(args)) if (!allowed.includes(key)) return null;
	const out: string[] = [sub];
	const rest = argv.slice(1);
	const positionals: string[] = [];
	for (let i = 0; i < rest.length; i++) {
		const word = rest[i] ?? "";
		if (!word.startsWith("--")) positionals.push(word);
		else if (word !== "--json") {
			const next = rest[i + 1];
			if (next !== undefined && !next.startsWith("--")) i++;
		}
	}
	if (sub === "verify-archive") {
		const dir = argv[1];
		if (dir === undefined || dir.startsWith("--")) return null;
		if (positionals.length !== 1) return null;
		out.push(dir);
	} else if (sub === "hour-leaves" || sub === "export-period" || sub === "verify-period") {
		const period = argv[1];
		if (period === undefined || period.startsWith("--")) return null;
		if (positionals.length !== 1) return null;
		out.push(period);
	} else if (positionals.length !== 0) {
		return null;
	}
	for (const key of allowed) {
		const value = args[key];
		if (value === undefined) continue;
		out.push(`--${key}`);
		if (value !== true) out.push(value);
	}
	return out;
}

export interface LedgerDeps {
	/** Run the runner with these arguments and return its exit status. */
	spawn: (runnerArgs: string[]) => number;
	err: (text: string) => void;
}

export function runLedger(argv: readonly string[], args: Args, deps: LedgerDeps): number {
	const runnerArgs = ledgerRunnerArgs(argv, args);
	if (runnerArgs === null) {
		deps.err(LEDGER_USAGE);
		return 2;
	}
	return deps.spawn(runnerArgs);
}
