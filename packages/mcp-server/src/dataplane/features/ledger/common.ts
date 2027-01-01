/**
 * What the ledger features share: external ports, ledger and anchor reads, input shapes and small server-side helpers.
 */
import { join } from "node:path";
import { execFileRunner, hourEnd, hourIso, hourStart, HOUR_MS, type Memo, merkleRootHex, parseMemo, type Runner } from "@substrate/ledger";
import { z } from "zod";
import { type BlobStore, LocalBlobStore } from "../../../blob-store.ts";
import { operatorSurfaces } from "../../../config.ts";
import { sha256Hex } from "../../../event.ts";
import type { AnchorRow, GreptimeClient, HourLeaf } from "../../../greptime.ts";
import { redact } from "../../../redact.ts";
import { rowToEvent } from "../../../service/event-query.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { type Actor, type FeatureApi, type FeatureDeps, type FeatureFilter, type FeatureId, type FeatureRecord, type ServerContext, walkLedger, walkRecords, type Writer, writerOf } from "../../engine/types.ts";
import { liveSessions } from "../steering/lib.ts";
import { type CommittedHead, divergencesOffThread } from "./audit-verify.ts";
import { externalSnark, type SnarkPort } from "./snark.ts";

/** The clients of external services, faked in tests at these boundaries. */
export interface LedgerPorts {
	/** Runs the solana CLI, `cast` and `snarkjs`. */
	runner: Runner;
	fetch: typeof fetch;
	env: Readonly<Record<string, string | undefined>>;
	log(line: string): void;
	/** Where archived chunks and proof artefacts go, or null when no store is configured. */
	blobs(deps: FeatureDeps): BlobStore | null;
	/** CF-LEDGER-07: per committed head, why the audit chain at `path` no longer extends it, or null. Walks the whole chain. */
	auditDivergences(path: string, heads: readonly CommittedHead[]): Promise<(string | null)[]>;
	/** CF-LEDGER-11's prover and verifier; null while it is off. */
	snark: SnarkPort | null;
}

export function defaultPorts(): LedgerPorts {
	return {
		runner: execFileRunner,
		fetch,
		env: process.env,
		log: (line) => {
			process.stderr.write(`${line}\n`);
		},
		blobs: (deps) => {
			const artefacts = deps.config.artefacts;
			return artefacts.enabled && artefacts.dir !== null ? new LocalBlobStore(join(artefacts.dir, "ledger-archive")) : null;
		},
		auditDivergences: divergencesOffThread,
		// Proving a period root takes minutes: 124 to 221 s on 8 cores of a loaded host (docs/dataplane/ledger-proofs.md).
		snark: externalSnark({ runner: (argv) => execFileRunner(argv, 600_000), env: process.env, fetch }),
	};
}

export const zId = z.string().min(1).max(200);
export const zDigest = z.string().regex(/^[0-9a-f]{64}$/);
export const zRepo = z.string().min(3).max(200);
export const zHour = z.string().max(30).refine((value) => Date.parse(value) % HOUR_MS === 0, "a whole UTC hour in ISO-8601");
export const noInput = z.strictObject({}).optional();

/** A short stable digest, so record keys stay bounded and one session's records share a prefix. */
export const short = (value: string): string => sha256Hex(value).slice(0, 24);

export function describe(cause: unknown): string {
	return redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200);
}

/** A guard over other subsystems: a read that fails is a refusal, never a pass. */
export async function refusal(work: () => Promise<string | null>): Promise<string | null> {
	try {
		return await work();
	} catch (cause) {
		return `a dependency is unavailable: ${describe(cause)}`;
	}
}

export function store(deps: FeatureDeps): GreptimeClient {
	const greptime = deps.substrate.greptime;
	if (greptime === null || greptime === undefined) throw new Error("the event ledger is not configured");
	return greptime;
}

export interface Anchored {
	row: AnchorRow;
	memo: Memo;
}

export async function anchoredHour(deps: FeatureDeps, periodMs: number): Promise<Anchored | null> {
	const row = await store(deps).anchorForPeriod(periodMs);
	if (row === null) return null;
	const memo = parseMemo(row.memo);
	if (memo === null) throw new Error(`the anchor row for ${hourIso(periodMs)} holds no anchor memo`);
	return { row, memo };
}

/**
 * Whether any hour a record could be located in from `hints` has an anchor. One anchor-row read per hour, so a sweep
 * does not read an hour's members for a record that cannot anchor yet. A read that fails is a no.
 */
export function anchorGate(deps: FeatureDeps): (hints: readonly string[]) => Promise<boolean> {
	const hours = new Map<number, Promise<boolean>>();
	const anchored = (periodMs: number): Promise<boolean> => {
		let answer = hours.get(periodMs);
		if (answer === undefined) {
			answer = anchoredHour(deps, periodMs).then(
				(found) => found !== null,
				() => false,
			);
			hours.set(periodMs, answer);
		}
		return answer;
	};
	return async (hints) => {
		for (const hint of hints) {
			const hour = hourStart(Date.parse(hint));
			if ((await anchored(hour)) || (await anchored(hourEnd(hour)))) return true;
		}
		return false;
	};
}

export const leafRoot = (leaves: readonly HourLeaf[]): string => merkleRootHex(leaves.map((leaf) => leaf.hash));

export interface Located {
	periodMs: number;
	leaves: HourLeaf[];
	index: number;
}

/** The ingest hour holding an event: searched from each hint's hour and the hour after it. */
export async function locate(deps: FeatureDeps, eventId: string, hints: readonly string[]): Promise<Located | null> {
	const hours = new Set<number>();
	for (const hint of hints) {
		const hour = hourStart(Date.parse(hint));
		hours.add(hour).add(hourEnd(hour));
	}
	for (const periodMs of hours) {
		const leaves = await store(deps).hourLeaves(periodMs);
		const index = leaves.findIndex((leaf) => leaf.event_id === eventId);
		if (index !== -1) return { periodMs, leaves, index };
	}
	return null;
}

/** Every event of a session, newest first. */
export async function sessionEvents(deps: FeatureDeps, sessionId: string, action?: string): Promise<SubstrateEvent[]> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(deps, { session_id: sessionId, ...(action === undefined ? {} : { action }) }, Number.POSITIVE_INFINITY)) events.push(event);
	return events;
}

export async function sessionEvent(deps: FeatureDeps, sessionId: string, eventId: string): Promise<SubstrateEvent | null> {
	let otherSession = false;
	try {
		const rows = await store(deps).eventsByIds([eventId], true);
		// Only the row of the requested id counts; anything else the store returns is ignored.
		const match = rows.find((row) => String(row.id) === eventId);
		if (match !== undefined) {
			const event = rowToEvent(match);
			if (event.session_id === sessionId) return event;
			otherSession = true;
		}
	} catch {
		// A by-id read that cannot run (ledger unreachable, or a row this code cannot read) leaves the walk below to answer.
	}
	// The id is stored under another session: no session walk can make it this session's event.
	if (otherSession) return null;
	// An event the by-id read does not return (not yet flushed) is looked for in the session's newest events, bounded.
	for await (const event of walkLedger(deps, { session_id: sessionId })) if (event.id === eventId) return event;
	return null;
}

export async function sessionEnded(deps: FeatureDeps, sessionId: string): Promise<boolean> {
	return (await deps.ledger({ session_id: sessionId, kind: "session.end", limit: 1 })).length > 0;
}

/** The surface a writer is, or null for the server's own appends and unstamped events. */
export const surfaceWriter = (writer: Writer | null): Surface | null => (writer === "server" ? null : writer);

const OWNER_TTL_MS = 60_000;
const OWNER_CAP = 1024;
type OwnerEntry = { owner: Surface; at: number };
/** Proven session owners, per ledger client, so a receipt check does not scan the session again: a proven owner does not change. */
const owners = new WeakMap<object, Map<string, OwnerEntry>>();

/** Whose session it is: the live registry's surface, else the oldest stamped writer. Null when nobody is proven. */
export async function sessionOwner(deps: FeatureDeps, sessionId: string): Promise<Surface | null> {
	const client = store(deps);
	const now = deps.now().getTime();
	const cached = owners.get(client)?.get(sessionId);
	if (cached !== undefined && now >= cached.at && now - cached.at < OWNER_TTL_MS) return cached.owner;
	const live = (await liveSessions(deps))?.find((session) => session.session_id === sessionId);
	let owner: Surface | null = live === undefined ? null : live.surface;
	if (owner === null) {
		// Newest first, so the last stamp seen is the oldest.
		for await (const event of walkLedger(deps, { session_id: sessionId }, Number.POSITIVE_INFINITY)) owner = surfaceWriter(writerOf(event)) ?? owner;
	}
	if (owner !== null) {
		let entries = owners.get(client);
		if (entries === undefined) {
			entries = new Map();
			owners.set(client, entries);
		}
		if (entries.size >= OWNER_CAP) entries.delete(entries.keys().next().value ?? "");
		entries.set(sessionId, { owner, at: now });
	}
	return owner;
}

/** A reason when the session is proven to be another surface's. A session nobody is proven to own is anyone's to open. */
export async function foreignSession(deps: FeatureDeps, surface: string, sessionId: string): Promise<string | null> {
	const owner = await sessionOwner(deps, sessionId);
	return owner !== null && owner !== surface ? "the session belongs to another surface" : null;
}

/** Why `actor` may not read what a session holds: repository scope when it has a repository, ownership when it has none. */
export async function sessionReadRefusal(deps: FeatureDeps, actor: Actor, sessionId: string, repo: string | null): Promise<string | null> {
	if (actor.isServer || actor.isOperator) return null;
	if (repo !== null) {
		const refused = await deps.substrate.scopedRepoRefusal("dataplane_get", actor.surface, repo, false);
		return refused === null ? null : `${refused.body.problem} (${refused.body.error})`;
	}
	return (await sessionOwner(deps, sessionId)) === actor.surface ? null : "the session belongs to another surface";
}

/** Whether a writer speaks with operator authority. */
export const operatorWriter = (deps: FeatureDeps, writer: Writer | null): boolean => writer === "server" || (writer !== null && operatorSurfaces(deps.config).has(writer));

export const operatorRead = (actor: Actor): boolean => actor.isOperator;

/** Every record matching `filter`, longest-unchanged first. */
export async function allRecords<D = unknown>(
	context: Pick<ServerContext, "features" | "deps">,
	feature: FeatureId,
	filter: Pick<FeatureFilter, "state" | "keyPrefix"> = {},
): Promise<FeatureRecord<D>[]> {
	const found: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, filter, Number.POSITIVE_INFINITY)) found.push(record);
	return found;
}

/** Tries each action in turn until one moves the record; returns the record as it then stands. */
export async function step<D>(features: FeatureApi, feature: FeatureId, key: string, actions: readonly string[], input?: unknown): Promise<FeatureRecord<D> | null> {
	for (const action of actions) {
		const outcome = await features.act<D>(feature, key, action, input);
		if (outcome.ok) return outcome.record;
	}
	return null;
}

/** Hands what a guard computed (and possibly did) to the data step of the same move. */
export function carry<T>(): { put(record: FeatureRecord, value: T): void; get(record: FeatureRecord): T } {
	const values = new Map<string, T>();
	const id = (record: FeatureRecord): string => `${record.feature}:${record.key}:${record.version}`;
	return {
		put(record, value) {
			if (values.size >= 256) values.delete(values.keys().next().value ?? "");
			values.set(id(record), value);
		},
		get(record) {
			const value = values.get(id(record));
			if (value === undefined) throw new Error("the move's guard did not run");
			return value;
		},
	};
}
