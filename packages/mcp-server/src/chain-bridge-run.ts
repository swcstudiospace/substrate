#!/usr/bin/env bun
/**
 * Chain bridge entry point (W3 Unit B, resource uplift).
 *
 *   bun packages/mcp-server/src/chain-bridge-run.ts
 *
 * One supervised long-running service (`chain-bridge.service`,
 * Restart=always) that lifts the testnet chain's two log-only sources
 * onto the estate JetStream plane:
 *
 *   1. SOON tailer — polls `getSlot` on the loopback RPC front
 *      (default http://127.0.0.1:8899) every ~10s and emits
 *      `continuum.chain.soon.slot` at most every ~30s.
 *   2. Devnet anchor tailer — follows the substrate-anchor journal and
 *      re-scans it periodically; `[anchor] <ISO> anchored <sig>` lines
 *      become `continuum.chain.devnet.anchor`. On first start it
 *      backfills today's (UTC) anchor signatures already in the
 *      journal. A state file records the last processed signature;
 *      JetStream dedupe keys (the signature itself) make any
 *      re-emission safe regardless.
 *   3. Health — a dead-man pattern: SOON RPC unreachable, or the slot
 *      not advancing for >120s, emits `continuum.chain.health`
 *      {state:"down"} once per episode and {state:"up"} on recovery.
 *      A `continuum.chain.bridge.heartbeat` every 60s makes the
 *      bridge's own silence detectable.
 *
 * Ordering/persistence orchestration lives in `ChainBridgeCore` /
 * `AnchorDispatcher` (chain-bridge.ts), unit-tested there; this file
 * is only process wiring: env, journalctl fetch/follow, RPC fetch,
 * timers, signals. Scans reserve their whole batch (and defer follow
 * events) so delivery stays in journal order, and the persisted
 * failed anchor is retried directly from its stored payload on every
 * scan/start — independent of journal rotation and cursor position.
 * If it can never publish, every retry/block is logged and the
 * operator escape is CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1 (restart with
 * it set: the failed anchor is logged as SKIPPED, never published,
 * and held/later anchors proceed).
 *
 * The bridge consumes the anchor journal as its source; it does not
 * fix or edit the anchor job (the `[anchor] NATS unreachable` defect
 * at anchor-run.ts:58 belongs to the substrate lane).
 *
 * Env: CHAIN_BRIDGE_SOON_RPC_URL (default http://127.0.0.1:8899),
 * CHAIN_BRIDGE_STATE_PATH (default
 * /var/lib/chain-bridge/state.json), CHAIN_BRIDGE_NATS_URL /
 * SUBSTRATE_NATS_URL (process environment only, delivered by the
 * unit's EnvironmentFile — see chain-bridge-publisher.ts),
 * CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1 (operator escape above).
 */
import { execFile, spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { dirname, isAbsolute } from "node:path";
import {
	type BridgeState,
	ChainBridgeCore,
	SUBJECT_HEARTBEAT,
	buildHeartbeatPayload,
	emptyBridgeState,
	journalScanSince,
	parseAnchorLine,
	parseBridgeState,
} from "./chain-bridge.ts";
import { type NatsEndpoint, publishJetStream, resolveEndpoint } from "./chain-bridge-publisher.ts";

const SOON_RPC_URL = process.env.CHAIN_BRIDGE_SOON_RPC_URL ?? "http://127.0.0.1:8899";
const STATE_PATH = process.env.CHAIN_BRIDGE_STATE_PATH ?? "/var/lib/chain-bridge/state.json";
// The flag registry documents CHAIN_BRIDGE_STATE_PATH as an absolute
// file path; a relative value would silently anchor the cursor file
// to the unit's WorkingDirectory (F-41). Fail the start visibly
// instead of running with a cursor nobody can find.
if (!isAbsolute(STATE_PATH)) {
	process.stderr.write(`[chain-bridge] CHAIN_BRIDGE_STATE_PATH must be an absolute path, got: ${STATE_PATH}\n`);
	process.exit(1);
}
const POLL_MS = 10_000;
const HEARTBEAT_MS = 60_000;
const JOURNAL_RESCAN_MS = 300_000;
const RPC_TIMEOUT_MS = 5_000;
/** Cap on one unterminated journal-follow line held in memory (F-13). */
const MAX_FOLLOW_LINE_BYTES = 1024 * 1024;

function log(message: string): void {
	process.stderr.write(`[chain-bridge] ${message}\n`);
}

let endpoint: NatsEndpoint | null = null;
let publishFailures = 0;

async function publish(subject: string, payload: Record<string, unknown>, dedupeKey: string): Promise<boolean> {
	if (endpoint === null) endpoint = await resolveEndpoint();
	if (endpoint === null) {
		publishFailures++;
		log(`publish skipped (no plane endpoint): ${subject}`);
		return false;
	}
	const ack = await publishJetStream(subject, JSON.stringify(payload), dedupeKey, endpoint);
	if (ack === null) {
		publishFailures++;
		log(`publish failed (no PUBACK): ${subject}`);
		return false;
	}
	return true;
}

// --- state ---------------------------------------------------------------

function loadState(): BridgeState {
	try {
		return parseBridgeState(readFileSync(STATE_PATH, "utf8"));
	} catch {
		return emptyBridgeState();
	}
}

function saveState(state: BridgeState): void {
	try {
		mkdirSync(dirname(STATE_PATH), { recursive: true });
		state.updatedAt = new Date().toISOString();
		// A per-process tmp name cannot collide with another writer or
		// be pre-planted, and the mode is enforced after the write —
		// writeFileSync's mode only applies when the file is created,
		// so a pre-existing tmp would otherwise keep wider modes (F-12).
		const tmp = `${STATE_PATH}.tmp-${process.pid}`;
		writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
		chmodSync(tmp, 0o600);
		renameSync(tmp, STATE_PATH);
	} catch {
		log("state save failed (continuing; dedupe keys keep re-emission safe)");
	}
}

async function fetchSlot(): Promise<number | null> {
	try {
		const response = await fetch(SOON_RPC_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }),
			signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
			// The RPC front is a single loopback endpoint; a redirect
			// would bounce the request at an arbitrary internal
			// service (F-40). A redirecting front reads as unreachable.
			redirect: "error",
		});
		if (!response.ok) return null;
		const body: unknown = await response.json();
		if (typeof body !== "object" || body === null) return null;
		const result = (body as Record<string, unknown>).result;
		// A slot is a non-negative safe integer; a float, negative or
		// >2^53 result would mint corrupt dedupe keys and payloads
		// downstream, so it reads as no slot (F-27). A JSON-RPC error
		// response has no result and lands here too.
		return typeof result === "number" && Number.isSafeInteger(result) && result >= 0 ? result : null;
	} catch {
		return null;
	}
}

const state = loadState();
const core = new ChainBridgeCore(state, {
	publish,
	saveState: () => saveState(state),
	log,
	fetchSlot,
});

if (process.env.CHAIN_BRIDGE_SKIP_FAILED_ANCHOR === "1" && state.failedAnchor !== null) {
	core.skipFailedAnchor("CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1");
}

// --- devnet anchor journal -------------------------------------------------

/** Today's UTC start, moved back to a failed anchor's day while one is pending so rescans keep retrying it across UTC midnight. */
function todayUtcStart(): string {
	return journalScanSince(Date.now(), core.firstFailedAnchor?.hour ?? null);
}

function journalctlText(args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile("journalctl", args, { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error) {
				const detail = typeof stderr === "string" ? stderr.trim() : "";
				reject(new Error(detail ? `${error.message}: ${detail}` : error.message));
				return;
			}
			resolve(stdout);
		});
	});
}

/**
 * One journal scan through the core (which defers follow events,
 * retries the persisted failed anchor directly, and reserves the
 * after-cursor batch synchronously). A journalctl failure (missing
 * binary/unit, no journal access) is logged operator-visibly instead
 * of looking like an empty journal; the failed-anchor direct retry
 * still runs off the persisted payload.
 */
async function scanJournal(): Promise<void> {
	const since = todayUtcStart();
	await core.scanJournal(async () => {
		try {
			return await journalctlText(["-u", "substrate-anchor.service", "-o", "cat", "--no-pager", "--since", since]);
		} catch (error) {
			log(`journal scan failed (since ${since}): ${error instanceof Error ? error.message : String(error)}`);
			return null;
		}
	});
}

let followProcess: ReturnType<typeof spawn> | null = null;

function startJournalFollow(): void {
	const child = spawn("journalctl", ["-u", "substrate-anchor.service", "-o", "cat", "--no-pager", "-f", "-n", "0"], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	followProcess = child;
	let pending = "";
	// Decode incrementally: a multi-byte character split across chunks
	// must not corrupt the line, and a line that never terminates must
	// not grow the buffer without bound (F-13).
	const decoder = new StringDecoder("utf8");
	child.stdout?.on("data", (chunk: Buffer) => {
		pending += decoder.write(chunk);
		for (;;) {
			const idx = pending.indexOf("\n");
			if (idx < 0) break;
			const line = pending.slice(0, idx);
			pending = pending.slice(idx + 1);
			const event = parseAnchorLine(line);
			// While a scan batch is reserved the core defers this behind
			// the batch; a blocked (failed-anchor) result is held and
			// logged by the dispatcher, never silently dropped.
			if (event) void core.emitAnchor(event);
		}
		// The cap is on BYTES: `pending.length` counts UTF-16 code
		// units, so a multibyte line could otherwise reach ~4x the
		// cap in memory (F-58). Byte length is only measured once the
		// cheap unit count says the line could be near the cap.
		if (pending.length > MAX_FOLLOW_LINE_BYTES / 4 && Buffer.byteLength(pending, "utf8") > MAX_FOLLOW_LINE_BYTES) {
			log(`journal follow: dropping an unterminated line over ${MAX_FOLLOW_LINE_BYTES} bytes (periodic rescan covers the gap)`);
			pending = "";
		}
	});
	child.stderr?.on("data", (chunk: Buffer) => {
		const text = chunk.toString("utf8").trim();
		if (text) log(`journal follow stderr: ${text}`);
	});
	let restarted = false;
	const restart = (): void => {
		if (restarted) return;
		restarted = true;
		log("journal follow exited; restarting in 10s (periodic rescan covers the gap)");
		if (followProcess === child) followProcess = null;
		setTimeout(startJournalFollow, 10_000).unref();
	};
	child.on("error", (error: Error) => {
		log(`journal follow failed to start: ${error.message}`);
		restart();
	});
	child.on("exit", restart);
}

// --- main --------------------------------------------------------------------

const anchorsDisabled = process.env.CHAIN_BRIDGE_DISABLE_ANCHORS === "1";
log(`starting: soon rpc ${SOON_RPC_URL}, state ${STATE_PATH}${anchorsDisabled ? ", anchors disabled by env" : ""}`);
if (!anchorsDisabled) {
	await scanJournal();
	log(`backfill done: ${state.anchorsEmitted} anchor(s) emitted this process, last=${state.lastAnchorSignature ?? "none"}`);
	startJournalFollow();
}

const rescanTimer = setInterval(() => {
	if (!anchorsDisabled) void scanJournal();
}, JOURNAL_RESCAN_MS);
const pollTimer = setInterval(() => void core.pollSoon(), POLL_MS);
// Initialised to the start time so the first heartbeat goes out one
// interval after start; starting at 0 made the 5s tick fire one
// immediately, and a restart inside the same minute bucket collided
// with the previous process's heartbeat dedupe key (F-26).
let lastHeartbeatMs = Date.now();
const heartbeatTimer = setInterval(() => {
	const now = Date.now();
	if (now - lastHeartbeatMs >= HEARTBEAT_MS) {
		lastHeartbeatMs = now;
		void publish(SUBJECT_HEARTBEAT, buildHeartbeatPayload(now), `chain-bridge:heartbeat:${Math.floor(now / HEARTBEAT_MS)}`);
	}
}, 5_000);
void core.pollSoon();

function shutdown(signal: string): void {
	log(`received ${signal}; shutting down (publish failures this run: ${publishFailures})`);
	clearInterval(rescanTimer);
	clearInterval(pollTimer);
	clearInterval(heartbeatTimer);
	followProcess?.kill();
	process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
