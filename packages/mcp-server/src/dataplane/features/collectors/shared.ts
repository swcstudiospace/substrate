import { z } from "zod";
import type { EventInput, SubstrateEvent, Surface } from "../../../types.ts";
import { walkLedger, walkRecords, writerOf, type Actor, type FeatureRecord, type LedgerFilter, type ServerContext } from "../../engine/types.ts";

/** A name that is a part of a record key: no `|`. */
export const Name = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/);
export const Reason = z.string().min(1).max(1000);
export const Sha = z.string().regex(/^[0-9a-f]{64}$/);
export const RepoName = z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
export const Iso = z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)), "an ISO-8601 time");
export const Count = z.number().int().min(0).max(1_000_000_000_000);
export const Empty = z.strictObject({});

export const sha256 = (text: string | Uint8Array): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");
export const short = (text: string): string => sha256(text).slice(0, 24);
export const ageSeconds = (context: ServerContext, iso: string): number => (context.deps.now().getTime() - Date.parse(iso)) / 1000;
export const later = (context: ServerContext, seconds: number): string => new Date(context.deps.now().getTime() + seconds * 1000).toISOString();

/** The owner of the record, or an operator, or the server: for records whose engine owner is the server. */
export const surfaceOrOperator = (actor: Actor, surface: string): string | null =>
	actor.isServer || actor.isOperator || actor.surface === surface ? null : "only the owning surface or an operator may do this";

export const all = async <D>(context: ServerContext, feature: FeatureRecord["feature"], filter: Parameters<typeof walkRecords>[2] = {}): Promise<FeatureRecord<D>[]> => {
	const records: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, filter)) records.push(record);
	return records;
};

export const events = async (context: ServerContext, filter: Omit<LedgerFilter, "limit">, max?: number): Promise<SubstrateEvent[]> => {
	const found: SubstrateEvent[] = [];
	for await (const event of walkLedger(context.deps, filter, max)) found.push(event);
	return found;
};

/** The newest `max` collector reports of one kind that `surface` itself sent (ADR 0033: the server's writer stamp). */
export async function reportsOf(context: ServerContext, action: string, surface: Surface, since?: string, max = 200): Promise<SubstrateEvent[]> {
	const found = await events(context, { action, surface, ...(since === undefined ? {} : { since }) }, max);
	return found.filter((event) => writerOf(event) === surface);
}

export const text = (event: SubstrateEvent, name: string): string | null => {
	const value = event.payload[name];
	return typeof value === "string" && value !== "" ? value : null;
};

/**
 * Appends a server or surface event and fails unless the ledger stored it, so the move that needs it is not made.
 * `gate` applies the ingest gate, for a body a client composed.
 */
export async function append(context: ServerContext, event: EventInput, writer: Surface | "server", gate = false): Promise<string> {
	const result = await context.deps.substrate.emit(event, { writer, ...(gate ? { gate } : {}) });
	if (!result.stored) throw new Error(`the ledger did not store the event: ${result.error ?? "unknown"}`);
	return result.event.id;
}

export interface LeaseData {
	readonly host: string;
	readonly collector: string;
	readonly sourceRoot: string;
	readonly instanceId: string;
	readonly fence: number;
	readonly expiresAt: string;
	/** Who holds it now; the record's owner is only who first named the source. */
	readonly holderSurface: Surface | null;
}

/** The unexpired lease `surface` holds for a collector on a host (by `instanceId` when given), or null. */
export async function liveLease(context: ServerContext, host: string, collector: string, surface: Surface, instanceId?: string): Promise<FeatureRecord<LeaseData> | null> {
	const held = await all<LeaseData>(context, "CF-COLLECTORS-04", { keyPrefix: `${host}|${collector}|`, state: "held" });
	return held.find((lease) => lease.data.holderSurface === surface && ageSeconds(context, lease.data.expiresAt) < 0 && (instanceId === undefined || lease.data.instanceId === instanceId)) ?? null;
}
