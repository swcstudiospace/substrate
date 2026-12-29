/** Corpus surface of the Continuum data plane catalogue: corpus ingest, docs search and ingest, the manifest and its proofs. */
import type { SkipReason } from "@substrate/corpus";
import type { FeatureSpec } from "./spec.ts";

export interface CorpusDriftFinding {
	readonly repo: string;
	readonly path: string;
	readonly field: "checksum" | "transition-seq";
	readonly expectedPrefix: string;
	readonly actualPrefix: string;
	readonly contentSha256: string;
	readonly detectedAt: string;
}
export interface CorpusDriftDisposition {
	readonly repo: string;
	readonly path: string;
	readonly ruling: "accepted" | "source-fixed";
	readonly reason: string;
	readonly decidedBy: string;
}
export interface CorpusExtractionPass {
	readonly passId: string;
	readonly manifestCursor: number;
	readonly probed: number;
	readonly verified: number;
	readonly quarantined: number;
	readonly unknown: number;
}
export interface CorpusExtractionRepair {
	readonly repo: string;
	readonly path: string;
	readonly contentSha256: string;
	readonly reason: "empty-extraction" | "degraded-extraction";
	readonly attempts: number;
	readonly maxAttempts: number;
}
export interface CorpusDeleteDebt {
	readonly documentId: string;
	readonly origin: "superseded" | "renamed" | "tombstone" | "docs-prune";
	readonly dataset: string;
	readonly attempts: number;
	readonly lastReason: string;
}
export interface CorpusRefusedDocument {
	readonly repo: string;
	readonly path: string;
	readonly contentSha256: string;
	readonly reason: string;
	readonly rules: readonly string[];
	readonly servedSha256: string | null;
	readonly seen: number;
}
export interface CorpusRefusalRuling {
	readonly repo: string;
	readonly path: string;
	readonly ruling: "withdraw-served" | "keep-served";
	readonly decidedBy: string;
	readonly note: string;
}
export interface CorpusRescan {
	readonly rulesetDigest: string;
	readonly cursor: string;
	readonly scanned: number;
	readonly matched: number;
	readonly unreadable: number;
}
export interface CorpusRescanMatch {
	readonly documentId: string;
	readonly repo: string;
	readonly path: string;
	readonly rules: readonly string[];
}
export interface CorpusDigestDue {
	readonly repo: string;
	readonly sourceSha256: readonly string[];
	readonly manifestSeq: number;
	readonly digestSeq: number | null;
	readonly owedSince: string;
}
export interface CorpusDocGap {
	readonly queryHash: string;
	readonly queryText: string | null;
	readonly searches: number;
	readonly best: number | null;
	readonly lastSeenAt: string;
}
export interface CorpusGapResolution {
	readonly queryHash: string;
	readonly repo: string;
	readonly path: string;
	readonly verifiedScore: number;
	readonly verifiedAt: string;
}
export interface CorpusDocDispute {
	readonly repo: string;
	readonly path: string;
	readonly contentSha256: string;
	readonly verdict: "stale" | "wrong";
	readonly reporters: readonly string[];
}
export interface CorpusDisputeRuling {
	readonly repo: string;
	readonly path: string;
	readonly ruling: "upheld" | "rejected";
	readonly decidedBy: string;
	readonly note: string;
}
export interface CorpusNearDuplicate {
	readonly a: string;
	readonly aSha256: string;
	readonly b: string;
	readonly bSha256: string;
	readonly similarity: number;
	readonly model: string;
}
export interface CorpusDuplicateRuling {
	readonly a: string;
	readonly b: string;
	readonly ruling: "canonical-a" | "canonical-b" | "distinct";
	readonly decidedBy: string;
}
export interface CorpusRepoSync {
	readonly repo: string;
	readonly host: string;
	readonly lastSyncAt: string;
	readonly outcome: string;
	readonly mirror: "fetched" | "stale" | "absent" | "unfetched";
	readonly refused: number;
	readonly failed: number;
}
export interface CorpusRepoFreshnessTarget {
	readonly repo: string;
	readonly maxSilentSeconds: number;
	readonly maxStaleMirrorSeconds: number;
}
export interface CorpusRemovalHold {
	readonly repo: string;
	readonly manifestVersion: number;
	readonly paths: readonly string[];
	readonly activeBefore: number;
	readonly requestedBy: string;
}
export interface CorpusRemovalRuling {
	readonly holdId: string;
	readonly ruling: "apply" | "discard";
	readonly decidedBy: string;
	readonly note: string;
}
export interface CorpusVersionRegression {
	readonly repo: string;
	readonly path: string;
	readonly heldSha256: string;
	readonly offeredSha256: string;
	readonly offeredCommit: string | null;
	readonly offeredBy: string;
}
export interface CorpusSeenVersion {
	readonly repo: string;
	readonly path: string;
	readonly contentSha256: string;
	readonly commit: string | null;
	readonly replacedAt: string;
}
export interface CorpusRootRecord {
	readonly manifestVersion: number;
	readonly root: string;
	readonly count: number;
	readonly repoRoots: readonly { repo: string; root: string; count: number }[];
}
export interface CorpusRootAttempt {
	readonly manifestVersion: number;
	readonly eventId: string | null;
	readonly attempts: number;
	readonly lastError: string | null;
}
export interface CorpusRefreshJob {
	readonly jobId: string;
	readonly dataset: string;
	readonly commit: string;
	readonly contentSha256: string;
	readonly attempts: number;
	readonly leaseHolder: string | null;
	readonly leaseExpiresAt: string | null;
}
export interface CorpusRefreshOutcomeRecord {
	readonly jobId: string;
	readonly version: string | null;
	readonly reason: string | null;
	readonly partial: boolean;
}
export interface CorpusModelMigration {
	readonly dataset: string;
	readonly fromModel: string;
	readonly toModel: string;
	readonly total: number;
	readonly migrated: number;
	readonly cursor: string;
}
export interface CorpusModelCoverage {
	readonly dataset: string;
	readonly model: string;
	readonly documents: number;
	readonly chunks: number;
}
export interface CorpusSkippedRemoval {
	readonly repo: string;
	readonly path: string;
	readonly contentSha256: string;
	readonly reason: SkipReason;
	readonly reportedBy: string;
}
export interface CorpusSkipRuling {
	readonly repo: string;
	readonly path: string;
	readonly ruling: "keep" | "remove";
	readonly decidedBy: string;
	readonly note: string;
}

export interface CorpusTypes {
	CorpusDriftFinding: CorpusDriftFinding;
	CorpusDriftDisposition: CorpusDriftDisposition;
	CorpusExtractionPass: CorpusExtractionPass;
	CorpusExtractionRepair: CorpusExtractionRepair;
	CorpusDeleteDebt: CorpusDeleteDebt;
	CorpusRefusedDocument: CorpusRefusedDocument;
	CorpusRefusalRuling: CorpusRefusalRuling;
	CorpusRescan: CorpusRescan;
	CorpusRescanMatch: CorpusRescanMatch;
	CorpusDigestDue: CorpusDigestDue;
	CorpusDocGap: CorpusDocGap;
	CorpusGapResolution: CorpusGapResolution;
	CorpusDocDispute: CorpusDocDispute;
	CorpusDisputeRuling: CorpusDisputeRuling;
	CorpusNearDuplicate: CorpusNearDuplicate;
	CorpusDuplicateRuling: CorpusDuplicateRuling;
	CorpusRepoSync: CorpusRepoSync;
	CorpusRepoFreshnessTarget: CorpusRepoFreshnessTarget;
	CorpusRemovalHold: CorpusRemovalHold;
	CorpusRemovalRuling: CorpusRemovalRuling;
	CorpusVersionRegression: CorpusVersionRegression;
	CorpusSeenVersion: CorpusSeenVersion;
	CorpusRootRecord: CorpusRootRecord;
	CorpusRootAttempt: CorpusRootAttempt;
	CorpusRefreshJob: CorpusRefreshJob;
	CorpusRefreshOutcomeRecord: CorpusRefreshOutcomeRecord;
	CorpusModelMigration: CorpusModelMigration;
	CorpusModelCoverage: CorpusModelCoverage;
	CorpusSkippedRemoval: CorpusSkippedRemoval;
	CorpusSkipRuling: CorpusSkipRuling;
}

export const CORPUS_FEATURES = [
	{
		id: "CF-CORPUS-01",
		surface: "corpus",
		name: "Durable corpus drift findings",
		problem: "Drifted files and header sequence baselines live in two process-memory maps, so a restart forgets open drift and accepts an older revision as first sight.",
		types: ["CorpusDriftFinding", "CorpusDriftDisposition"],
		states: ["open", "accepted", "cleared"],
		transitions: [
			"open->cleared when a later ingest of the path records content with no checksum mismatch or sequence regression",
			"open->accepted when an operator rules the drifted content intended",
			"accepted->open when a different content hash of the path drifts again",
			"cleared->open when the path drifts again",
		],
		store: "postgres:corpus_drift_findings",
		derived: [],
		idempotencyKey: "repo + path + content sha256",
		events: ["corpus.drift.opened", "corpus.drift.accepted", "corpus.drift.cleared"],
		authz: "server opens and clears from ingest results; operator accepts; any surface reads findings.",
		degradation: "If the findings cannot be written the ingest keeps its current fail-open behaviour and the next ingest of the path opens the finding.",
		acceptance: [
			"Given a drifted file is open, when the server restarts, then the finding and its sequence baseline are still read and the drift count is unchanged.",
			"Given a finding was accepted, when an older header sequence with other content arrives, then it reopens rather than counting as first sight.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-02",
		surface: "corpus",
		name: "Scheduled extraction audit and re-extraction",
		problem: "The extraction audit is a hand-run script that refuses a manifest above its limit, and a quarantined document with unchanged bytes is never sent to the plane again.",
		types: ["CorpusExtractionPass", "CorpusExtractionRepair"],
		states: ["quarantined", "reextracting", "verified", "exhausted"],
		transitions: [
			"quarantined->reextracting when the manifest row is still quarantined at the recorded hash and attempts remain",
			"reextracting->verified when a probe after the re-send sets the row yield state to verified",
			"reextracting->quarantined when the probe still reads an empty or degraded extraction",
			"quarantined->exhausted when attempts reach the maximum",
			"exhausted->quarantined when an operator grants further attempts",
			"verified->quarantined when a later audit pass quarantines the same hash",
		],
		store: "postgres:corpus_extraction_repairs",
		derived: [],
		idempotencyKey: "repo + path + content sha256",
		events: ["corpus.extraction.quarantined", "corpus.extraction.verified", "corpus.extraction.exhausted"],
		authz: "server audits in bounded cursor slices and re-sends; operator grants attempts; any surface reads.",
		degradation: "When the plane does not answer a probe no verdict or attempt is recorded and the cursor stays on that row.",
		acceptance: [
			"Given a manifest larger than one slice, when sweeps run, then every active row is eventually probed and newly ingested rows are probed without an operator command.",
			"Given a quarantined document changes while being re-extracted, when the probe returns, then the old repair record does not mark the new content verified.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-03",
		surface: "corpus",
		name: "Plane delete debt ledger",
		problem: "A superseded corpus document whose plane delete fails is only counted, and a failed docs prune only logged, so it stays searchable until someone happens to run a reconcile or re-ingest by hand.",
		types: ["CorpusDeleteDebt"],
		states: ["owed", "deleting", "cleared", "stuck"],
		transitions: [
			"owed->deleting when no active manifest row or current docs record holds the document id",
			"owed->cleared when an active row holds the id again",
			"deleting->cleared when the plane lookup answers absent",
			"deleting->owed when the delete fails or the lookup is not absent",
			"owed->stuck when attempts reach the limit",
			"stuck->owed when an operator requests another attempt",
			"cleared->owed when a delete of the id is owed again",
		],
		store: "postgres:corpus_delete_debts",
		derived: [],
		idempotencyKey: "document id",
		events: ["corpus.delete.owed", "corpus.delete.cleared", "corpus.delete.stuck"],
		authz: "server records and retries under the corpus lock; operator re-arms stuck debts and reads them.",
		degradation: "A plane outage leaves debts owed with their attempt count unchanged and retried by the next sweep.",
		acceptance: [
			"Given a changed document whose old plane copy cannot be deleted, when the plane recovers, then a sweep deletes it and the lookup confirms absence.",
			"Given an ingest re-adds identical text before the retry, when the sweep runs, then the shared document id is kept and the debt is cleared.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-04",
		surface: "corpus",
		name: "Refused document register",
		problem: "A refused corpus document is never recorded and its refusal event carries no path, so it is re-planned forever while any older version keeps being served.",
		types: ["CorpusRefusedDocument", "CorpusRefusalRuling"],
		states: ["refused", "withdrawn", "kept", "resolved"],
		transitions: [
			"refused->withdrawn when an operator rules withdrawal and the served row is tombstoned",
			"refused->kept when an operator rules that the older served version stays",
			"refused->resolved when the manifest records the path at a new hash or removes it",
			"withdrawn->resolved when the manifest records the path again",
			"kept->refused when a different content hash of the path is refused",
			"kept->resolved when the manifest records the path at a new hash or removes it",
			"resolved->refused when the path is refused again",
		],
		store: "postgres:corpus_refusals",
		derived: [],
		idempotencyKey: "repo + path + refused content sha256",
		events: ["corpus.refusal.opened", "corpus.refusal.withdrawn", "corpus.refusal.resolved"],
		authz: "server opens from ingest results; operator rules; surfaces with a grant for the repository read, rule names only and never matched text.",
		degradation: "If the register cannot be written the refusal still stands and the next sync records it.",
		acceptance: [
			"Given a changed document is refused for secret findings, when listed, then the path, rule names and the hash still being served are shown.",
			"Given an operator withdraws the served version while a fixed one is ingested, when both finish, then the fixed version stays active.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-05",
		surface: "corpus",
		name: "Retroactive secret rescan of indexed documents",
		problem: "Secret rules run only when a document is sent, and an unchanged document returns before the scan, so a rule added later is never applied to text already indexed.",
		types: ["CorpusRescan", "CorpusRescanMatch"],
		states: ["pending", "scanning", "clean", "findings", "remediated"],
		transitions: [
			"pending->scanning when the redactor ruleset digest differs from the last completed rescan",
			"scanning->clean when every document index chunk was scanned with no match and none was unreadable",
			"scanning->findings when at least one document matches",
			"findings->remediated when every matched document is absent from the index and its manifest row is not active at that hash",
			"scanning->pending when the ruleset digest changes mid scan",
		],
		store: "postgres:corpus_rescans",
		derived: [],
		idempotencyKey: "ruleset digest",
		events: ["corpus.rescan.started", "corpus.rescan.matched", "corpus.rescan.remediated"],
		authz: "server scans; operator starts an extra pass, removes matched documents and alone reads the matches, which name rules and paths only.",
		degradation: "On a docs backend whose stored text cannot be read the rescan reports those documents unreadable and never reports clean.",
		acceptance: [
			"Given an indexed document matches a newly added rule, when the rescan reaches it, then it is listed with the rule name and no matched text.",
			"Given a matched document is withdrawn but a sync re-sends the same bytes, when gated, then it is refused and the rescan does not mark it remediated early.",
		],
		dependsOn: ["CF-CORPUS-04"],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-06",
		surface: "corpus",
		name: "Planning digest staleness obligations",
		problem: "Repository digests are rebuilt only when someone runs corpus reflect, so sync updates STATE and ROADMAP while search keeps serving the old digest as tier 1.",
		types: ["CorpusDigestDue"],
		states: ["current", "owed", "building", "overdue"],
		transitions: [
			"current->owed when a planning state or roadmap row has a newer manifest sequence than the repository digest row",
			"owed->building when a surface granted the repository claims it and no claim lease is live",
			"building->current when the digest row is newer than the planning rows",
			"building->owed when the claim lease lapses",
			"owed->overdue when no digest lands within the deadline",
			"owed->current when a digest newer than the planning rows lands unclaimed",
			"overdue->current when a digest newer than the planning rows lands unclaimed",
			"overdue->building when a surface granted the repository claims it and no claim lease is live",
		],
		store: "postgres:corpus_digest_dues",
		derived: [],
		idempotencyKey: "repo + planning manifest sequence",
		events: ["corpus.digest.owed", "corpus.digest.refreshed", "corpus.digest.overdue"],
		authz: "server opens and closes from manifest rows; any surface with a grant for the repository claims; the digest write keeps its current door.",
		degradation: "With no watcher running the obligation stays owed and then overdue while the old digest remains searchable and labelled by this record.",
		acceptance: [
			"Given a sync records a changed STATE file, when the watcher polls, then it builds and posts that repository digest once.",
			"Given two hosts claim one obligation, when both try, then only one claim moves and an older checkout cannot close a newer obligation.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-07",
		surface: "corpus",
		name: "Documentation gap tracking with verified closure",
		problem: "The gap report is a read over retrieval rows that expire after the retention window, so a missing document has no owner and vanishes from the list without being written.",
		types: ["CorpusDocGap", "CorpusGapResolution"],
		states: ["open", "claimed", "verifying", "closed", "dismissed"],
		transitions: [
			"open->claimed when a surface claims the gap",
			"claimed->open when the claim lease lapses",
			"claimed->verifying when the named document is an active manifest row",
			"verifying->closed when a server search for the query returns that document at or above the gap score",
			"verifying->claimed when the search still misses",
			"open->dismissed when an operator rules the question out of scope",
			"closed->open when a later retrieval row for the query hash scores below the gap score",
		],
		store: "postgres:corpus_doc_gaps",
		derived: [],
		idempotencyKey: "query hash",
		events: ["corpus.gap.opened", "corpus.gap.closed", "corpus.gap.dismissed"],
		authz: "server opens from retrieval aggregates; any surface claims; owner submits the document; operator dismisses; redacted query text only.",
		degradation: "With telemetry off or the docs plane down no gap is opened or closed and existing records are unchanged.",
		acceptance: [
			"Given a claimed gap, when the named document is ingested and the query now cites it above the gap score, then the gap closes with that score.",
			"Given retrieval rows have been swept, when the gap is read, then it is still open with its last counts.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-08",
		surface: "corpus",
		name: "Version-bound stale and wrong report disputes",
		problem: "Feedback is keyed by repository and path with no content hash and is never swept, so a document fixed after being reported wrong stays demoted indefinitely.",
		types: ["CorpusDocDispute", "CorpusDisputeRuling"],
		states: ["open", "upheld", "rejected", "superseded"],
		transitions: [
			"open->upheld when an operator or a peer that did not report it confirms the report",
			"open->rejected when an operator or a peer that did not report it refutes the report",
			"open->superseded when the manifest row moves to a different content hash or is removed",
			"upheld->superseded when the manifest row moves to a different content hash or is removed",
			"rejected->open when a surface not among the reporters reports the same hash",
		],
		store: "postgres:corpus_doc_disputes",
		derived: [],
		idempotencyKey: "repo + path + content sha256 + verdict",
		events: ["corpus.dispute.opened", "corpus.dispute.ruled", "corpus.dispute.superseded"],
		authz: "server opens from stale or wrong verdicts; peer or operator rules; ranking ignores verdicts of rejected and superseded disputes.",
		degradation: "If dispute state cannot be read ranking falls back to the current unversioned feedback counts.",
		acceptance: [
			"Given a document reported wrong, when a new version is ingested, then the old verdicts no longer lower its authority.",
			"Given the only reporter rules on its own report, when submitted, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-09",
		surface: "corpus",
		name: "Skipped file removal disposition",
		problem: "A tracked document that grows past the size cap or turns empty, binary, non-UTF-8 or into a symlink is skipped by the scan without leaving the plan's coverage, so the next sync tombstones it and deletes its indexed text.",
		types: ["CorpusSkippedRemoval", "CorpusSkipRuling"],
		states: ["held", "kept", "removed", "resolved"],
		transitions: [
			"held->kept when an operator rules that the indexed version stays",
			"held->removed when an operator rules removal, or an ingest carrying the scan's skip list tombstones a path it does not name, and the row at the recorded hash is tombstoned",
			"kept->removed when an operator rules removal of a kept path",
			"held->resolved when the manifest records the path at a new content hash",
			"kept->resolved when the manifest records the path at a new content hash",
			"kept->held when a later plan skips the path for a different reason",
			"resolved->held when the path is skipped again while its row is active",
			"removed->resolved when the manifest records the path as active again",
		],
		store: "postgres:corpus_skipped_removals",
		derived: [],
		idempotencyKey: "repo + path + indexed content sha256",
		events: ["corpus.skip.held", "corpus.skip.removed", "corpus.skip.resolved"],
		authz: "server opens when a plan from a surface granted the repository names a skipped path that holds an active row, and refuses a tombstone for a held or kept path; operator rules.",
		degradation: "If the hold cannot be recorded, a tombstone for a path the plan reports as skipped is refused and every other change still ingests.",
		acceptance: [
			"Given an indexed file grows past the size cap, when the watcher syncs, then its row stays active and searchable and one held record names the reason.",
			"Given the file is fixed while an operator rules removal, when both apply, then the new version stays active and the record is resolved.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-10",
		surface: "corpus",
		name: "Near-duplicate adjudication",
		problem: "Near-duplicate pairs are advisory replies that are not stored, so a reviewed pair reappears on every run and a confirmed copy keeps competing in search.",
		types: ["CorpusNearDuplicate", "CorpusDuplicateRuling"],
		states: ["proposed", "duplicate", "distinct", "lapsed"],
		transitions: [
			"proposed->duplicate when an operator names the canonical member and both rows are active at the recorded hashes",
			"proposed->distinct when an operator rules the pair different",
			"proposed->lapsed when either row changes hash or is removed",
			"duplicate->lapsed when either row changes hash or is removed",
			"distinct->lapsed when either row changes hash or is removed",
			"lapsed->proposed when a later comparison pairs the new hashes",
		],
		store: "postgres:corpus_near_duplicates",
		derived: [],
		idempotencyKey: "sorted (document key + sha256) pair",
		events: ["corpus.neardup.proposed", "corpus.neardup.ruled", "corpus.neardup.lapsed"],
		authz: "any surface with a grant for both repositories proposes; operator rules; nothing is deleted, the non-canonical copy is only ranked as superseded.",
		degradation: "Without the embedding service no new pair is proposed and existing rulings keep applying.",
		acceptance: [
			"Given a pair ruled distinct, when compared again at the same hashes, then it is not proposed again.",
			"Given the canonical copy is removed, when ranking next reads, then the other copy is no longer demoted.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-11",
		surface: "corpus",
		name: "Per-repository sync and freshness watch",
		problem: "Corpus freshness is one newest-ingest time over the whole manifest and a stale mirror only prints to stderr, so one active repository hides another that stopped syncing.",
		types: ["CorpusRepoSync", "CorpusRepoFreshnessTarget"],
		states: ["fresh", "silent", "mirror_stale", "retired"],
		transitions: [
			"fresh->silent when no docs.sync event for the repository from a surface granted it is on the ledger within its target",
			"fresh->mirror_stale when sync events report a stale or absent mirror past the target",
			"silent->fresh when a successful sync event from a surface granted the repository is stored",
			"mirror_stale->fresh when a sync event reports a fetched mirror",
			"mirror_stale->silent when sync events stop",
			"silent->retired when an operator retires the repository",
			"retired->fresh when a successful sync event arrives",
			"fresh->fresh when a newer sync report is stored",
		],
		store: "postgres:corpus_repo_syncs",
		derived: [],
		idempotencyKey: "repo + host",
		events: ["corpus.sync.silent", "corpus.sync.mirror_stale", "corpus.sync.recovered"],
		authz: "server observes docs.sync events, which the CLI extends with mirror state per repository, and ignores an event from a surface without a grant for the repository; mirror state is shown as that host's report; operator sets targets and retires.",
		degradation: "If the ledger cannot be read no repository is newly declared silent.",
		acceptance: [
			"Given one repository stops syncing while others stay active, when its target passes, then only it is reported silent.",
			"Given an all-repositories sweep skips one repository as oversized, when observed, then that repository is not refreshed by the sweep.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-12",
		surface: "corpus",
		name: "Bulk removal hold",
		problem: "A covered scan that reports a repository empty or much smaller tombstones and deletes its documents automatically from the watch loop, with no threshold or confirmation.",
		types: ["CorpusRemovalHold", "CorpusRemovalRuling"],
		states: ["held", "approved", "applied", "discarded", "lapsed"],
		transitions: [
			"held->approved when an operator approves and the held rows are unchanged",
			"approved->applied when every held row is tombstoned",
			"held->discarded when an operator discards the removal",
			"held->lapsed when a later plan reports the held paths present again",
			"approved->lapsed when a held row changes hash before it is removed",
			"lapsed->held when the same removal is requested again",
			"applied->held when the removed rows return and their removal is requested again",
		],
		store: "postgres:corpus_removal_holds",
		derived: [],
		idempotencyKey: "repo + digest of the removed paths and hashes",
		events: ["corpus.removal.held", "corpus.removal.applied", "corpus.removal.discarded"],
		authz: "server holds any request whose tombstones exceed the set share or count of a repository's active rows; operator rules.",
		degradation: "When holds cannot be recorded, tombstones over the threshold are refused and additions and changes still ingest.",
		acceptance: [
			"Given a checkout on a branch with no docs, when the watcher syncs, then its rows stay active and searchable and one hold is opened.",
			"Given the files return before approval, when an operator then approves, then nothing is removed.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-13",
		surface: "corpus",
		name: "Version regression hold across hosts",
		problem: "The plan treats any differing hash as a change with no record of earlier versions, so a stale checkout on a second host silently replaces newer indexed text.",
		types: ["CorpusSeenVersion", "CorpusVersionRegression"],
		states: ["held", "accepted", "rejected", "lapsed"],
		transitions: [
			"held->accepted when an operator confirms the revert and the manifest still holds the recorded hash",
			"held->rejected when an operator refuses the older content",
			"held->lapsed when the manifest row moves to a third hash",
			"accepted->lapsed when the older content is written or the manifest row changes before it is",
			"rejected->held when the same content is offered with a different commit",
			"lapsed->held when the replaced content is offered again",
		],
		store: "postgres:corpus_version_regressions",
		derived: [],
		idempotencyKey: "repo + path + held sha256 + offered sha256",
		events: ["corpus.regression.held", "corpus.regression.accepted", "corpus.regression.rejected"],
		authz: "server detects from its own version history at ingest; operator rules; the offering surface sees a closed refusal reason.",
		degradation: "If version history cannot be read the ingest proceeds as today and the reply says regression checking was skipped.",
		acceptance: [
			"Given a path moved from A to B, when a second host offers A, then B stays served and a hold is opened.",
			"Given an accepted revert, when the next sync sends it, then it is written once and not held again.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-14",
		surface: "corpus",
		name: "Corpus root event reconciliation",
		problem: "A root event pending at shutdown or refused by the ledger is dropped and never retried, so a manifest state can stay unanchored until something else changes.",
		types: ["CorpusRootRecord", "CorpusRootAttempt"],
		states: ["missing", "writing", "recorded", "outdated"],
		transitions: [
			"missing->writing when the current root has no matching root event and no ingest is writing",
			"writing->recorded when a stored root event with that root is read back from the ledger",
			"writing->missing when the ledger does not accept the event",
			"missing->outdated when the manifest moves before the event is stored",
			"recorded->missing when a later read finds no event for the root",
		],
		store: "postgres:corpus_root_records",
		derived: [],
		idempotencyKey: "manifest version + root",
		events: ["corpus.root.missing", "corpus.root.recorded"],
		authz: "server only; operator reads attempts; the root event stays a reserved action.",
		degradation: "With the ledger down the record stays missing and is retried with backoff.",
		acceptance: [
			"Given the server stops before the root timer fires, when it restarts and sweeps, then the current root is recorded once.",
			"Given an ingest starts during a repair, when the repair reads the manifest, then no root of a half-written state is recorded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-15",
		surface: "corpus",
		name: "Anchorable repository proofs",
		problem: "A served proof is rooted in one repository's tree while ledger events carry only the whole-corpus root, so it always reads unanchored unless that repository is the entire manifest.",
		types: ["CorpusRootRecord"],
		states: ["computed", "committed", "anchored", "unanchored", "superseded"],
		transitions: [
			"computed->superseded when a newer proof of the repository exists",
			"committed->superseded when a newer proof of the repository exists",
			"anchored->superseded when a newer proof of the repository exists",
			"unanchored->superseded when a newer proof of the repository exists",
			"computed->committed when a ledger root event carries the repository roots digest",
			"committed->anchored when the anchor verifier reports the event's hour anchored",
			"committed->unanchored when the hour closed past the anchor lag with no anchor",
			"unanchored->anchored when a backfilled anchor verifies",
		],
		store: "postgres:corpus_repo_roots",
		derived: [],
		idempotencyKey: "manifest version + repo",
		events: ["corpus.proof.committed", "corpus.proof.anchored"],
		authz: "server commits; a surface with a grant for the repository reads its root, the inclusion path to the committed digest and nothing about other repositories.",
		degradation: "Without the chain the proof is still served and its anchor status reads unverified.",
		acceptance: [
			"Given a multi-repository manifest, when a proof is verified online after anchoring, then its repository root resolves to an anchored event.",
			"Given a caller without a grant for another repository, when it receives the path, then no other repository name or document hash is disclosed.",
		],
		dependsOn: ["CF-CORPUS-14"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-16",
		surface: "corpus",
		name: "Durable docs refresh jobs",
		problem: "A merge-trigger is answered 202 and run from in-process maps, so a restart loses the job and its failure reason reaches only stderr with no retry.",
		types: ["CorpusRefreshJob", "CorpusRefreshOutcomeRecord"],
		states: ["queued", "running", "recorded", "failed", "superseded"],
		transitions: [
			"queued->running when an instance claims the dataset lease and no other job of the dataset is running",
			"running->recorded when the dataset version store holds that commit and content hash",
			"running->queued when the lease expires or a retryable failure has attempts left",
			"running->failed when the refusal is not retryable or attempts are spent",
			"failed->queued when an operator retries or the same trigger arrives again",
			"superseded->queued when the same trigger arrives again and the version store holds another version",
			"recorded->queued when the same trigger arrives again and the version store holds another version",
			"queued->superseded when a newer trigger for the dataset is queued",
		],
		store: "postgres:corpus_refresh_jobs",
		derived: [],
		idempotencyKey: "dataset + commit + content sha256",
		events: ["corpus.refresh.queued", "corpus.refresh.recorded", "corpus.refresh.failed"],
		authz: "server creates from the authenticated loopback trigger and runs; operator retries; any surface reads status and reason.",
		degradation: "If the job cannot be stored the trigger runs in process as today and the answer says it is not durable.",
		acceptance: [
			"Given the server restarts after answering 202, when it boots, then the job is claimed again and the version is recorded once.",
			"Given the checkout moved past the requested commit, when the job runs, then it fails with commit-mismatch and the previous pin keeps serving.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-CORPUS-17",
		surface: "corpus",
		name: "Embedding model migration for indexed documents",
		problem: "Semantic search filters chunks by the query model while unchanged corpus documents are never re-sent, so after a model change most documents silently match only lexically.",
		types: ["CorpusModelMigration", "CorpusModelCoverage"],
		states: ["detected", "migrating", "paused", "complete"],
		transitions: [
			"detected->migrating when an operator starts it and the embedding service answers with the target model",
			"migrating->paused when the embedding service fails or reports another model",
			"paused->migrating when the target model answers again",
			"migrating->complete when no document of the dataset is stored under another model",
			"complete->detected when the serving model differs from a stored model",
		],
		store: "postgres:corpus_model_migrations",
		derived: [],
		idempotencyKey: "dataset + target model",
		events: ["corpus.embedding.detected", "corpus.embedding.paused", "corpus.embedding.complete"],
		authz: "server detects and re-embeds stored chunks in bounded batches; operator starts and stops; any surface reads coverage.",
		degradation: "Lexical ranking keeps serving every document throughout; a pause keeps the cursor.",
		acceptance: [
			"Given stored documents use an older model, when the migration completes, then semantic search returns them again with no client re-sending.",
			"Given a document is replaced while its batch is embedding, when the batch commits, then the newer chunks are not overwritten.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<CorpusTypes>[];
