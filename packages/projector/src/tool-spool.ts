/**
 * What a harness host keeps when a tool receipt cannot be posted: the collectors' bounded `EventSpool` in a file of
 * its own, and a journal of the receipts that were dropped, by surface and cause. A later report that the server
 * accepts, or the end of the session, sends the parked ones. Nothing here throws into the harness.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { EventSpool, spoolConfig, type SpoolDelivery, type SpoolDropCause, type SpoolDropReport, type SpoolEntry } from "../../collectors/src/spool.ts";
import type { EventInput } from "../../mcp-server/src/types.ts";
import { type Env, type FetchLike, postEvent } from "./dataplane/client.ts";
import { appendJournal, journalPath, stateDir } from "./dataplane/journal.ts";

/** A drain starts no new replay past this; each request keeps its own timeout. */
const DRAIN_BUDGET_MS = 1000;
/** At this size the drop journal is rotated to one `.1` file. */
const DROPS_MAX_BYTES = 64 * 1024;

/** `refused` is a permanent 4xx of the server, `queue` a report a harness had no room to run. */
export type DropCause = SpoolDropCause | "refused" | "queue";

const spoolPath = (env: Env): string => join(stateDir(env), "tool-receipts-spool.jsonl");
const dropsPath = (env: Env): string => join(stateDir(env), "tool-capture-drops.jsonl");

export function recordDrop(env: Env, surface: string, cause: DropCause, count = 1): void {
	try {
		const path = dropsPath(env);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		try {
			if (statSync(path).size >= DROPS_MAX_BYTES) renameSync(path, `${path}.1`);
		} catch {
			// No journal yet, or another process rotated it first.
		}
		appendFileSync(path, `${JSON.stringify({ at: Date.now(), surface, cause, count })}\n`, { mode: 0o600 });
	} catch {
		// An unwritable state directory cannot count its own drops.
	}
}

/** Receipts this host dropped since `sinceMs`, by surface, as far as the drop journal still reaches. */
export function droppedBySurface(env: Env, sinceMs: number): Map<string, number> {
	const dropped = new Map<string, number>();
	const path = dropsPath(env);
	for (const file of [`${path}.1`, path]) {
		let text: string;
		try {
			text = readFileSync(file, "utf8");
		} catch {
			continue;
		}
		for (const line of text.split("\n")) {
			try {
				const entry: unknown = JSON.parse(line);
				if (typeof entry !== "object" || entry === null || !("at" in entry) || !("surface" in entry) || !("count" in entry)) continue;
				const { at, surface, count } = entry;
				if (typeof at !== "number" || at < sinceMs || typeof surface !== "string" || typeof count !== "number") continue;
				dropped.set(surface, (dropped.get(surface) ?? 0) + count);
			} catch {
				// A torn or empty line is not a count.
			}
		}
	}
	return dropped;
}

function countDrops(env: Env, { cause, count, sample }: SpoolDropReport): void {
	for (const entry of sample) recordDrop(env, entry.event.surface, cause);
	// The spool samples a bulk drop; the rest is counted under the surface of the oldest one.
	if (count > sample.length) recordDrop(env, sample[0]?.event.surface ?? "unknown", cause, count - sample.length);
}

/** One per file, so overlapping drains of a long-lived harness share one pass. */
const spools = new Map<string, EventSpool>();

function openSpool(env: Env): EventSpool {
	const path = spoolPath(env);
	let spool = spools.get(path);
	if (spool === undefined) {
		const { max, maxBytes, ttlMs, maxAttempts } = spoolConfig(env);
		spool = new EventSpool({ path, max, maxBytes, ttlMs, maxAttempts, onDrop: (report) => countDrops(env, report) });
		spools.set(path, spool);
	}
	return spool;
}

/** Receipts still parked on this host, by surface. */
export function pendingBySurface(env: Env): Map<string, number> {
	const pending = new Map<string, number>();
	for (const { event } of openSpool(env).list()) pending.set(event.surface, (pending.get(event.surface) ?? 0) + 1);
	return pending;
}

/** Whether a failed POST may succeed later: no answer, a server error or a rate limit. Any other 4xx is permanent. */
export const retryable = (status: number | undefined): boolean => status === undefined || status >= 500 || status === 429;

/** Parks one already redacted receipt event, keyed as it was first sent. */
export function parkReceipt(env: Env, event: EventInput & { idempotency_key: string }, status: number | undefined): void {
	try {
		const reason = status === undefined ? "unreachable" : `http-${status}`;
		openSpool(env).append({ key: event.idempotency_key, collector: "tool-capture", source: event.surface, event, reason });
	} catch {
		recordDrop(env, event.surface, "write_failed");
	}
}

/** Counts an acknowledged replay for the session's spool manifest, when the receipt had a position. */
function acknowledge(env: Env, { event }: SpoolEntry): void {
	const callId = event.payload?.["call_id"];
	if (event.payload?.["call_seq"] === undefined || typeof callId !== "string" || event.session_id === undefined) return;
	try {
		appendJournal(journalPath(env, event.surface, event.session_id), { k: "ack", c: callId });
	} catch {
		// The manifest then under-reports what was acknowledged.
	}
}

async function replay(entry: SpoolEntry, env: Env, fetchImpl: FetchLike): Promise<SpoolDelivery> {
	const surface = entry.event.surface;
	const sent = await postEvent({ surface, env, fetchImpl }, { ...entry.event, idempotency_key: entry.key }, { "x-substrate-replay": "1" });
	if (sent.ok) {
		acknowledge(env, entry);
		return { kind: "delivered" };
	}
	if (sent.status === undefined) return { kind: "hold", reason: "unreachable" };
	// This process's token is not the one for that surface: left for the process that has it.
	if (sent.status === 401 || sent.status === 403) return { kind: "skip", reason: `http-${sent.status}` };
	if (retryable(sent.status)) return { kind: "retry", reason: `http-${sent.status}` };
	recordDrop(env, surface, "refused");
	return { kind: "refused", status: sent.status };
}

/** Sends what is parked, oldest first. Costs one `stat` when nothing was ever parked. */
export async function drainReceipts(env: Env, fetchImpl: FetchLike = fetch): Promise<void> {
	try {
		if (!existsSync(spoolPath(env))) return;
		await openSpool(env).drain((entry) => replay(entry, env, fetchImpl), { all: true, budgetMs: DRAIN_BUDGET_MS });
	} catch {
		// The spool stays for the next call.
	}
}
