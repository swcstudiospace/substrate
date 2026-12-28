/**
 * Verifiable cold archive for one ledger period (catalog MF4, phase 112).
 *
 * `exportPeriod` writes one period's events as canonical NDJSON into the content-addressed blob store
 * (`blob-store.ts`, S3-compatible or local), then writes `archive/<period>/manifest.json` with the blob's
 * SHA-256, the event count, the first and last sequence ordinals and the chain head (the hash of the last
 * event). `verifyPeriod` re-reads the blob, recomputes its SHA-256, re-hashes every event with the ledger's
 * own `eventHash` and checks the manifest against the lines. The TTL is applied only after
 * `verifyTtlWindow` has verified every period the TTL would expire, and the TTL path also compares each
 * manifest's chain head with the live ledger. `restorePeriod` re-verifies its period without the live
 * comparison, so a restore stays available while Greptime is unreachable.
 *
 * Deliberate shape:
 * - Events are addressed by digest, not by path: the blob store is content-addressed, so the manifest's
 *   `sha256` is the only pointer to the bytes. Only the manifest lives at a path key.
 * - The ledger stores no per-event sequence column, so `first_seq` and `last_seq` are 1-based ordinals in
 *   the period's `(ts, id)` order. `last_seq` equals `count`.
 * - An empty period is refused and nothing is written: a read that failed would otherwise look like an
 *   empty period and clear the way for a TTL that deletes real events.
 * - The period is a UTC day `YYYY-MM-DD`, the key `docs/greptime-ledger.md` archives by.
 * - Reads of the period go through the injected `readPeriod` port. A failed read throws and writes nothing.
 * - Pure: no flag, no network, no deletion. Wiring to a flag and to the Greptime reader is the caller's.
 *
 * This module is separate from `ledger-archive.ts`, the uplift-3 day archive written to an operator
 * directory; the two do not share a manifest shape.
 */
import { z } from "zod";
import { type BlobStore, BlobStoreError, sha256Digest } from "./blob-store.ts";
import { canonicalJson, eventHash, parseStoredLine, StoredEvent } from "./event.ts";
import type { SubstrateEvent } from "./types.ts";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

/** Path-keyed object store for the manifest. An S3 client or a directory satisfies it. */
export interface ArchiveObjectStore {
	write(key: string, bytes: Uint8Array): Promise<void>;
	/** The bytes at `key`, or null when absent. */
	read(key: string): Promise<Uint8Array | null>;
}

export interface PeriodArchivePorts {
	/**
	 * The period's events, in any order. A `PeriodReadError` refuses the export; any other rejection
	 * propagates. Either way nothing is written.
	 */
	readPeriod(period: string): Promise<readonly SubstrateEvent[]>;
	/** Holds the NDJSON bytes, addressed by their SHA-256. */
	blobs: BlobStore;
	/** Holds `archive/<period>/manifest.json`. */
	objects: ArchiveObjectStore;
	/** Clock for `created_at`. Injected so a repeat export is byte-identical. Default: wall clock. */
	now?: () => Date;
	/**
	 * The live chain head of `period`: the hash of its newest live event, or null when the ledger holds
	 * no rows for it. Required by the TTL path; an absent port or a rejection refuses.
	 */
	liveHead?: ((period: string) => Promise<string | null>) | undefined;
	/** Every UTC day that holds live events. Required by the TTL window; an absent port or a rejection refuses. */
	livePeriods?: (() => Promise<readonly string[]>) | undefined;
	/**
	 * Whether a retention lock still holds the period's manifest and events blob in the bucket (XFD-18). Present for an R2 bucket: the TTL
	 * then also needs a lock, and a rejection refuses. Absent for any other bucket, where the gate is what it was before.
	 */
	retentionLocked?: ((manifest: ArchiveManifest) => Promise<boolean>) | undefined;
	/** Called after a period verifies successfully, with the period and the verification time (ISO-8601). Optional. */
	onVerified?: ((period: string, verifiedAt: string) => void) | undefined;
}

/** A failed period read. `truncated` is a read that reached the row cap: a partial period is never archived. */
export type PeriodReadRule = "invalid_period" | "truncated" | "timeout" | "unavailable";

export class PeriodReadError extends Error {
	readonly rule: PeriodReadRule;
	constructor(rule: PeriodReadRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "PeriodReadError";
		this.rule = rule;
	}
}

const DAY_MS = 86_400_000;

/** The start of a UTC day in epoch milliseconds, or NaN when `period` is not a `YYYY-MM-DD` day. */
export function dayStartMs(period: string): number {
	if (!DAY_RE.test(period)) return Number.NaN;
	return Date.parse(`${period}T00:00:00.000Z`);
}

/**
 * Length of each GreptimeDB duration unit in milliseconds, keyed by lowercase unit. Months and years take
 * their shortest length and `m` is a minute, because a window that is too short selects more periods to
 * verify: it refuses more often and never expires an unverified day.
 */
const DURATION_UNIT_MS: Readonly<Record<string, number>> = {
	ns: 1e-6,
	nsec: 1e-6,
	us: 1e-3,
	usec: 1e-3,
	ms: 1,
	msec: 1,
	s: 1_000,
	sec: 1_000,
	second: 1_000,
	seconds: 1_000,
	m: 60_000,
	min: 60_000,
	minute: 60_000,
	minutes: 60_000,
	h: 3_600_000,
	hr: 3_600_000,
	hour: 3_600_000,
	hours: 3_600_000,
	d: DAY_MS,
	day: DAY_MS,
	days: DAY_MS,
	w: 7 * DAY_MS,
	week: 7 * DAY_MS,
	weeks: 7 * DAY_MS,
	month: 28 * DAY_MS,
	months: 28 * DAY_MS,
	y: 365 * DAY_MS,
	year: 365 * DAY_MS,
	years: 365 * DAY_MS,
};

/** The span a GreptimeDB duration such as `180d` or `1h 30m` covers, in milliseconds. */
export function ttlWindowMs(duration: string): number {
	let total = 0;
	for (const [, count, unit] of duration.matchAll(/(\d+)\s*([a-zA-Z]+)/g)) {
		const ms = DURATION_UNIT_MS[(unit ?? "").toLowerCase()];
		if (ms === undefined) throw new TypeError(`not a GreptimeDB duration unit: ${unit}`);
		total += Number(count) * ms;
	}
	return total;
}

export const PERIOD_ARCHIVE_REFUSALS = [
	"invalid_period",
	"empty_period",
	"event_hash_mismatch",
	"manifest_missing",
	"manifest_invalid",
	"manifest_mismatch",
	"manifest_unreadable",
	"blob_missing",
	"blob_corrupt",
	"blob_unreadable",
	"digest_mismatch",
	"event_invalid",
	"read_refused",
	"live_unavailable",
	"live_mismatch",
	"retention_unlocked",
	"retention_unreadable",
] as const;

export type PeriodArchiveRefusalCode = (typeof PERIOD_ARCHIVE_REFUSALS)[number];

/** A named, typed refusal. `code` is the stable name callers branch on; `message` says what to do. */
export interface PeriodArchiveRefusal {
	readonly code: PeriodArchiveRefusalCode;
	readonly message: string;
}

export type PeriodArchiveOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: PeriodArchiveRefusal };

/**
 * The archive gate the Greptime client's TTL step runs with. `off` runs the ALTER with no gate, as before. `on` with
 * `ports` gates it on every expiring period verifying. `on` with `unavailable` refuses it; the reason says what is missing.
 */
export type ArchiveGateWiring =
	| { readonly flag: "off" }
	| { readonly flag: "on"; readonly ports: PeriodArchivePorts }
	| { readonly flag: "on"; readonly unavailable: string };

export const ArchiveManifestSchema = z.strictObject({
	period: z.string().regex(DAY_RE),
	count: z.number().int().positive(),
	first_seq: z.number().int().positive(),
	last_seq: z.number().int().positive(),
	sha256: z.string().regex(HEX64_RE),
	chain_head: z.string().regex(HEX64_RE),
	created_at: z.string(),
});

export type ArchiveManifest = z.infer<typeof ArchiveManifestSchema>;

/** The manifest object key for `period`. The period is validated first, so no input shapes the key. */
export function manifestKey(period: string): string {
	return `archive/${period}/manifest.json`;
}

function refused<T>(code: PeriodArchiveRefusalCode, message: string): PeriodArchiveOutcome<T> {
	return { ok: false, refusal: { code, message } };
}


function byTsThenId(a: SubstrateEvent, b: SubstrateEvent): number {
	if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
	if (a.id !== b.id) return a.id < b.id ? -1 : 1;
	return 0;
}

/**
 * The chain head of a period: the hash of its newest event in `(ts, id)` order, or null when it holds no events.
 * `exportPeriod` writes it into the manifest and the live check reads it from the ledger, so both compare one value.
 */
export function chainHeadOf(events: readonly SubstrateEvent[]): string | null {
	let head: SubstrateEvent | undefined;
	for (const event of events) if (head === undefined || byTsThenId(event, head) > 0) head = event;
	return head?.hash ?? null;
}

/** The first event whose stored hash is not the hash of its other fields, or null when all match. */
function firstHashMismatch(events: readonly SubstrateEvent[]): SubstrateEvent | null {
	for (const event of events) {
		const { hash, ...rest } = event;
		if (eventHash(rest) !== hash) return event;
	}
	return null;
}

/**
 * The first event that breaks the computed hash chain in archive order, or null when the chain holds. The
 * estate's ledger chain is computed, not stored: Greptime events mostly carry `prev = null`, and
 * `wh_v_ledger_chain` (planes/databend.ts) derives each event's expected prev as the hash of the previous
 * event in its session in `(ts, event_id)` order. This check therefore recomputes that chain over the
 * archive's `(ts, id)` order and treats a stored `prev` as advisory evidence against it: an absent `prev`
 * is not a break, but a present one that disagrees with the computed prev is (owner ruling D7,
 * 2026-12-29: verify against the computed chain; stored prevs are not backfilled). The first event of a session
 * in the archive may reach outside the archive, so its `prev` is unchecked; the `(ts, id)` order itself is
 * still checked exactly. What this cannot catch is a rewrite of events whose stored prevs are absent,
 * re-sealed with recomputed hashes and a fresh manifest; the TTL path's live full-set anchor
 * (liveHeadRefusal) is the external check that catches it before expiry.
 */
function firstChainMismatch(events: readonly SubstrateEvent[]): SubstrateEvent | null {
	const lastBySession = new Map<string | null, SubstrateEvent>();
	for (const [index, event] of events.entries()) {
		const prior = events[index - 1];
		if (prior !== undefined && byTsThenId(prior, event) >= 0) return event;
		const priorInSession = lastBySession.get(event.session_id);
		if (priorInSession !== undefined && event.prev !== null && event.prev !== priorInSession.hash) return event;
		lastBySession.set(event.session_id, event);
	}
	return null;
}

/** Canonical NDJSON: one `canonicalJson` line per event, newline-terminated. */
function encodeNdjson(events: readonly SubstrateEvent[]): Uint8Array {
	const text = events.map((event) => canonicalJson(event)).join("\n") + "\n";
	return new TextEncoder().encode(text);
}

/**
 * Parse NDJSON back into events. A line must parse, match `StoredEvent`, and re-encode to the same bytes:
 * a field the schema would strip is a tamper, not a no-op.
 */
function decodeNdjson(bytes: Uint8Array): SubstrateEvent[] | string {
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return "the NDJSON is not valid UTF-8";
	}
	if (text.length === 0) return [];
	if (!text.endsWith("\n")) return "the NDJSON does not end with a newline";
	const events: SubstrateEvent[] = [];
	for (const [index, line] of text.slice(0, -1).split("\n").entries()) {
		const event = parseStoredLine(line, StoredEvent);
		if (event === null) return `line ${index + 1} is not a valid event`;
		if (canonicalJson(event) !== line) return `line ${index + 1} is not in canonical form`;
		events.push(event);
	}
	return events;
}

/**
 * Archive one period. Writes the events blob, then the manifest; a failure before the manifest leaves an
 * unreferenced blob, never a manifest that points at missing bytes.
 */
export async function exportPeriod(ports: PeriodArchivePorts, period: string): Promise<PeriodArchiveOutcome<ArchiveManifest>> {
	if (!DAY_RE.test(period)) return refused("invalid_period", `a period is a UTC day YYYY-MM-DD, got ${JSON.stringify(period)}`);
	let read: readonly SubstrateEvent[];
	try {
		read = await ports.readPeriod(period);
	} catch (error) {
		if (error instanceof PeriodReadError) {
			return refused("read_refused", `period ${period} could not be read in full (${error.rule}): ${error.message}; nothing is archived`);
		}
		throw error;
	}
	const events = [...read].sort(byTsThenId);
	const chain_head = chainHeadOf(events);
	if (chain_head === null) {
		return refused("empty_period", `period ${period} has no events; nothing is archived and no TTL may follow`);
	}
	const mismatch = firstHashMismatch(events);
	if (mismatch !== null) {
		return refused("event_hash_mismatch", `event ${mismatch.id} does not hash to its stored hash; the ledger row is damaged, nothing archived`);
	}
	const bytes = encodeNdjson(events);
	const sha256 = await ports.blobs.put(bytes);
	const manifest: ArchiveManifest = {
		period,
		count: events.length,
		first_seq: 1,
		last_seq: events.length,
		sha256,
		chain_head,
		created_at: (ports.now?.() ?? new Date()).toISOString(),
	};
	await ports.objects.write(manifestKey(period), new TextEncoder().encode(canonicalJson(manifest)));
	return { ok: true, value: manifest };
}

async function readManifest(objects: ArchiveObjectStore, period: string): Promise<PeriodArchiveOutcome<ArchiveManifest>> {
	let raw: Uint8Array | null;
	try {
		raw = await objects.read(manifestKey(period));
	} catch (error) {
		return refused("manifest_unreadable", `the manifest for ${period} could not be read, so its archive cannot be verified: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (raw === null) return refused("manifest_missing", `no manifest for ${period}; the period was never archived`);
	let json: unknown;
	try {
		json = JSON.parse(new TextDecoder().decode(raw));
	} catch {
		return refused("manifest_invalid", `the manifest for ${period} is not JSON`);
	}
	const parsed = ArchiveManifestSchema.safeParse(json);
	if (!parsed.success) return refused("manifest_invalid", `the manifest for ${period} does not match the archive manifest shape`);
	if (parsed.data.period !== period) {
		return refused("manifest_mismatch", `the manifest at ${manifestKey(period)} names period ${parsed.data.period}`);
	}
	return { ok: true, value: parsed.data };
}

export interface VerifiedPeriod {
	readonly manifest: ArchiveManifest;
	readonly events: readonly SubstrateEvent[];
}

/**
 * Re-verify one archived period from the manifest and the blob alone: the blob exists and its SHA-256 is
 * the manifest's; every line is a canonical event whose hash recomputes; the count, sequence ordinals and
 * chain head agree with the manifest. A blob store that rejects bytes against their digest is a refusal,
 * not an exception.
 */
export async function verifyPeriod(
	ports: PeriodArchivePorts,
	period: string,
	options: { readonly liveHead?: boolean } = {},
): Promise<PeriodArchiveOutcome<VerifiedPeriod>> {
	if (!DAY_RE.test(period)) return refused("invalid_period", `a period is a UTC day YYYY-MM-DD, got ${JSON.stringify(period)}`);
	const manifestOutcome = await readManifest(ports.objects, period);
	if (!manifestOutcome.ok) return manifestOutcome;
	const manifest = manifestOutcome.value;

	let bytes: Uint8Array | null;
	try {
		bytes = await ports.blobs.get(manifest.sha256);
	} catch (error) {
		if (error instanceof BlobStoreError && error.rule === "corrupt") {
			return refused("blob_corrupt", `the events blob ${manifest.sha256} does not match its digest; restore it from a verified copy`);
		}
		return refused(
			"blob_unreadable",
			`the events blob ${manifest.sha256} could not be read: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (bytes === null) return refused("blob_missing", `the events blob ${manifest.sha256} for ${period} is absent`);
	if (sha256Digest(bytes) !== manifest.sha256) {
		return refused("digest_mismatch", `the events for ${period} hash to a different digest than the manifest records`);
	}

	const decoded = decodeNdjson(bytes);
	if (typeof decoded === "string") return refused("event_invalid", `the events for ${period}: ${decoded}`);
	const mismatch = firstHashMismatch(decoded);
	if (mismatch !== null) {
		return refused("event_hash_mismatch", `event ${mismatch.id} in ${period} does not hash to its stored hash`);
	}
	const broken = firstChainMismatch(decoded);
	if (broken !== null) {
		return refused("event_hash_mismatch", `event ${broken.id} in ${period} breaks the hash chain or its (ts, id) order`);
	}
	const last = decoded[decoded.length - 1];
	if (
		decoded.length !== manifest.count ||
		manifest.first_seq !== 1 ||
		manifest.last_seq !== manifest.count ||
		last === undefined ||
		last.hash !== manifest.chain_head
	) {
		return refused("manifest_mismatch", `the manifest for ${period} disagrees with its events (count, sequence or chain head)`);
	}
	// When a live anchor port is explicitly requested, the full-set live comparison runs: a truncated prefix with
	// recomputed digest/count and unchanged chain head must not pass as canonical. Default is manifest and blob alone.
	if (options.liveHead === true) {
		const against = await liveHeadRefusal(ports, period, manifest, { manifest, events: decoded });
		if (against !== null) return { ok: false, refusal: against };
	}
	ports.onVerified?.(period, new Date().toISOString());
	return { ok: true, value: { manifest, events: decoded } };
}

/**
 * The live comparison the TTL path requires: the manifest's chain head must equal the ledger's live head for
 * `period`, and the live period's full event set (count and every ordered hash) must equal the archive's.
 * The full-set check is the external anchor outside the bucket: a bucket writer that deletes a session prefix
 * and recomputes the manifest's sha256/count cannot pass, because the live ledger still holds the deleted
 * events and the count/hashes will differ. An absent port or a rejected read is a refusal, not a pass.
 */
async function liveHeadRefusal(ports: PeriodArchivePorts, period: string, manifest: ArchiveManifest, verified?: VerifiedPeriod): Promise<PeriodArchiveRefusal | null> {
	if (ports.liveHead === undefined) {
		return { code: "live_unavailable", message: `no live-head port for ${period}, so its archive cannot be checked against the ledger` };
	}
	let live: string | null;
	try {
		live = await ports.liveHead(period);
	} catch (error) {
		return {
			code: "live_unavailable",
			message: `the live head of ${period} could not be read, so its archive cannot be checked: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
	if (live !== manifest.chain_head) {
		return {
			code: "live_mismatch",
			message: `the live chain head of ${period} is ${live ?? "absent"}, but its manifest records ${manifest.chain_head}`,
		};
	}
	// External anchor: compare the live event set against the verified archive events when both are available.
	// This defeats a bucket writer that truncates and re-seals the manifest: the live count and hashes differ.
	if (verified !== undefined) {
		try {
			const liveEvents = await ports.readPeriod(period);
			const liveSorted = [...liveEvents].sort(byTsThenId);
			if (liveSorted.length !== verified.events.length || liveSorted.length !== manifest.count) {
				return {
					code: "live_mismatch",
					message: `the live count of ${period} is ${liveSorted.length}, but its manifest records ${manifest.count}`,
				};
			}
			for (let i = 0; i < liveSorted.length; i++) {
				const archived = verified.events[i];
				const liveEvent = liveSorted[i];
				if (archived === undefined || liveEvent === undefined || archived.hash !== liveEvent.hash || archived.id !== liveEvent.id || archived.prev !== liveEvent.prev) {
					return {
						code: "live_mismatch",
						message: `the live events of ${period} do not match its archive at position ${i + 1}: the archive is truncated or rewritten`,
					};
				}
			}
		} catch (error) {
			return { code: "live_unavailable", message: `the live events of ${period} could not be read for the full-set anchor: ${error instanceof Error ? error.message : String(error)}` };
		}
	}
	return null;
}

/** Why the bucket's retention lock does not cover `manifest`'s period, or null when it does or no lock is required. */
async function retentionRefusal(ports: PeriodArchivePorts, manifest: ArchiveManifest): Promise<PeriodArchiveRefusalCode | null> {
	if (ports.retentionLocked === undefined) return null;
	try {
		return (await ports.retentionLocked(manifest)) ? null : "retention_unlocked";
	} catch {
		return "retention_unreadable";
	}
}

/**
 * The TTL window gate. Every UTC day whose start is before `now - ttlMs` is a period the TTL would expire
 * (its oldest rows may be past the cutoff), so each must verify against its manifest and its live head, and
 * in an R2 bucket hold a retention lock.
 * One failing period refuses the whole step, and the refusal names the period ids and codes, never event
 * content. Returns the expiring periods on success; the caller runs the ALTER only after this passes.
 */
export async function verifyTtlWindow(ports: PeriodArchivePorts, ttlMs: number, now: Date): Promise<PeriodArchiveOutcome<readonly string[]>> {
	if (ports.livePeriods === undefined) {
		return refused("live_unavailable", "no live-period port, so the TTL window cannot be checked; no TTL is applied");
	}
	let live: readonly string[];
	try {
		live = await ports.livePeriods();
	} catch (error) {
		return refused("live_unavailable", `the live periods could not be listed, so no TTL is applied: ${error instanceof Error ? error.message : String(error)}`);
	}
	const cutoff = now.getTime() - ttlMs;
	const expiring: string[] = [];
	for (const period of live) {
		const start = dayStartMs(period);
		if (Number.isNaN(start)) {
			return refused("invalid_period", `a live period is a UTC day YYYY-MM-DD, got ${JSON.stringify(period)}; no TTL is applied`);
		}
		if (start < cutoff) expiring.push(period);
	}
	const failures: Array<{ period: string; code: PeriodArchiveRefusalCode }> = [];
	for (const period of expiring) {
		const verified = await verifyPeriod(ports, period, { liveHead: true });
		const code = verified.ok ? await retentionRefusal(ports, verified.value.manifest) : verified.refusal.code;
		if (code !== null) failures.push({ period, code });
	}
	const first = failures[0];
	if (first !== undefined) {
		const named = failures.map((failure) => `${failure.period} (${failure.code})`).join(", ");
		return refused(
			first.code,
			`the TTL is refused and nothing is altered: ${failures.length} period(s) older than the window did not verify: ${named}`,
		);
	}
	return { ok: true, value: expiring };
}

/** The archived events of `period`, in archive order, returned only after the whole archive re-verifies. */
export async function restorePeriod(ports: PeriodArchivePorts, period: string): Promise<PeriodArchiveOutcome<readonly SubstrateEvent[]>> {
	const verified = await verifyPeriod(ports, period, { liveHead: false });
	if (!verified.ok) return verified;
	return { ok: true, value: verified.value.events };
}
