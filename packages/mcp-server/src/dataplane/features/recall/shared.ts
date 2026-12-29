/** What the recall features share: the server capabilities they need, digests and emitting the events no move carries. */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { LedgerLink } from "../../../anda/ledger-decision.ts";
import type { NexusReason } from "../../../anda/port.ts";
import type { RecallIntent, RecallSourceName } from "../../../brief-recall-intent.ts";
import { visibleToCaller } from "../../../memory-policy.ts";
import { redact } from "../../../redact.ts";
import { authorizeRepo } from "../../../repo-scope.ts";
import { SURFACES, type MemoryEntry, type Surface } from "../../../types.ts";
import type { Actor, ServerContext } from "../../engine/types.ts";
import { recallHold } from "../collectors/index.ts";
import { recallFilter } from "../memory/early/filter.ts";

export const SURFACE_SCHEMA = z.enum(SURFACES);

/** The server's own actor, for moves a module makes through `engine.act`. */
export const SERVER_SURFACE: Surface = "substrate";

/** A verdict as the feedback table holds it, with the writer the recall was issued to. */
export interface StoredRecallVerdict {
	readonly writer: string;
	readonly source: string;
	readonly outcome: string;
	/** ISO instant the verdict was stored. */
	readonly at: string;
}

export interface RecallArm {
	readonly source: string;
	readonly alpha: number;
	readonly beta: number;
}

export type ProbePlane = "index" | "hindsight" | "anda";

export type EmbedOnPlane = { readonly ok: true; readonly vectors: readonly (ArrayLike<number> & Iterable<number>)[]; readonly model: string; readonly dim: number } | { readonly ok: false; readonly reason: string };

export type NexusProbeReply = { readonly ok: true } | { readonly ok: false; readonly reason: NexusReason };

/**
 * Server capabilities these features need that `Substrate` does not have yet (wired by the server, see the build report).
 * Each is optional: a feature whose capability is absent refuses the move and leaves its record as it was.
 */
export interface RecallPorts {
	/** The top ids one non-index plane returns for a query, best first. Rejects when the plane cannot be read. */
	goldenTopIds?(plane: string, query: string, k: number): Promise<readonly string[]>;
	/** Verdicts stored for an intent after `sinceIso`, oldest first. */
	recallVerdictsSince?(intent: RecallIntent, sinceIso: string): Promise<readonly StoredRecallVerdict[]>;
	/** When the newest verdict of an intent was stored; null when it has none. */
	recallVerdictHighWater?(intent: RecallIntent): Promise<string | null>;
	/** Runs the recall leg for a predicted query and caches its answer, recording no served recall and learning nothing. */
	warmRecall?(query: string, caller: Surface, repo: string | null): Promise<{ readonly degraded?: boolean | undefined }>;
	/** The live bandit arms of one intent; null when they cannot be read. */
	readRecallArms?(intent: RecallIntent): Promise<readonly RecallArm[] | null>;
	/** Replaces the live arms (and their snapshot rows) of one intent. False when not written. */
	writeRecallArms?(intent: RecallIntent, arms: readonly { source: RecallSourceName; alpha: number; beta: number }[]): Promise<boolean>;
	/** The memory cache epoch; null when the cache is down. */
	memoryEpoch?(): Promise<number | null>;
	/** Sentinels in a scope no caller's recall reads. `read` answers null when the plane cannot be asked. */
	recallProbe?: {
		write(plane: ProbePlane, sentinelId: string): Promise<boolean>;
		read(plane: ProbePlane, sentinelId: string): Promise<boolean | null>;
		forget(plane: ProbePlane, sentinelId: string): Promise<boolean>;
	};
	/** Embeds without the vector cache; `plane` null lets the router choose, otherwise only that plane answers. */
	embedOnPlane?(plane: string | null, texts: readonly string[]): Promise<EmbedOnPlane>;
	/** Admits or bars a peer embedding plane in the router. */
	setEmbedPeerAdmitted?(plane: string, admitted: boolean): Promise<boolean>;
	/** Switches the embedding cache key generation and clears the semantic cache. */
	switchEmbedGeneration?(model: string, generation: number): Promise<boolean>;
	stampReverifyAfter?(memoryId: string, iso: string): Promise<boolean>;
	ledgerDecisions?: {
		/** True only with a devnet submitter in `enforce`. */
		enforcing(): boolean;
		submit(memo: string): Promise<string>;
		/** The signature of the signer's transaction carrying `memo`, or null when there is none. Rejects when the RPC cannot be read. */
		findMemo(memo: string): Promise<string | null>;
		link(link: LedgerLink): Promise<void>;
	};
	nexusSpaces?(): Promise<readonly string[] | null>;
	/** A dry run of a settlement: whether the nexus answers settlement counts for `space`. */
	nexusMaintenanceProbe?(space: string): Promise<NexusProbeReply>;
}

export function ports(context: ServerContext): RecallPorts {
	return context.deps.substrate as RecallPorts;
}

export function digest(...parts: readonly string[]): string {
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

export function msSince(context: ServerContext, iso: string): number {
	return context.deps.now().getTime() - Date.parse(iso);
}

/**
 * The test every live recall applies to an entry, for the lines served from elsewhere: not held as sensitive, not
 * retracted, and in the reader's scope. Throws when that cannot be read.
 */
export async function recallVisibility(context: ServerContext, reader: { surface: Surface; repo: string | null }): Promise<(entry: MemoryEntry) => boolean> {
	const [held, filter] = await Promise.all([recallHold(context.features), recallFilter(context)]);
	const scope = context.deps.config.repoScope;
	const caller = { surface: reader.surface, repo: reader.repo, granted: scope.enforced ? (repo: string) => authorizeRepo(scope, reader.surface, repo).ok : undefined };
	return (entry) => !held(entry) && filter.keep("", { id: entry.id, text: "", tags: [], metadata: { entry_id: entry.id } }) && visibleToCaller(entry.scope, entry.repo, caller);
}

export const isOwnerOrOperator = (actor: Actor, surface: string): boolean => actor.isServer || actor.isOperator || actor.surface === surface;

/** A catalogue event that records no move of its own (a refusal, a golden run). */
export async function announce(context: ServerContext, action: string, summary: string, payload: Record<string, unknown>, idempotencyKey?: string): Promise<void> {
	await context.deps.substrate.emit(
		{ surface: SERVER_SURFACE, kind: "note", summary: redact(summary), action, payload: { ...payload, action }, ...(idempotencyKey === undefined ? {} : { idempotency_key: idempotencyKey }) },
		{ writer: "server" },
	);
}
