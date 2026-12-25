#!/usr/bin/env bun
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Presence mirror daemon entry point (W3, resource-uplift programme).
 *
 *   bun packages/mcp-server/src/spacetime-presence-run.ts [--once]
 *
 * Every cycle (default 60s — the census free-tier budget: 20 sessions
 * at 1 heartbeat/min ≈ 29% of the ~3M reducer-call monthly budget):
 * discover live omp sessions from /proc, update the file record in
 * PRESENCE_STATE_DIR (default /var/lib/substrate-presence), mirror to
 * the SpacetimeDB module `substrate-control-plane` via the spacetime
 * CLI (the configured identity owns the module), and emit
 * `continuum.presence.*` events. Fallback-first: spacetime failures
 * never stop the file record; see `spacetime-presence.ts`.
 *
 * Env:
 *   PRESENCE_STATE_DIR        file-record dir (default /var/lib/substrate-presence)
 *   PRESENCE_INTERVAL_MS      cycle cadence (default 60000)
 *   PRESENCE_SPACETIME_BIN    spacetime CLI (default ~/.local/bin/spacetime)
 *   PRESENCE_SPACETIME_DB     database (default substrate-control-plane)
 *   PRESENCE_SPACETIME_SERVER optional -s server override (the
 *                             forced-unavailability gate points this
 *                             at a dead endpoint; the real module is
 *                             never paused or republished)
 *   PRESENCE_NATS_URL         optional JetStream URL override
 *   PRESENCE_EVENTS=0         disable event emission
 */
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { publishJetStream, resolveEndpoint } from "./spacetime-presence-events.ts";
import { discoverLiveSessions, isSafeSessionId, parseSessionRows, PresenceMirror, type EventPort, type SpacetimePort } from "./spacetime-presence.ts";

const CLI_TIMEOUT_MS = 25_000;
const MIN_INTERVAL_MS = 1_000;

/** Parse an interval env value; non-finite or sub-second values fall back to the default. */
export function parseIntervalMs(raw: string | undefined, fallback: number): number {
	const parsed = Number(raw ?? String(fallback));
	return Number.isFinite(parsed) && parsed >= MIN_INTERVAL_MS ? parsed : fallback;
}

function runCli(bin: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(bin, args, { timeout: CLI_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout) => {
			if (error) reject(error);
			else resolve(stdout);
		});
	});
}

/** Mirror callers only ever use open rows; closed rows accumulate unboundedly. */
export const LIST_OPEN_SESSIONS_SQL = "SELECT session_id, state FROM cp_session WHERE state = 'open'";

/** Synthetic PUBACK for PRESENCE_EVENTS=0: mirroring continues, emission is off. */
export const DISABLED_EVENTS_ACK = { stream: "disabled", seq: 0 };

export function createEventPort(env: Record<string, string | undefined>): EventPort {
	return {
		async publish(subject, payload, dedupeKey) {
			if (env.PRESENCE_EVENTS === "0") return { ...DISABLED_EVENTS_ACK };
			// Resolve per publish (publishes happen only on transitions):
			// a transient startup read failure or credential rotation in
			// substrate.env must not disable emission for the daemon's life.
			const endpoint = resolveEndpoint(env);
			if (endpoint === null) return null;
			return publishJetStream(endpoint, subject, JSON.stringify({ ...payload, dedupe_key: dedupeKey }));
		},
	};
}

export function createCliSpacetimePort(env: Record<string, string | undefined>): SpacetimePort {
	const bin = env.PRESENCE_SPACETIME_BIN ?? join(homedir(), ".local/bin/spacetime");
	const db = env.PRESENCE_SPACETIME_DB ?? "substrate-control-plane";
	const serverArgs = env.PRESENCE_SPACETIME_SERVER ? ["-s", env.PRESENCE_SPACETIME_SERVER] : [];
	// Session ids reach the CLI as positional arguments. Ids come from
	// DB rows and discovery (untrusted): the safe-id shape never starts
	// with "-" and contains no option-like text, so an id that fails it
	// is refused here instead of being consumed by the CLI as a flag
	// (a `--help`-shaped id would exit 0 without invoking the reducer,
	// and the mirror would record a close that never happened).
	const requireSafeId = (session_id: string): void => {
		if (!isSafeSessionId(session_id)) throw new Error(`refusing unsafe session_id for the spacetime CLI: ${JSON.stringify(session_id)}`);
	};
	return {
		async register(session_id, principal, surface) {
			requireSafeId(session_id);
			await runCli(bin, ["call", db, "register_session", session_id, principal, surface, "-y", ...serverArgs]);
		},
		async close(session_id) {
			requireSafeId(session_id);
			await runCli(bin, ["call", db, "close_session", session_id, "-y", ...serverArgs]);
		},
		async listSessions() {
			const out = await runCli(bin, ["sql", db, LIST_OPEN_SESSIONS_SQL, ...serverArgs]);
			return parseSessionRows(out);
		},
	};
}

async function main(): Promise<void> {
	const env = process.env;
	const stateDir = env.PRESENCE_STATE_DIR ?? "/var/lib/substrate-presence";
	try {
		// Records hold absolute home/repo paths: create/harden the dir
		// private (0700, matching the unit) regardless of umask or a
		// pre-existing wider mode.
		mkdirSync(stateDir, { recursive: true, mode: 0o700 });
		chmodSync(stateDir, 0o700);
	} catch (cause) {
		// Fallback-first: log and enter the cycle loop; per-cycle writes
		// will keep failing into the outage path until the dir is usable.
		process.stderr.write(`[presence] state dir mkdir failed (continuing): ${cause instanceof Error ? cause.message : String(cause)}\n`);
	}
	const intervalMs = parseIntervalMs(env.PRESENCE_INTERVAL_MS, 60_000);
	const once = process.argv.includes("--once");
	const mirror = new PresenceMirror(stateDir, {
		spacetime: createCliSpacetimePort(env),
		events: createEventPort(env),
		now: () => new Date(),
		log: (message) => process.stderr.write(`[presence] ${message}\n`),
	});
	const cycle = async () => {
		try {
			const live = discoverLiveSessions();
			const report = await mirror.cycle(live);
			process.stdout.write(
				`[presence] ${new Date().toISOString()} live=${report.live} registered=${report.registered} closed=${report.closed} mirror=${report.mirrorOk ? "ok" : "fallback"}${report.resynced ? " resync" : ""}\n`,
			);
		} catch (cause) {
			process.stderr.write(`[presence] cycle failed (continuing): ${cause instanceof Error ? cause.message : String(cause)}\n`);
		}
	};
	await cycle();
	if (once) return;
	for (;;) {
		await new Promise((resolve) => setTimeout(resolve, intervalMs));
		await cycle();
	}
}

if (import.meta.main) {
	await main();
}
