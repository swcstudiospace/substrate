/** Shared by the sessions surface (CF-SESSIONS-01..17): input schemas, event trust, the server ports the features need. */
import { z } from "zod";
import type { BlobStore } from "../../../blob-store.ts";
import { operatorSurfaces, type SubstrateConfig } from "../../../config.ts";
import type { ContextStore, Scope } from "../../../context-window/types.ts";
import type { Substrate } from "../../../service.ts";
import { SURFACES, type SubstrateEvent, type Surface } from "../../../types.ts";
import { walkLedger, writerOf, type Actor, type FeatureDeps, type FeatureId, type FeatureRecord, type LedgerFilter } from "../../engine/types.ts";

/** An identifier with no `|`, which separates the parts of a record key. */
export const Id = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:@/-]+$/);
export const SessionId = z.string().min(1).max(200).regex(/^[^|]+$/);
export const Short = z.string().min(1).max(400);
export const RepoName = z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
export const SurfaceName = z.enum(SURFACES);
export const IsoInput = z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)), "must be an ISO time");
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const Empty = z.strictObject({});

export const DAY_MS = 86_400_000;

export const isoAfter = (now: Date, ms: number): string => new Date(now.getTime() + ms).toISOString();

export const sha256 = (value: string | Uint8Array): string => new Bun.CryptoHasher("sha256").update(value).digest("hex");

/** A short stable key part for text that may be long or contain `|`. */
export const keyPart = (...parts: readonly string[]): string => sha256(parts.join("\u0000")).slice(0, 32);

/** The actor is the named surface, an operator, or the server. */
export const actsFor = (actor: Actor, surface: Surface): boolean => actor.isServer || actor.isOperator || actor.surface === surface;

/** The actor is the named surface itself (no operator stand-in) or the server. */
export const isSurfaceItself = (actor: Actor, surface: Surface): boolean => actor.isServer || actor.surface === surface;

/** A record whose `data.surface` names its session's surface is read by that surface and operators. */
export const readBySurface = (actor: Actor, record: FeatureRecord<{ readonly surface: Surface }>): boolean => actor.isOperator || actor.surface === record.data.surface;

/** Whether a stored event was appended by `surface` itself or by the server; an unstamped event proves nothing. */
export function writtenFor(event: SubstrateEvent, surface: Surface): boolean {
	const writer = writerOf(event);
	return writer === "server" || writer === surface;
}

/** Whether a stored event acting on `owner`'s session was appended by that surface, an operator or the server. */
export function writtenForOrByOperator(config: SubstrateConfig, event: SubstrateEvent, owner: Surface): boolean {
	const writer = writerOf(event);
	return writer === "server" || writer === owner || (writer !== null && operatorSurfaces(config).has(writer));
}

export const actionOf = (event: SubstrateEvent): string | null => {
	const action = event.action ?? event.payload["action"];
	return typeof action === "string" ? action : null;
};

export function text(event: SubstrateEvent, name: string): string | null {
	const value = event.payload[name];
	return typeof value === "string" && value !== "" ? value : null;
}

/** Ledger pages a session-wide read goes through before it gives up; a read that hits it is incomplete. */
export const SESSION_WALK_MAX = 100_000;

/** The first event, newest first, that `match` accepts; null when the whole filtered ledger holds none. Throws when the ledger is down. */
export async function findEvent(deps: Pick<FeatureDeps, "ledger">, filter: Omit<LedgerFilter, "limit">, match: (event: SubstrateEvent) => boolean): Promise<SubstrateEvent | null> {
	for await (const event of walkLedger(deps, filter, SESSION_WALK_MAX)) if (match(event)) return event;
	return null;
}

export interface EvictingContextStore extends ContextStore {
	/** Delete the named items of one window; the number removed. Throws when the store cannot answer. */
	remove(scope: Scope, ids: readonly string[]): Promise<number>;
}

/** Server capabilities the sessions features call; the wiring adds them to the service. Absent reads as not configured. */
export interface SessionPorts {
	contextWindowStore?(): EvictingContextStore | null;
	sessionBlobs?(): BlobStore | null;
}

export const portsOf = (deps: Pick<FeatureDeps, "substrate">): Substrate & SessionPorts => deps.substrate as Substrate & SessionPorts;

export interface FeatureRef<D> {
	readonly feature: FeatureId;
	readonly record: FeatureRecord<D>;
}
