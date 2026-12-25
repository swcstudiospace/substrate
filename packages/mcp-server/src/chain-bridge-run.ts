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
 * The bridge consumes the anchor journal as its source; it does not
 * fix or edit the anchor job (the `[anchor] NATS unreachable` defect
 * at anchor-run.ts:58 belongs to the substrate lane).
 *
 * Env: CHAIN_BRIDGE_SOON_RPC_URL (default http://127.0.0.1:8899),
 * CHAIN_BRIDGE_STATE_PATH (default
 * /var/lib/chain-bridge/state.json), CHAIN_BRIDGE_NATS_URL /
 * SUBSTRATE_NATS_URL (else read in-process from
 * /etc/substrate/substrate.env — see chain-bridge-publisher.ts).
 */
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	type AnchorEvent,
	type BridgeState,
	type PendingHealthTransition,
	SUBJECT_DEVNET_ANCHOR,
	SUBJECT_HEARTBEAT,
	SUBJECT_HEALTH,
	SUBJECT_SOON_SLOT,
	SoonHealthTracker,
	anchorDedupeKey,
	buildAnchorPayload,
	buildHeartbeatPayload,
	buildHealthPayload,
	buildSlotPayload,
	emptyBridgeState,
	eventsAfterCursor,
	journalScanSince,
	parseAnchorLine,
	parseBridgeState,
	shouldEmitSlot,
	soonSlotDedupeKey,
} from "./chain-bridge.ts";
import { type NatsEndpoint, publishJetStream, resolveEndpoint } from "./chain-bridge-publisher.ts";

const SOON_RPC_URL = process.env.CHAIN_BRIDGE_SOON_RPC_URL ?? "http://127.0.0.1:8899";
const STATE_PATH = process.env.CHAIN_BRIDGE_STATE_PATH ?? "/var/lib/chain-bridge/state.json";
const POLL_MS = 10_000;
const HEARTBEAT_MS = 60_000;
const JOURNAL_RESCAN_MS = 300_000;
const RPC_TIMEOUT_MS = 5_000;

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

const state = loadState();

function saveState(): void {
	try {
		mkdirSync(dirname(STATE_PATH), { recursive: true });
		state.updatedAt = new Date().toISOString();
		const tmp = `${STATE_PATH}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
		renameSync(tmp, STATE_PATH);
	} catch {
		log("state save failed (continuing; dedupe keys keep re-emission safe)");
	}
}

// --- devnet anchor tailer --------------------------------------------------

const seenAnchorSignatures = new Set<string>();
// Bound for the in-process duplicate guard: recent signatures plus the
// persisted cursor and any in-flight/failed signature (see prune below).
// Older signatures are already excluded by eventsAfterCursor on rescan,
// so retaining them forever only leaks memory in this long-lived daemon.
const MAX_SEEN_ANCHOR_SIGNATURES = 32;
const inFlightAnchors = new Map<string, Promise<boolean>>();
let anchorChain: Promise<void> = Promise.resolve();
// The earliest anchor whose publish failed. Later anchors are held
// behind it so the persisted cursor can never advance past a lost
// anchor; the periodic rescan retries it before anything after it.
// Restored from persisted state so a restart (even past UTC midnight,
// when a today-only rescan would exclude it) still retries it.
let firstFailedAnchor: AnchorEvent | null = state.failedAnchor !== null ? { ...state.failedAnchor } : null;

/**
 * Publishes one anchor through a process-wide serial chain, so the
 * follow tailer and journal scans can never publish concurrently,
 * double-publish a signature, or complete out of journal order.
 * Concurrent calls for the same signature share one in-flight
 * promise. Resolves true only when the anchor is published (or a
 * previous publish of it already succeeded).
 */
function emitAnchor(event: AnchorEvent): Promise<boolean> {
	if (seenAnchorSignatures.has(event.signature)) return Promise.resolve(true);
	const inFlight = inFlightAnchors.get(event.signature);
	if (inFlight) return inFlight;
	const task = anchorChain.then(async (): Promise<boolean> => {
		if (seenAnchorSignatures.has(event.signature)) return true;
		if (firstFailedAnchor !== null && firstFailedAnchor.signature !== event.signature) return false;
		const ok = await publish(SUBJECT_DEVNET_ANCHOR, buildAnchorPayload(event, Date.now()), anchorDedupeKey(event.signature));
		if (!ok) {
			if (firstFailedAnchor === null) {
				firstFailedAnchor = event;
				state.failedAnchor = event;
				saveState();
			}
			return false;
		}
		if (firstFailedAnchor?.signature === event.signature) {
			firstFailedAnchor = null;
			state.failedAnchor = null;
		}
		seenAnchorSignatures.add(event.signature);
		state.lastAnchorSignature = event.signature;
		state.lastAnchorHour = event.hour;
		state.anchorsEmitted++;
		saveState();
		pruneSeenAnchorSignatures();
		return true;
	});
	anchorChain = task.then(
		() => undefined,
		() => undefined,
	);
	inFlightAnchors.set(event.signature, task);
	void task.then(() => {
		if (inFlightAnchors.get(event.signature) === task) inFlightAnchors.delete(event.signature);
	});
	return task;
}

/** Prunes the seen set to the most recent signatures, never dropping the persisted cursor, an in-flight signature, or the first failed one. */
function pruneSeenAnchorSignatures(): void {
	if (seenAnchorSignatures.size <= MAX_SEEN_ANCHOR_SIGNATURES) return;
	const protectedSignatures = new Set<string>(inFlightAnchors.keys());
	if (state.lastAnchorSignature !== null) protectedSignatures.add(state.lastAnchorSignature);
	if (firstFailedAnchor !== null) protectedSignatures.add(firstFailedAnchor.signature);
	for (const signature of [...seenAnchorSignatures]) {
		if (seenAnchorSignatures.size <= MAX_SEEN_ANCHOR_SIGNATURES) break;
		if (!protectedSignatures.has(signature)) seenAnchorSignatures.delete(signature);
	}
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

/** Scans the journal since a wall-clock start; used for the start-of-day backfill and periodic rescans. Events up to the state file's recorded signature are skipped, so a restart does not re-emit beyond the broker's dedupe window. A journalctl failure (missing binary/unit, no journal access) is logged operator-visibly instead of looking like an empty journal. */
async function scanJournal(since: string): Promise<void> {
	let text: string;
	try {
		text = await journalctlText(["-u", "substrate-anchor.service", "-o", "cat", "--no-pager", "--since", since]);
	} catch (error) {
		log(`journal scan failed (since ${since}): ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	if (!text) return;
	const events: AnchorEvent[] = [];
	for (const line of text.split("\n")) {
		const event = parseAnchorLine(line);
		if (event) events.push(event);
	}
	// Stop at the first failed publish: continuing would let a later
	// success advance the cursor past the failed signature, and the
	// next rescan's eventsAfterCursor would then exclude it forever.
	// The failed anchor stays ahead of the cursor and is retried by
	// the next periodic rescan.
	for (const event of eventsAfterCursor(events, state.lastAnchorSignature)) {
		if (!(await emitAnchor(event))) break;
	}
}

/** Today's UTC start, moved back to a failed anchor's day while one is pending so rescans keep retrying it across UTC midnight. */
function todayUtcStart(): string {
	return journalScanSince(Date.now(), firstFailedAnchor?.hour ?? state.failedAnchor?.hour ?? null);
}

let followProcess: ReturnType<typeof spawn> | null = null;

function startJournalFollow(): void {
	const child = spawn("journalctl", ["-u", "substrate-anchor.service", "-o", "cat", "--no-pager", "-f", "-n", "0"], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	followProcess = child;
	let pending = "";
	child.stdout?.on("data", (chunk: Buffer) => {
		pending += chunk.toString("utf8");
		for (;;) {
			const idx = pending.indexOf("\n");
			if (idx < 0) break;
			const line = pending.slice(0, idx);
			pending = pending.slice(idx + 1);
			const event = parseAnchorLine(line);
			if (event) void emitAnchor(event);
		}
	});
	// Surface (and drain) journalctl stderr so a missing unit/binary or
	// missing journal access is operator-visible instead of silent.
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
	// A spawn failure (e.g. journalctl missing) surfaces as `error`,
	// not `exit`; without a listener it would crash the bridge.
	child.on("error", (error: Error) => {
		log(`journal follow failed to start: ${error.message}`);
		restart();
	});
	child.on("exit", restart);
}

// --- SOON tailer + health ----------------------------------------------------

const health = new SoonHealthTracker();
health.restore(state.health);
let lastSlotEmitMs: number | null = state.lastSlotEmitMs;
let lastHeartbeatMs = 0;

async function fetchSlot(): Promise<number | null> {
	try {
		const response = await fetch(SOON_RPC_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }),
			signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
		});
		if (!response.ok) return null;
		const body: unknown = await response.json();
		if (typeof body !== "object" || body === null) return null;
		const result = (body as Record<string, unknown>).result;
		return typeof result === "number" ? result : null;
	} catch {
		return null;
	}
}

// Transitions the tracker has already consumed but the plane has not
// yet acked. Retried (in order, with the original dedupe key) on
// every poll until the publish succeeds, so a failed PUBACK cannot
// permanently lose a down or up episode. Restored from persisted
// state after a restart, along with the tracker episode snapshot.
const pendingHealth: PendingHealthTransition[] = state.pendingHealth.map((pending) => ({ ...pending }));

function persistHealthState(): void {
	state.health = health.snapshot();
	state.pendingHealth = pendingHealth.map((pending) => ({ ...pending }));
	state.lastSlotEmitMs = lastSlotEmitMs;
	saveState();
}

async function flushHealth(): Promise<void> {
	while (pendingHealth.length > 0) {
		const pending = pendingHealth[0] as PendingHealthTransition;
		const ok = await publish(SUBJECT_HEALTH, buildHealthPayload(pending.state, pending.reason, Date.now()), pending.dedupeKey);
		if (!ok) return;
		// Remove by identity, not shift(): a transition queued while this
		// publish was in flight must never be dropped unpublished.
		const idx = pendingHealth.indexOf(pending);
		if (idx >= 0) pendingHealth.splice(idx, 1);
		persistHealthState();
	}
}

async function emitHealth(state_: "up" | "down", reason: string | null): Promise<void> {
	pendingHealth.push({ state: state_, reason, dedupeKey: `chain-health:${state_}:${Date.now()}` });
	persistHealthState();
	await flushHealth();
}

// In-flight guard: a poll can outlast the 10s interval when the plane/RPC
// are down (sudo resolve + RPC timeouts + publish timeouts), and a second
// concurrent poll would double-publish/flush the shared pendingHealth queue.
let pollInFlight = false;

async function pollSoon(): Promise<void> {
	if (pollInFlight) return;
	pollInFlight = true;
	try {
		await flushHealth();
		const now = Date.now();
		const slot = await fetchSlot();
		if (slot === null) {
			const transition = health.observeFailure("soon rpc unreachable");
			persistHealthState();
			if (transition) await emitHealth(transition.state, transition.reason);
			return;
		}
		const transition = health.observeSlot(slot, now);
		const stall = health.tick(now);
		persistHealthState();
		if (transition) await emitHealth(transition.state, transition.reason);
		if (stall) await emitHealth(stall.state, stall.reason);
		if (!health.isDown && shouldEmitSlot(lastSlotEmitMs, now)) {
			const ok = await publish(SUBJECT_SOON_SLOT, buildSlotPayload(slot, now), soonSlotDedupeKey(slot));
			if (ok) {
				lastSlotEmitMs = now;
				state.lastSoonSlotEmitted = slot;
				persistHealthState();
			}
		}
	} finally {
		pollInFlight = false;
	}
}

// --- main --------------------------------------------------------------------

const anchorsDisabled = process.env.CHAIN_BRIDGE_DISABLE_ANCHORS === "1";
log(`starting: soon rpc ${SOON_RPC_URL}, state ${STATE_PATH}${anchorsDisabled ? ", anchors disabled by env" : ""}`);
if (!anchorsDisabled) {
	await scanJournal(todayUtcStart());
	log(`backfill done: ${state.anchorsEmitted} anchor(s) emitted this process, last=${state.lastAnchorSignature ?? "none"}`);
	startJournalFollow();
}

const rescanTimer = setInterval(() => {
	if (!anchorsDisabled) void scanJournal(todayUtcStart());
}, JOURNAL_RESCAN_MS);
const pollTimer = setInterval(() => void pollSoon(), POLL_MS);
const heartbeatTimer = setInterval(() => {
	const now = Date.now();
	if (now - lastHeartbeatMs >= HEARTBEAT_MS) {
		lastHeartbeatMs = now;
		void publish(SUBJECT_HEARTBEAT, buildHeartbeatPayload(now), `chain-bridge:heartbeat:${Math.floor(now / HEARTBEAT_MS)}`);
	}
}, 5_000);
void pollSoon();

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
