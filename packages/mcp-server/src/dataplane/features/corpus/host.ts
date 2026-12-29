/**
 * What the corpus features need from the server's corpus stack, and the helpers they share. The server provides it as
 * `Substrate.corpusHost()`; null while the corpus is off or there is no index, and every feature then does nothing.
 */
import type { LightragBulkPlane } from "../../../planes/lightrag-bulk.ts";
import type { YieldVerdict } from "../../../corpus/extraction-audit.ts";
import type { GapRow } from "../../../corpus/reflect-store.ts";
import type { CorpusStore, ManifestRow } from "../../../corpus/store.ts";
import { authorizeRepo } from "../../../repo-scope.ts";
import type { Substrate } from "../../../service.ts";
import type { Surface } from "../../../types.ts";
import { z } from "zod";
import type { Actor, ServerContext } from "../../engine/types.ts";
import { sha256Sync } from "../core/shared.ts";

export interface CorpusHost {
	readonly store: CorpusStore;
	readonly plane: Pick<LightragBulkPlane, "lookupDocument" | "deleteDocuments">;
	/** Whether a current docs-ingest record (not the manifest) still holds this plane document. */
	docsHolds(documentId: string): Promise<boolean>;
	/** The text indexed for this row, read from the index or a registered checkout; null when neither holds it. */
	storedText(row: ManifestRow): Promise<string | null>;
	/** Writes the document to the plane again from the stored text, under its current name, taking the corpus lock. */
	resend(row: ManifestRow): Promise<"sent" | "no-text" | "unavailable">;
	/** Deletes the plane document only while no row or docs record holds it, checked and deleted under the corpus lock. */
	removeUnheld(documentId: string): Promise<{ readonly held: boolean; readonly failure: string | null }>;
	/** One extraction probe through the plane's query path. */
	probe(row: ManifestRow): Promise<YieldVerdict>;
	/** Up to `limit` active rows that hold a plane document: never audited first, then the longest unaudited. */
	auditSlice(limit: number): Promise<ManifestRow[]>;
	/**
	 * Tombstones the active row only while it still holds `sha256`, plane document first (kept when another active row
	 * shares it), under the corpus lock. `changed`: the row holds other content. `failed`: the plane delete was not confirmed.
	 */
	tombstone(repo: string, path: string, sha256: string): Promise<"removed" | "absent" | "changed" | "failed">;
	/** The server's own history of replaced versions. Both throw when it cannot be read or written. */
	readonly versions: {
		seen(repo: string, path: string, sha256: string): Promise<{ readonly commit: string | null; readonly replacedAt: string } | null>;
		record(version: { repo: string; path: string; contentSha256: string; commit: string | null; replacedAt: string }): Promise<void>;
	};
	/** Gap aggregates of the retrieval telemetry, and the newest retrieval of one query hash since a time. Null: telemetry is off. */
	readonly retrievals: {
		gaps(): Promise<GapRow[] | null>;
		latest(queryHash: string, since: string): Promise<{ best: number | null; at: string } | null>;
		gapScore(): number;
	};
	/** A server search for the query: the corpus document keys cited, with scores. Null when the docs plane does not answer. */
	search(query: string): Promise<ReadonlyArray<{ readonly key: string; readonly score: number | null }> | null>;
	/** Surfaces whose latest stored verdict for the document is `verdict`, given at or after `since`. */
	reporters(documentKey: string, verdict: "stale" | "wrong", since: string): Promise<Surface[]>;
	/** True while an ingest is writing the manifest. */
	writing(): boolean;
	/** Embedding side of the doc index. */
	readonly embeddings: {
		/** The model the embedding service serves now, or null when it does not answer. */
		servingModel(): Promise<string | null>;
		coverage(): Promise<ReadonlyArray<{ dataset: string; model: string; documents: number; chunks: number }>>;
		/** Up to `limit` documents of the dataset stored under a model other than `model`, with their chunk texts. */
		stale(dataset: string, model: string, limit: number): Promise<ReadonlyArray<{ documentId: string; contentSha256: string; chunks: readonly string[] }>>;
		embed(texts: readonly string[]): Promise<{ model: string; vectors: readonly (readonly number[])[] } | null>;
		/** Replaces the document's vectors only while it still holds `contentSha256`; false when it was replaced meanwhile. */
		save(documentId: string, contentSha256: string, model: string, vectors: readonly (readonly number[])[]): Promise<boolean>;
	};
	/** One docs refresh from the checkout at `commit`, guarded as the merge trigger is; records the version on success. */
	refresh(job: { dataset: string; commit: string; contentSha256: string }): Promise<{ ok: true } | { ok: false; reason: string; retryable: boolean }>;
}

export function hostOf(context: ServerContext): CorpusHost | null {
	return (context.deps.substrate as Substrate & { corpusHost?: () => CorpusHost | null }).corpusHost?.() ?? null;
}

export function groupByRepo<T extends { readonly repo: string }>(items: readonly T[]): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const group = groups.get(item.repo);
		if (group === undefined) groups.set(item.repo, [item]);
		else group.push(item);
	}
	return groups;
}

export const NO_CORPUS = "the corpus is not available";
export const Path = z.string().min(1).max(400);
export const Note = z.string().max(2000);
export const Rules = z.array(z.string().max(128)).max(64);

export const short = (...parts: readonly string[]): string => sha256Sync(parts.join("\n")).slice(0, 32);
export const docKey = (repo: string, path: string): string => `${repo}:${path}`;

/** The repository must be granted to a surface for it to speak about it. */
export const grantedTo = (context: ServerContext, surface: Surface, repo: string): boolean => authorizeRepo(context.deps.config.repoScope, surface, repo).ok;

export const operatorOnly = (actor: Actor): string | null => (actor.isServer || actor.isOperator ? null : "only an operator rules this");

/** The active manifest row, or null. */
export async function activeRow(host: CorpusHost, repo: string, path: string): Promise<ManifestRow | null> {
	const row = await host.store.rowFor(repo, path);
	return row?.state === "active" ? row : null;
}
