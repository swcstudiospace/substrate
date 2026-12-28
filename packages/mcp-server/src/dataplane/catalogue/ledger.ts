/**
 * Catalogue surface `ledger`: tool-call receipts, dual-chain anchoring and proofs.
 * GreptimeDB stays the authoritative event ledger and owner of anchors; receipt and proof
 * histories are Timescale hypertables. No transaction is sent per call.
 */

import type { Memo, MemoV2, MerkleProofHex } from "@substrate/ledger";

import type { FeatureSpec } from "./spec.ts";

export interface ToolReceipt {
	eventId: string;
	sessionId: string;
	toolCallId: string;
	surface: string;
	tool: string;
	argsDigest: string;
	resultDigest: string | null;
	ts: string;
	prev: string | null;
	hash: string;
}
export interface SequenceGap {
	sessionId: string;
	fromSeq: number;
	toSeq: number;
	foundAt: string;
}
export interface SignedReceipt {
	eventId: string;
	hash: string;
	ingestedAt: string;
	keyId: string;
	signature: string;
}
export interface CallInclusionProof extends MerkleProofHex {
	eventId: string;
	periodStartMs: number;
	root: string;
	txRefs: { chain: string; tx: string }[];
}
export interface SessionSubroot {
	sessionId: string;
	periodStartMs: number;
	root: string;
	count: number;
	tipHash: string;
}
export interface ChainLegStatus {
	periodStartMs: number;
	chain: "solana-devnet" | "evm";
	memo: Memo;
	attempts: number;
	lastError: string | null;
}
export interface AuditHeadCommitment {
	headHash: string;
	seq: number;
	periodStartMs: number;
}
export interface SupplementRoot extends Memo {
	supplement: number;
	lateEventIds: string[];
}
export interface CheckpointLink extends MemoV2 {
	prevCheckpointHash: string;
	checkpointHash: string;
}
export interface AnchorBacklog {
	oldestUnanchoredMs: number | null;
	pendingPeriods: number;
	atRiskPeriods: number;
	lagSloMs: number;
}
export interface SnarkBatchCommitment {
	periodStartMs: number;
	poseidonRoot: string;
	sha256Root: string;
	count: number;
	proofRef: string | null;
}
export interface RootRegistryEntry {
	chainId: number;
	contract: string;
	periodStartMs: number;
	root: string;
	txHash: string | null;
}
export interface ProofBundle {
	receipts: ToolReceipt[];
	proofs: CallInclusionProof[];
	signerKeys: string[];
	bundleDigest: string;
}
export interface BlindedLeaf {
	eventId: string;
	saltRef: string;
	payloadCommitment: string;
}
export interface SpoolManifest {
	sessionId: string;
	clientId: string;
	issued: number;
	acknowledged: number;
	tipHash: string;
}
export interface ChunkSeal {
	hypertable: string;
	chunk: string;
	rows: number;
	contentRoot: string;
	archiveUri: string | null;
}

export interface LedgerTypes {
	ToolReceipt: ToolReceipt;
	SequenceGap: SequenceGap;
	SignedReceipt: SignedReceipt;
	CallInclusionProof: CallInclusionProof;
	SessionSubroot: SessionSubroot;
	ChainLegStatus: ChainLegStatus;
	AuditHeadCommitment: AuditHeadCommitment;
	SupplementRoot: SupplementRoot;
	CheckpointLink: CheckpointLink;
	AnchorBacklog: AnchorBacklog;
	SnarkBatchCommitment: SnarkBatchCommitment;
	RootRegistryEntry: RootRegistryEntry;
	ProofBundle: ProofBundle;
	BlindedLeaf: BlindedLeaf;
	SpoolManifest: SpoolManifest;
	ChunkSeal: ChunkSeal;
}

export const LEDGER_FEATURES = [
	{
		id: "CF-LEDGER-01",
		surface: "ledger",
		name: "Chained receipt for every tool call",
		problem: "Only some harnesses emit tool.call events and one records no tool name or arguments, so most actions leave no chained, anchorable record.",
		types: ["ToolReceipt"],
		states: ["observed", "chained", "anchored", "dropped"],
		transitions: [
			"observed->chained when the ledger appends it to the session chain",
			"observed->dropped when the bounded capture queue overflows",
			"chained->anchored when its hour root lands on chain",
		],
		store: "timescale:tool_call_receipts",
		derived: ["greptime:agent_events", "hindsight:tools"],
		idempotencyKey: "(session_id, tool_call_id)",
		events: ["tool.call"],
		authz: "authenticated surface writes its own sessions",
		degradation: "Ledger down: spool and replay; the tool call is never blocked and drops are counted.",
		acceptance: [
			"Given a tool call, then one event with action tool.receipt joins the session chain with digests only.",
			"Given a retried hook delivery, then no second receipt appears.",
		],
		dependsOn: [],
		phase: 156,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-02",
		surface: "ledger",
		name: "Per-session sequence gap detection",
		problem: "A skipped or suppressed hook leaves no trace, so a chain verifies perfectly while missing calls.",
		types: ["SequenceGap"],
		states: ["open", "filled", "confirmed-lost"],
		transitions: [
			"open->filled when the missing sequence arrives",
			"open->confirmed-lost when the session closes without it",
			"confirmed-lost->filled when a late spool replay supplies it",
		],
		store: "timescale:receipt_gaps",
		derived: [],
		idempotencyKey: "(session_id, fromSeq, toSeq)",
		events: ["ledger.gap.opened", "ledger.gap.filled"],
		authz: "scope readers; server writes",
		degradation: "Detector down: gaps are computed on the next pass from stored sequences.",
		acceptance: [
			"Given receipts 1, 2 and 4, then gap 3 is open.",
			"Given out-of-order arrival within the window, then no gap is reported.",
		],
		dependsOn: ["CF-LEDGER-01"],
		phase: 158,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-03",
		surface: "ledger",
		name: "Server-signed ingest receipts",
		problem: "The caller gets no verifiable acknowledgement, so it cannot prove an event was accepted before the hour is anchored.",
		types: ["SignedReceipt"],
		states: ["issued", "covered", "broken"],
		transitions: [
			"issued->covered when the event appears under an anchored root",
			"issued->broken when its hour anchors without it",
		],
		store: "timescale:ingest_signatures",
		derived: [],
		idempotencyKey: "(event_id, key_id)",
		events: ["ledger.receipt.signed", "ledger.receipt.broken"],
		authz: "returned to the writer only; public keys readable",
		degradation: "Signing key unavailable: ingest succeeds unsigned and is counted.",
		acceptance: [
			"Given an accepted event later omitted from its root, then the signature proves the omission.",
			"Given key rotation, then older receipts verify against the listed signer set.",
		],
		dependsOn: ["CF-LEDGER-01"],
		phase: 159,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-04",
		surface: "ledger",
		name: "Single-call inclusion proofs on demand",
		problem: "Proving one call was anchored means recomputing the whole hour with operator tooling; no proof is stored or served per call.",
		types: ["CallInclusionProof"],
		states: ["pending", "provable", "verified", "mismatched"],
		transitions: [
			"pending->provable when the hour is anchored",
			"provable->verified when the proof matches the on-chain memo",
			"provable->mismatched when recomputation differs",
			"mismatched->verified when a supplement root explains it",
		],
		store: "timescale:call_proofs",
		derived: ["dragonfly:proof-cache"],
		idempotencyKey: "(event_id, period_start)",
		events: ["ledger.proof.served", "ledger.proof.mismatch"],
		authz: "readers of the event's scope",
		degradation: "RPC down: return the path and root marked chain-unchecked.",
		acceptance: [
			"Given an anchored call, then its path reproduces the memo root offline.",
			"Given an altered event body, then verification reports mismatched.",
		],
		dependsOn: ["CF-LEDGER-01"],
		phase: 159,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-05",
		surface: "ledger",
		name: "Session subroots inside the hourly root",
		problem: "Leaves are a flat hour-wide list, so proving a whole session discloses positions among other sessions and needs one path per call.",
		types: ["SessionSubroot"],
		states: ["accumulating", "sealed", "anchored"],
		transitions: [
			"accumulating->sealed when the hour closes",
			"sealed->anchored when the combined root lands",
			"sealed->accumulating when a late event reopens the unanchored hour",
		],
		store: "timescale:session_subroots",
		derived: [],
		idempotencyKey: "(session_id, period_start)",
		events: ["ledger.subroot.sealed"],
		authz: "scope readers",
		degradation: "Accumulator lost: rebuild from leaves.",
		acceptance: [
			"Given a session's subroot and one path, then all its calls verify without other sessions' leaves.",
			"Given a late event before anchoring, then the subroot is recomputed once.",
		],
		dependsOn: ["CF-LEDGER-01"],
		phase: 159,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-06",
		surface: "ledger",
		name: "Visible status for each anchoring leg",
		problem: "A refused or failing second-chain leg prints to stderr while the job exits zero, so anchoring can be silently single-chain for weeks.",
		types: ["ChainLegStatus"],
		states: ["disabled", "pending", "landed", "failing", "misconfigured"],
		transitions: [
			"disabled->pending when the leg is enabled",
			"pending->landed when the memo is confirmed",
			"pending->failing when sends fail repeatedly",
			"failing->landed when a retry succeeds",
			"pending->misconfigured when config is refused",
			"misconfigured->pending when corrected",
		],
		store: "timescale:anchor_leg_status",
		derived: ["greptime:metrics"],
		idempotencyKey: "(period_start, chain, attempt)",
		events: ["anchor.leg.landed", "anchor.leg.failing"],
		authz: "operators read",
		degradation: "RPC down: the leg reads failing with its last error; the first chain is unaffected.",
		acceptance: [
			"Given expchain without a genesis hash, then status is misconfigured and health is degraded.",
			"Given a toggle typo, then startup reports the unrecognised value.",
		],
		dependsOn: [],
		phase: 159,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-07",
		surface: "ledger",
		name: "Anchoring of the MCP audit chain head",
		problem: "The audit chain of substrate's own calls reaches only a warehouse table and never a public chain.",
		types: ["AuditHeadCommitment"],
		states: ["captured", "committed", "anchored", "diverged"],
		transitions: [
			"captured->committed when the head enters an hour's commitment",
			"committed->anchored when the root lands",
			"anchored->diverged when a later audit chain no longer extends the head",
		],
		store: "timescale:audit_head_commitments",
		derived: ["databend:audit_anchors"],
		idempotencyKey: "(seq, head_hash)",
		events: ["anchor.audit_head", "audit.diverged"],
		authz: "operators read",
		degradation: "Audit path unset or memory-only: no commitment and status says so.",
		acceptance: [
			"Given a rewritten audit entry before a committed head, then divergence is detected.",
			"Given no new audit records in an hour, then no duplicate commitment is made.",
		],
		dependsOn: ["CF-LEDGER-01"],
		phase: 159,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-08",
		surface: "ledger",
		name: "Supplement roots for late events",
		problem: "A spooled event ingested after its hour was anchored changes the recomputed root or stays outside any commitment.",
		types: ["SupplementRoot"],
		states: ["anchored", "late-detected", "supplemented", "verified"],
		transitions: [
			"anchored->late-detected when a new event sorts into a sealed period",
			"late-detected->supplemented when a supplement root is anchored",
			"supplemented->verified when original plus supplements recompute",
			"supplemented->late-detected when more arrive",
		],
		store: "timescale:anchor_supplements",
		derived: [],
		idempotencyKey: "(period_start, supplement)",
		events: ["anchor.supplemented"],
		authz: "server only",
		degradation: "Chain down: late events stay listed as uncovered.",
		acceptance: [
			"Given an event replayed after anchoring, then the original root still verifies and the event has a proof under a supplement.",
			"Given two anchor jobs, then one supplement number is issued.",
		],
		dependsOn: ["CF-LEDGER-04"],
		phase: 159,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-09",
		surface: "ledger",
		name: "Linked checkpoints with consistency verification",
		problem: "Hourly memos are independent, so a missing or replaced hour between two good ones is not evident from the chain alone.",
		types: ["CheckpointLink"],
		states: ["sealed", "linked", "verified", "broken"],
		transitions: [
			"sealed->linked when it names the previous checkpoint hash",
			"linked->verified when the whole segment recomputes",
			"linked->broken when a predecessor is missing or differs",
		],
		store: "timescale:anchor_checkpoints",
		derived: [],
		idempotencyKey: "(period_start, checkpoint_hash)",
		events: ["anchor.checkpoint", "ledger.chain.broken"],
		authz: "public verification; server writes",
		degradation: "Predecessor unanchored: the link waits, ordering preserved.",
		acceptance: [
			"Given a removed hour in the middle, then verification names it.",
			"Given empty hours, then the link skips them without reporting a break.",
		],
		dependsOn: ["CF-LEDGER-08"],
		phase: 159,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-10",
		surface: "ledger",
		name: "Anchor backlog objective and catch-up",
		problem: "A run takes at most 24 hours with a 7-day lookback, so a long outage lets unanchored hours fall out of range unnoticed.",
		types: ["AnchorBacklog"],
		states: ["healthy", "lagging", "at-risk", "breached"],
		transitions: [
			"healthy->lagging when lag exceeds the objective",
			"lagging->at-risk when the oldest period nears the lookback",
			"at-risk->lagging when catch-up progresses",
			"lagging->healthy when lag recovers",
			"at-risk->breached when a period leaves the lookback",
		],
		store: "timescale:anchor_backlog",
		derived: ["greptime:metrics"],
		idempotencyKey: "(observed_hour)",
		events: ["anchor.backlog.at_risk", "anchor.backlog.breached"],
		authz: "operators",
		degradation: "Ledger unreadable: report unknown, never healthy.",
		acceptance: [
			"Given a 10-day outage, then every unanchored hour is still listed and catch-up is paced to RPC limits.",
			"Given a breached period, then an operator re-anchor is required and recorded.",
		],
		dependsOn: ["CF-LEDGER-06"],
		phase: 159,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-11",
		surface: "ledger",
		name: "Proposed succinct batch proof over Poseidon commitments",
		problem: "No deployed proof is succinct or verifiable on chain; the parked prover is manual, needs AVX2 for practical speed and yields megabyte proofs.",
		types: ["SnarkBatchCommitment"],
		states: ["proposed", "committed", "proved", "verified", "rejected"],
		transitions: [
			"proposed->committed when both roots are computed for a period",
			"committed->proved when a Groth16 proof is produced",
			"proved->verified when a devnet verifier accepts",
			"committed->rejected when the HITL spike is declined",
			"proved->rejected when verification fails",
		],
		store: "timescale:snark_batches",
		derived: ["s3:proof-artifacts"],
		idempotencyKey: "(period_start, circuit_version)",
		events: ["proof.batch.committed", "proof.batch.verified"],
		authz: "HITL approval before any deployment",
		degradation: "Prover down or disabled: SHA-256 anchoring continues alone.",
		acceptance: [
			"Given the flag is off, then no Poseidon root is computed.",
			"Given a root pair that disagrees on leaves, then no proof is accepted.",
		],
		dependsOn: ["CF-LEDGER-04", "CF-LEDGER-06"],
		phase: 159,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-12",
		surface: "ledger",
		name: "On-chain root registry for the EVM leg",
		problem: "The EVM leg writes the memo as calldata of a self-send, so no contract can look up or check a period's root.",
		types: ["RootRegistryEntry"],
		states: ["proposed", "deployed", "registered", "conflicting"],
		transitions: [
			"proposed->deployed when the owner approves and deploys",
			"deployed->registered when a period root is stored",
			"registered->conflicting when a different root is offered for the period",
		],
		store: "timescale:root_registry",
		derived: [],
		idempotencyKey: "(chain_id, contract, period_start)",
		events: ["anchor.registry.stored", "anchor.registry.conflict"],
		authz: "anchor signer writes, owner deploys",
		degradation: "Contract or RPC unavailable: the calldata memo leg continues.",
		acceptance: [
			"Given a registered period, when resubmitted with the same root, then no transaction is sent.",
			"Given a different root for that period, then the contract rejects it and an alarm fires.",
		],
		dependsOn: ["CF-LEDGER-06"],
		phase: 159,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-13",
		surface: "ledger",
		name: "Portable proof bundles with offline verifier",
		problem: "A third party needs server access and internal tooling to check what an agent did on a task.",
		types: ["ProofBundle", "ToolReceipt", "CallInclusionProof"],
		states: ["assembling", "complete", "partial", "verified"],
		transitions: [
			"assembling->complete when every receipt has a proof",
			"assembling->partial when some hours are unanchored",
			"partial->complete when they anchor",
			"complete->verified when the offline check passes",
		],
		store: "s3:proof-bundles",
		derived: [],
		idempotencyKey: "bundle_digest",
		events: ["proof.bundle.exported"],
		authz: "scope owner; content excluded, digests only",
		degradation: "Chain RPC down: verify against recorded transaction data and say so.",
		acceptance: [
			"Given a bundle and a public RPC, then verification needs no server access.",
			"Given one receipt removed from the bundle, then the chain check fails.",
		],
		dependsOn: ["CF-LEDGER-02", "CF-LEDGER-04"],
		phase: 159,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-14",
		surface: "ledger",
		name: "Erasure-compatible blinded payload commitments",
		problem: "An immutable hash over low-entropy payload fields can be guessed after the content is erased, and editing the event would break the chain.",
		types: ["BlindedLeaf"],
		states: ["sealed", "readable", "erased"],
		transitions: [
			"sealed->readable when the salt is stored beside the content",
			"readable->erased when forget destroys the salt and content",
		],
		store: "postgres:ledger_leaf_salts",
		derived: ["greptime:agent_events"],
		idempotencyKey: "event_id",
		events: ["ledger.payload.erased"],
		authz: "forget operator erases",
		degradation: "Salt store down: capture records a metadata-only receipt.",
		acceptance: [
			"Given an erased payload, then the session chain and anchored root still verify.",
			"Given the erased content is guessed, then it cannot be confirmed from the ledger.",
		],
		dependsOn: ["CF-LEDGER-01"],
		phase: 156,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-15",
		surface: "ledger",
		name: "Client spool reconciliation",
		problem: "Hooks and spools are client-side, so the server cannot know whether a finished session still holds unsent calls.",
		types: ["SpoolManifest"],
		states: ["collecting", "reconciled", "short", "abandoned"],
		transitions: [
			"collecting->reconciled when acknowledged equals issued and tips match",
			"collecting->short when the session ends with unsent entries",
			"short->reconciled when replay completes",
			"short->abandoned when the replay window passes",
		],
		store: "timescale:spool_manifests",
		derived: [],
		idempotencyKey: "(session_id, client_id, issued)",
		events: ["ledger.spool.short", "ledger.spool.reconciled"],
		authz: "the writing surface",
		degradation: "Server down: the manifest is spooled with the events.",
		acceptance: [
			"Given a session ending offline, when the spool replays, then the manifest reconciles.",
			"Given a tip mismatch at equal counts, then it stays short and is flagged.",
		],
		dependsOn: ["CF-LEDGER-02"],
		phase: 158,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LEDGER-16",
		surface: "ledger",
		name: "Sealed chunks before compression and retention",
		problem: "Compressing, archiving or dropping hypertable chunks has no integrity check, so a receipt history can change or vanish during maintenance.",
		types: ["ChunkSeal"],
		states: ["open", "sealed", "archived", "dropped", "corrupt"],
		transitions: [
			"open->sealed when the chunk interval closes and its root is stored",
			"sealed->archived when the copy recomputes to the same root",
			"archived->dropped when retention applies",
			"sealed->corrupt when recomputation differs",
		],
		store: "postgres:chunk_seals",
		derived: ["s3:receipt-archive", "databend:tool_call_receipts"],
		idempotencyKey: "(hypertable, chunk)",
		events: ["ledger.chunk.sealed", "ledger.chunk.corrupt"],
		authz: "maintenance role only",
		degradation: "Archive store down: retention does not drop the chunk.",
		acceptance: [
			"Given an unverified archive, then the drop is refused.",
			"Given a late insert into a sealed chunk, then it is resealed with a new version and the old seal kept.",
		],
		dependsOn: ["CF-LEDGER-01", "CF-STEERING-05"],
		phase: 161,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<LedgerTypes>[];
