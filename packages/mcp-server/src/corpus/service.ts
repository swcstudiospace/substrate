/**
 * What `POST /corpus/plan`, `POST /corpus/ingest`, `POST /corpus/reconcile`, `GET /corpus/status`, `GET /corpus/root`, `GET /corpus/proof`, `GET /corpus/anchor` and
 * the `corpus_status` and `corpus_ingest` tools answer: the gates, the request parse, the planner, the ingest, the reconcile or the proof, and a status
 * code with a closed reason. The HTTP server and the MCP tools only carry the body in and the answer out, so both doors decide the same way.
 *
 * Every gate is checked before anything is read from the manifest or sent to a plane, so a server with `SUBSTRATE_CORPUS`
 * off, no index, or no configured docs backend does nothing.
 */
import type { IngestLagTracker } from "@substrate/observability";
import { randomUUID } from "node:crypto";
import {
	CORPUS_PROTOCOL,
	isSha256Hex,
	isValidPath,
	isValidRepo,
	type CorpusAnchorResponse,
	type CorpusIngestResponse,
	type CorpusPlanResponse,
	type CorpusProofResponse,
	type CorpusReconcileResponse,
	type CorpusRootResponse,
	type CorpusStatusResponse,
} from "@substrate/corpus";
import type { AnchorVerifyPorts } from "../anchor-verify-deps.ts";
import type { CorpusSettings } from "../config.ts";
import type { LightragBulkPlane } from "../planes/lightrag-bulk.ts";
import type { EventInput, Surface } from "../types.ts";
import { authorizeRepo, grantedRepos, isGranted, isGrantedAllRepos, REPO_REFUSAL_MESSAGES, REPO_SCOPE_OFF, scopeRepoId, type RepoRefusalReason, type RepoScope } from "../repo-scope.ts";
import { corpusAnchorStatus, type AnchorVerifier } from "./anchor.ts";
import { corpusGate, ingestCorpus, type GateReason } from "./ingest.ts";
import { planCorpus, planRepos } from "./plan.ts";
import { reconcileCorpus } from "./reconcile.ts";
import { grantRootOf, inclusionOf, repositoryTreeOf, type CorpusRootKeeper } from "./root.ts";
import { STATUS_MAX_REPOS, type CorpusStatusSummary, type CorpusStore } from "./store.ts";
import { parseIngestRequest, parsePlanRequest, parseReconcileRequest, type RequestRefusal } from "./validate.ts";

/** Every reason a corpus door refuses: the gates, the request refusals, an index or plane or embedding service that does not answer, and the proof lookups. Closed. */
export type CorpusRefusalReason =
	| GateReason
	| "operator-required"
	| RequestRefusal
	| "corpus.index-unavailable"
	| "corpus.plane-unreachable"
	| "corpus.embeddings-unavailable"
	| "corpus.too-large"
	| "not-in-corpus"
	| "bad-root"
	| RepoRefusalReason;

export interface CorpusRefusal {
	error: string;
	reason: CorpusRefusalReason;
	detail?: string | undefined;
}

export interface CorpusFailure {
	ok: false;
	status: 400 | 401 | 403 | 404 | 503;
	body: CorpusRefusal;
}

export type CorpusReply<T> = { ok: true; status: 200; body: T } | CorpusFailure;

export interface CorpusServiceDeps {
	settings: CorpusSettings;
	vmGuest: boolean;
	/** The manifest, or null when this server has no index. */
	store: CorpusStore | null;
	/** The bulk plane of the docs backend (LightRAG or the document index), or null when that backend is not configured. */
	plane: LightragBulkPlane | null;
	emit: (event: EventInput) => Promise<unknown>;
	signal?: AbortSignal | undefined;
	/** The clock, epoch ms; tests inject one. */
	now?: (() => number) | undefined;
	/** The root cache and the root event, owned by the service so they outlive one request. */
	roots: CorpusRootKeeper;
	/** The ledger and devnet reads the anchor check goes through. */
	anchor: { ports: () => AnchorVerifyPorts; verify?: AnchorVerifier | undefined };
	/** The repository scope the doors that name repositories consult. Absent means scoping is off, as before. */
	repoScope?: RepoScope | undefined;
	/** Phase 93: the service-owned ingest-lag tracker the ingest feeds; absent leaves the ingest unfed, as before. */
	ingestLag?: IngestLagTracker | null | undefined;
}

const MESSAGES: Readonly<Record<CorpusRefusalReason, string>> = {
	unauthenticated: "the corpus needs an authenticated surface; nothing was read or changed",
	"vm-guest": "the corpus is not served to a VM guest; nothing was read or changed",
	"operator-required": "the corpus ingest is an operator's write; nothing was sent or changed",
	"corpus.disabled": "the corpus is switched off (SUBSTRATE_CORPUS is not on); nothing was read or changed",
	"corpus.backend-unavailable": "the corpus ingest and reconcile need a configured docs backend (LightRAG, or the document index with SUBSTRATE_PG_URL), and there is none; nothing was sent",
	"corpus.index-unavailable": "the corpus manifest is not reachable (no index, or it did not answer); nothing was changed",
	"corpus.plane-unreachable": "the docs plane did not list its documents; nothing was changed",
	"corpus.embeddings-unavailable": "the embedding service could not answer (the closed reason is in detail); nothing was compared",
	"corpus.too-large": "the manifest has more active documents than one root covers; no root was made",
	"not-in-corpus": "no active document has this repository and path",
	"bad-root": "root is not 64 lowercase hex characters",
	"bad-request": "the request body is not a valid corpus request",
	"bad-protocol": "the request names a corpus protocol version this server does not speak",
	"too-many-entries": "the plan names more entries than one request may carry",
	"too-many-documents": "the ingest carries more documents than one request may",
	"too-many-tombstones": "the ingest carries more tombstones than one request may",
	"empty-request": "the ingest carries no document and no tombstone",
	"bad-scope": "the plan's scope is not valid",
	"bad-repo": "a repository name is not owner/name or local/<directory>",
	"bad-path": "a path is not a normal repository-relative path",
	"bad-kind": "a kind is not in the closed list",
	"bad-tier": "a tier is not 1, 2 or 3",
	"bad-sha256": "a sha256 is not 64 lowercase hex characters",
	"bad-bytes": "a size is not a whole number of bytes in range",
	"bad-source": "a source is not fs, github or greptile",
	"bad-commit": "a commit is not a short printable string",
	"bad-body": "a document body is not a string",
	"duplicate-entry": "one (repo, path) appears twice in the request",
	"too-many-items": "the near-duplicate request names more items than one request may carry",
	"bad-text": "an item text is not a string",
	"text-too-long": "an item text is longer than one request may carry",
	"bad-threshold": "the threshold is not a number from 0.5 to 1",
	"bad-max-pairs": "maxPairs is not a whole number from 1 to 1000",
	...REPO_REFUSAL_MESSAGES,
};

export function refusal(status: 400 | 401 | 403 | 404 | 503, reason: CorpusRefusalReason, detail?: string): CorpusFailure {
	return { ok: false, status, body: { error: MESSAGES[reason], reason, ...(detail === undefined ? {} : { detail }) } };
}

/**
 * The gate every corpus door shares. `needsPlane` is true for the ingest, the only door that writes to the docs plane.
 * `caller.operatorOnly` makes the door an operator's (the ingest): an authenticated surface that is not an operator is refused
 * after the shared gate. The reads and the digest door leave it unset.
 */
function gateOf(deps: CorpusServiceDeps, surface: Surface | null, needsPlane: boolean, caller: { operatorOnly?: boolean; isOperator?: boolean } = {}): CorpusFailure | null {
	const gate = corpusGate({
		enabled: deps.settings.enabled,
		surface,
		vmGuest: deps.vmGuest,
		backendReady: !needsPlane || deps.plane !== null,
	});
	if (gate !== null) return refusal(gate.status, gate.reason);
	if (caller.operatorOnly === true && caller.isOperator !== true) return refusal(403, "operator-required");
	if (deps.store === null) return refusal(503, "corpus.index-unavailable");
	return null;
}

async function emitRefusal(deps: CorpusServiceDeps, surface: Surface, reason: CorpusRefusalReason, sessionId: string): Promise<void> {
	await deps
		.emit({
			surface,
			kind: "warning",
			summary: `corpus request refused: ${reason}`,
			session_id: sessionId,
			payload: { action: "docs.corpus.refused", status: "refused", reason, count: 1 },
		})
		.then(
			() => undefined,
			() => undefined,
		);
}

/**
 * The repository gate the doors that name repositories share. A repository outside the caller's grant is refused before any
 * manifest or plane read. An authenticated refusal is audited with its reason alone: the requested repository and path are not
 * written to the ledger, and an anonymous refusal is recorded by the route audit that runs before every handler.
 */
async function repoRefusalOf(deps: CorpusServiceDeps, surface: Surface | null, repos: readonly string[]): Promise<CorpusFailure | null> {
	const scope = deps.repoScope ?? REPO_SCOPE_OFF;
	for (const repo of repos) {
		const gate = authorizeRepo(scope, surface, repo);
		if (gate.ok) continue;
		if (surface !== null) await emitRefusal(deps, surface, gate.reason, `corpus-scope:${randomUUID()}`);
		return refusal(403, gate.reason);
	}
	return null;
}

/**
 * Whether a scoped caller may see a status whose repository listing is `byRepo` (FR-22). The totals and the kind and tier groupings
 * count every row, so a status that counts one repository outside the caller's grant (one never registered included) is refused
 * whole rather than shown. A listing at its cap may have left repositories out, so it cannot show the grant covers them and is
 * refused too. Scoping off passes.
 */
function statusInGrant(byRepo: CorpusStatusSummary["byRepo"], scope: RepoScope, surface: Surface | null): boolean {
	if (!scope.enforced) return true;
	if (byRepo.length >= STATUS_MAX_REPOS) return false;
	return byRepo.every((entry) => isGranted(scope, surface, scopeRepoId(entry.repo)));
}

/** `POST /corpus/plan`: what an ingest would add, change, update, rename or tombstone. Reads the manifest; writes nothing. */
export async function corpusPlanReply(deps: CorpusServiceDeps, raw: unknown, surface: Surface | null): Promise<CorpusReply<CorpusPlanResponse>> {
	const gated = gateOf(deps, surface, false);
	if (gated !== null) return gated;
	const parsed = parsePlanRequest(raw);
	if (!parsed.ok) return refusal(400, parsed.reason, parsed.detail);
	const { entries, scope } = parsed.value;
	const scoped = await repoRefusalOf(deps, surface, planRepos(entries, scope));
	if (scoped !== null) return scoped;
	const store = deps.store;
	if (store === null) return refusal(503, "corpus.index-unavailable");
	try {
		// Rows are read for the repositories the entries name (to tell an add from a change or an update) and those the coverage
		// lists (the only ones a row may be tombstoned in); the planner still tombstones only covered (repo, source) pairs.
		const rows = await store.rowsForRepos(planRepos(entries, scope));
		const holds = deps.plane?.holdsDocument?.bind(deps.plane); // Bound: a plane may implement it as a method that reads `this`.
		const plan = planCorpus(entries, scope, rows, holds);
		return { ok: true, status: 200, body: { protocol: CORPUS_PROTOCOL, items: plan.items, counts: plan.counts, manifestVersion: await store.manifestVersion() } };
	} catch {
		return refusal(503, "corpus.index-unavailable");
	}
}

/**
 * The authorization `POST /corpus/ingest` answers first, for a caller that reads or writes on the request's behalf before
 * the ingest runs: the plane, operator and repository-grant refusals `corpusIngestReply` would give, or null. A request
 * that does not parse names no repository; the ingest itself refuses it.
 */
export async function corpusIngestRefusal(deps: CorpusServiceDeps, raw: unknown, surface: Surface | null, isOperator: boolean): Promise<CorpusFailure | null> {
	const gated = gateOf(deps, surface, true, { operatorOnly: true, isOperator });
	if (gated !== null) {
		if (surface !== null && gated.body.reason !== "corpus.disabled") await emitRefusal(deps, surface, gated.body.reason, `corpus-ingest:${randomUUID()}`);
		return gated;
	}
	const parsed = parseIngestRequest(raw);
	if (!parsed.ok) return null;
	return repoRefusalOf(deps, surface, [...parsed.value.documents, ...parsed.value.tombstones].map((item) => item.repo));
}

/** `POST /corpus/ingest`: the bulk ingest. The only door that sends anything to the docs plane. */
export async function corpusIngestReply(deps: CorpusServiceDeps, raw: unknown, surface: Surface | null, isOperator: boolean): Promise<CorpusReply<CorpusIngestResponse>> {
	const gated = gateOf(deps, surface, true, { operatorOnly: true, isOperator });
	if (gated !== null) {
		if (surface !== null && gated.body.reason !== "corpus.disabled") await emitRefusal(deps, surface, gated.body.reason, `corpus-ingest:${randomUUID()}`);
		return gated;
	}
	const { store, plane } = deps;
	if (surface === null || store === null || plane === null) return refusal(503, "corpus.index-unavailable");
	const sessionId = `corpus-ingest:${randomUUID()}`;
	const parsed = parseIngestRequest(raw);
	if (!parsed.ok) {
		await emitRefusal(deps, surface, parsed.reason, sessionId);
		return refusal(400, parsed.reason, parsed.detail);
	}
	const scoped = await repoRefusalOf(deps, surface, [...parsed.value.documents, ...parsed.value.tombstones].map((item) => item.repo));
	if (scoped !== null) return scoped;
	// The root cache is unavailable from the first write to the last: each batch saves its rows before the later ones and the cleanup.
	// A request that recorded, changed or removed anything (or failed part-way, or threw) moved the manifest: a root event is owed.
	// Each changing sync owes its own root event, written with no window; a request that changed nothing writes nothing.
	deps.roots.writeStarted();
	let changed = true;
	try {
		const response = await ingestCorpus(
			{ store, plane, settings: deps.settings, emit: deps.emit, surface, sessionId, signal: deps.signal, ingestLag: deps.ingestLag },
			parsed.value,
		);
		const { counts } = response;
		changed = counts.ingested + counts.updated + counts.tombstoned + counts.failed > 0;
		return { ok: true, status: 200, body: response };
	} finally {
		deps.roots.writeSettled(changed);
	}
}

/** Whole seconds between an ISO instant and `now` (epoch ms), never negative; null for no instant. */
function ageSeconds(at: string | null, now: number): number | null {
	if (at === null) return null;
	const ms = Date.parse(at);
	return Number.isFinite(ms) ? Math.max(0, Math.round((now - ms) / 1000)) : null;
}

/**
 * `GET /corpus/status`: the manifest's counts, and `lagSeconds`, the age of its newest write. While scoping is on, a caller granted
 * only some registered repositories is refused before the manifest is read, and a status that counts a repository outside the
 * caller's grant is refused after it: the counts cannot be split by repository, so they are shown only when every one is granted.
 */
export async function corpusStatusReply(deps: CorpusServiceDeps, surface: Surface | null): Promise<CorpusReply<CorpusStatusResponse>> {
	const gated = gateOf(deps, surface, false);
	if (gated !== null) return gated;
	const scope = deps.repoScope ?? REPO_SCOPE_OFF;
	if (scope.enforced && !isGrantedAllRepos(scope, surface)) return refusal(403, "all-repos-not-granted");
	const store = deps.store;
	if (store === null) return refusal(503, "corpus.index-unavailable");
	try {
		const { newestChangeAt, ...summary } = await store.status();
		if (!statusInGrant(summary.byRepo, scope, surface)) return refusal(403, "all-repos-not-granted");
		return { ok: true, status: 200, body: { protocol: CORPUS_PROTOCOL, ...summary, lagSeconds: ageSeconds(newestChangeAt, (deps.now ?? Date.now)()) } };
	} catch {
		return refusal(503, "corpus.index-unavailable");
	}
}

/**
 * `POST /corpus/reconcile`: compares the manifest's active rows with the docs plane and reports the drift. A dry run
 * (`execute` false or absent) reads the plane's document listing and the manifest and changes nothing; `execute` marks the
 * rows whose plane document is gone as removed (the next plan offers them as `add`) and deletes the `corpus:` documents no
 * row owns. Needs the plane like the ingest does, and shares its lock. It reads and writes every repository, plane documents no
 * row owns included, so it is refused while scoping is on: no grant can be shown to cover them.
 */
export async function corpusReconcileReply(deps: CorpusServiceDeps, raw: unknown, surface: Surface | null): Promise<CorpusReply<CorpusReconcileResponse>> {
	const gated = gateOf(deps, surface, true);
	if (gated !== null) return gated;
	if ((deps.repoScope ?? REPO_SCOPE_OFF).enforced) return refusal(403, "all-repos-not-granted");
	const parsed = parseReconcileRequest(raw);
	if (!parsed.ok) return refusal(400, parsed.reason, parsed.detail);
	const { store, plane } = deps;
	if (store === null || plane === null) return refusal(503, "corpus.index-unavailable");
	const { execute } = parsed.value;
	// An executed reconcile moves manifest rows like an ingest does, so it brackets its writes the same way: no root is cached or
	// recorded while it runs, and a request that requeued a row (or failed part-way, or threw) owes a root event. A dry run writes nothing.
	if (execute) deps.roots.writeStarted();
	let changed = true;
	try {
		const result = await reconcileCorpus({ store, plane, signal: deps.signal }, execute);
		if (!result.ok) return refusal(503, result.reason, result.detail);
		changed = result.body.repaired.requeued > 0;
		return { ok: true, status: 200, body: result.body };
	} finally {
		if (execute) deps.roots.writeSettled(changed);
	}
}

/**
 * `GET /corpus/root`: the Merkle root over the active manifest, from the cache while it matches the manifest's version.
 * While repository scoping is on, the root and count cover the caller's granted repositories only. A caller granted none
 * is refused before the tree is read, the same way as the other corpus reads that have no repository to place in a grant.
 */
export async function corpusRootReply(deps: CorpusServiceDeps, surface: Surface | null): Promise<CorpusReply<CorpusRootResponse>> {
	const gated = gateOf(deps, surface, false);
	if (gated !== null) return gated;
	const granted = grantedRepos(deps.repoScope ?? REPO_SCOPE_OFF, surface);
	if (granted !== null && granted.length === 0) return refusal(403, "all-repos-not-granted");
	try {
		if (granted === null) {
			const current = await deps.roots.current();
			if (!current.ok) return refusal(503, "corpus.too-large");
			const { root, count, manifestVersion, skipped } = current.snapshot;
			return { ok: true, status: 200, body: { protocol: CORPUS_PROTOCOL, root, count, manifestVersion, skipped } };
		}
		const read = await deps.roots.read();
		if (!read.ok) return refusal(503, "corpus.too-large");
		const { root, count, skipped } = grantRootOf(read.tree, new Set(granted));
		return { ok: true, status: 200, body: { protocol: CORPUS_PROTOCOL, root, count, manifestVersion: read.snapshot.manifestVersion, skipped } };
	} catch {
		return refusal(503, "corpus.index-unavailable");
	}
}

/**
 * `GET /corpus/proof`'s body. The root is the root of `repo`'s active documents alone (`repositoryTreeOf`), never the
 * anchored whole-corpus root the ledger's root events name. `rootScope` says so; a verifier must not check this root against
 * the anchored whole-corpus root, which it cannot match. A scoped `GET /corpus/root` is likewise only the caller's grant.
 */
export interface CorpusRepoProofResponse extends CorpusProofResponse {
	rootScope: "repository";
}

/**
 * `GET /corpus/proof`: the inclusion proof of one active document of `repo`, against the root of `repo`'s own tree. The tree holds
 * no other repository's leaf, so no sibling hash in the audit path derives from another repository's row. One read of the manifest
 * supplies the tree and the version, so the proof matches the version it names.
 */
export async function corpusProofReply(deps: CorpusServiceDeps, query: { repo: string | null; path: string | null }, surface: Surface | null): Promise<CorpusReply<CorpusRepoProofResponse>> {
	const gated = gateOf(deps, surface, false);
	if (gated !== null) return gated;
	const { repo, path } = query;
	if (repo === null || !isValidRepo(repo)) return refusal(400, "bad-repo");
	if (path === null || !isValidPath(path)) return refusal(400, "bad-path");
	const scoped = await repoRefusalOf(deps, surface, [repo]);
	if (scoped !== null) return scoped;
	try {
		const read = await deps.roots.read();
		if (!read.ok) return refusal(503, "corpus.too-large");
		const found = inclusionOf(repositoryTreeOf(read.tree, repo), repo, path);
		if (found === null) return refusal(404, "not-in-corpus");
		const { sha256, leaf, index, treeSize, path: auditPath, root } = found;
		return {
			ok: true,
			status: 200,
			body: { protocol: CORPUS_PROTOCOL, repo, documentPath: path, sha256, leaf, index, treeSize, path: auditPath, root, manifestVersion: read.snapshot.manifestVersion, rootScope: "repository" },
		};
	} catch {
		return refusal(503, "corpus.index-unavailable");
	}
}

/** `GET /corpus/anchor`: is this root inside an anchored hour? `unanchored` is a 200 answer, not an error. */
export async function corpusAnchorReply(deps: CorpusServiceDeps, root: string | null, surface: Surface | null): Promise<CorpusReply<CorpusAnchorResponse>> {
	const gated = gateOf(deps, surface, false);
	if (gated !== null) return gated;
	if (root === null || !isSha256Hex(root)) return refusal(400, "bad-root");
	return { ok: true, status: 200, body: await corpusAnchorStatus(deps.anchor.ports(), root, deps.anchor.verify) };
}
