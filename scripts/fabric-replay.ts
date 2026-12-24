/**
 * `bun scripts/fabric-replay.ts --from N --to M [--dry-run] [--json]` (v1.19 phase 129, XFD-08).
 *
 * Reports what replaying FABRIC stream sequences N..M would carry: counts per registry family, nothing else. Dry-run is
 * the only mode this phase ships: `--dry-run` is accepted for clarity and is the default; any other mode flag is refused.
 * Nothing is published.
 *
 * Reads `SUBSTRATE_NATS_URL` by name (never printed). With it unset the script exits 2 naming the variable.
 * Exit: 0 report printed, 1 the broker could not be read, 2 usage or configuration.
 * Wrapped by `substrate events replay` (packages/cli/src/events.ts).
 */
import { ReplayRangeError, assertReplayRange, natsStreamReader, planReplay } from "../packages/mcp-server/src/fabric/replay.ts";

const USAGE = "usage: bun scripts/fabric-replay.ts --from N --to M [--dry-run] [--json]\n";

function parse(argv: string[]): { from: number; to: number; json: boolean } | null {
	let from: number | null = null;
	let to: number | null = null;
	let json = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--dry-run") continue;
		if (arg === "--json") json = true;
		else if (arg === "--from" || arg === "--to") {
			// A repeated range flag is ambiguous: refuse it as usage, as the CLI wrapper does.
			if ((arg === "--from" && from !== null) || (arg === "--to" && to !== null)) return null;
			// Decimal only: Number() would also accept 0x10, 1e3 and ""/undefined quirks the usage does not imply.
			const raw = argv[++i];
			if (raw === undefined || !/^[0-9]+$/.test(raw)) return null;
			const value = Number(raw);
			if (!Number.isSafeInteger(value)) return null;
			if (arg === "--from") from = value;
			else to = value;
		} else return null;
	}
	return from === null || to === null ? null : { from, to, json };
}

const args = parse(process.argv.slice(2));
if (args === null) {
	process.stderr.write(USAGE);
	process.exit(2);
}
// Validate the range before reading configuration: a bad range is a usage error (exit 2), not a missing-env one.
try {
	assertReplayRange(args.from, args.to);
} catch (cause) {
	if (cause instanceof ReplayRangeError) {
		process.stderr.write(`fabric replay: ${cause.message}\n`);
		process.exit(2);
	}
	throw cause;
}
const servers = process.env.SUBSTRATE_NATS_URL;
if (servers === undefined || servers.trim() === "") {
	process.stderr.write("fabric replay: SUBSTRATE_NATS_URL is not set\n");
	process.exit(2);
}
try {
	const report = await planReplay({ from: args.from, to: args.to }, natsStreamReader({ servers, stream: process.env.SUBSTRATE_NATS_STREAM?.trim() || undefined }));
	if (args.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	else {
		process.stdout.write(`dry run: sequences ${report.from}..${report.to}, ${report.total} messages, ${report.missing} missing${report.foreign > 0 ? `, ${report.foreign} from other tenants` : ""}, nothing published\n`);
		for (const [family, count] of Object.entries(report.bySubject)) process.stdout.write(`  ${family}\t${count}\n`);
	}
	process.exit(0);
} catch (cause) {
	if (cause instanceof ReplayRangeError) {
		process.stderr.write(`fabric replay: ${cause.message}\n`);
		process.exit(2);
	}
	// TypeError/RangeError from the reader (e.g. an unparseable servers value reaching connect) are
	// configuration errors: exit 2 with a generic line. Never print the cause — its message/stack can
	// carry the configured SUBSTRATE_NATS_URL, which is never printed.
	if (cause instanceof TypeError || cause instanceof RangeError) {
		process.stderr.write("fabric replay: invalid configuration\n");
		process.exit(2);
	}
	process.stderr.write("fabric replay: the broker could not be read\n");
	process.exit(1);
}
