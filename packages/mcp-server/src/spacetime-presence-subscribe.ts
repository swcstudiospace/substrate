#!/usr/bin/env bun
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Presence subscriber demonstration (W3, resource-uplift programme).
 *
 *   bun packages/mcp-server/src/spacetime-presence-subscribe.ts [--once]
 *
 * Form chosen: a `spacetime sql` polling reader, not the TS SDK.
 * Justification: the demonstration's job is to prove an independent
 * consumer can observe presence while live omp sessions are active.
 * The CLI path reuses the estate's configured spacetime identity (the
 * same one the census probed with) and needs no SDK session-token
 * handling, websocket lifecycle, or generated bindings for a module
 * this programme must not republish. The poll cadence (default 5s)
 * is far below the mirror's 60s heartbeat, so every open/close
 * transition and every `last_seen_at` advance is observable in the
 * log. A production consumer would use the SDK subscription; nothing
 * in the mirror depends on this reader.
 *
 * Logs one line per observed change (and a full snapshot at start):
 *   [presence-subscribe] <ts> <session_id> <state> principal=<p> surface=<s> last_seen_at=<ts>
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const CLI_TIMEOUT_MS = 25_000;

interface Row {
	session_id: string;
	principal: string;
	surface: string;
	state: string;
	last_seen_at: string;
}

const MIN_INTERVAL_MS = 1_000;

/** Parse an interval env value; non-finite or sub-second values fall back to the default. */
export function parseIntervalMs(raw: string | undefined, fallback: number): number {
	const parsed = Number(raw ?? String(fallback));
	return Number.isFinite(parsed) && parsed >= MIN_INTERVAL_MS ? parsed : fallback;
}

export function parseRows(output: string): Row[] {
	const rows: Row[] = [];
	for (const line of output.split("\n")) {
		// String cells are quoted; the trailing timestamp cell is not.
		const cells = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
		const remainder = line.includes("|") ? (line.split("|").pop()?.trim().replace(/^"|"$/g, "") ?? "") : "";
		const ts = /(\d{4}-\d{2}-\d{2}T[0-9:.]+(?:\+[0-9:]+|Z)?)\s*$/.exec(line)?.[1] ?? remainder;
		if (cells.length >= 4 && cells[0]) {
			rows.push({ session_id: cells[0], principal: cells[1] ?? "", surface: cells[2] ?? "", state: cells[3] ?? "", last_seen_at: ts });
		}
	}
	return rows;
}

/**
 * Bounded poll: newest rows first, so open sessions (heartbeating
 * every mirror cycle) and the recent-closed window are observed
 * without fetching the full, never-deleted history — the result
 * (and therefore `seen`, which evicts ids absent from it) stays
 * well under the CLI maxBuffer no matter how many closed rows
 * accumulate in the module.
 */
export const LIST_SESSIONS_SQL =
	"SELECT session_id, principal, surface, state, last_seen_at FROM cp_session WHERE state = 'open' OR state = 'closed' ORDER BY last_seen_at DESC LIMIT 1000";

function query(bin: string, db: string, serverArgs: string[]): Promise<Row[]> {
	return new Promise((resolve, reject) => {
		execFile(
			bin,
			["sql", db, LIST_SESSIONS_SQL, ...serverArgs],
			{ timeout: CLI_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
			(error, stdout) => (error ? reject(error) : resolve(parseRows(stdout))),
		);
	});
}

async function main(): Promise<void> {
	const env = process.env;
	const bin = env.PRESENCE_SPACETIME_BIN ?? join(homedir(), ".local/bin/spacetime");
	const db = env.PRESENCE_SPACETIME_DB ?? "substrate-control-plane";
	const serverArgs = env.PRESENCE_SPACETIME_SERVER ? ["-s", env.PRESENCE_SPACETIME_SERVER] : [];
	const intervalMs = parseIntervalMs(env.PRESENCE_SUBSCRIBE_INTERVAL_MS, 5_000);
	const once = process.argv.includes("--once");
	const seen = new Map<string, string>();
	const poll = async () => {
		try {
			const rows = await query(bin, db, serverArgs);
			const current = new Set<string>();
			for (const row of rows) {
				current.add(row.session_id);
				const fingerprint = `${row.state}|${row.last_seen_at}`;
				if (seen.get(row.session_id) !== fingerprint) {
					seen.set(row.session_id, fingerprint);
					process.stdout.write(
						`[presence-subscribe] ${new Date().toISOString()} ${row.session_id} ${row.state} principal=${row.principal} surface=${row.surface} last_seen_at=${row.last_seen_at}\n`,
					);
				}
			}
			// Evict sessions no longer present, so a reinserted session with
			// an identical fingerprint is logged again and `seen` stays bounded.
			for (const id of [...seen.keys()]) {
				if (!current.has(id)) seen.delete(id);
			}
		} catch (cause) {
			// Transient CLI timeout / dead endpoint: log and retry next interval.
			process.stderr.write(`[presence-subscribe] poll failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
		}
	};
	await poll();
	if (once) return;
	for (;;) {
		await new Promise((resolve) => setTimeout(resolve, intervalMs));
		await poll();
	}
}

if (import.meta.main) {
	await main();
}
