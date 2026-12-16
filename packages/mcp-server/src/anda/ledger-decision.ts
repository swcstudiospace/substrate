/**
 * Feature B (SPE-45771): threshold-gated Nexus decision ledgering on Solana devnet.
 *
 * A pure decision module: every effect (idempotency lookup, chain submit, time-series link row, clock) is
 * injected through {@link LedgerDeps}, and this module itself never sends anything anywhere. `decideAndLedger`
 * never rejects: every outcome — including a refused RPC URL, a failed submit and a failed link row — settles
 * to a {@link DecisionOutcome} value carrying a deterministic {@link OperationState} path.
 *
 * Rules, in order:
 * - The devnet gate is FIRST and hard: `assertDevnetRpcUrl(deps.rpcUrl)` throwing settles `error` with zero
 *   `seen`/`submit`/`record` calls. Nothing in here can reach a non-devnet cluster.
 * - `score` and `threshold` must be finite numbers in 0..1 and `payload` a string of 1..4000 characters, else
 *   `error` with zero dep calls.
 * - `seen(idempotencyKey)` hitting settles `replayed` with the prior link's `txRef`; `submit` is not called.
 * - `score < threshold` settles `below-threshold`; `submit` is not called, but `record` is, with `txRef: null`
 *   and `memo: null` — the time-series row exists and links nothing.
 * - `score >= threshold` submits the memo; success records the link with its `txRef` and settles `ledgered`.
 *   A throwing `submit` settles `ledger-failed` and still records, with `txRef: null` and the attempted memo.
 *   A `record` that throws AFTER a successful submit still settles `ledgered` with the `txRef` and reason
 *   `link_persist_failed`: the chain has the decision, the link row does not, and the caller can reconcile.
 * - Two simultaneous calls with the same idempotency key share one in-flight run (one `seen`, at most one
 *   `submit`); the first call's score/threshold decide, because the key binds space, subject and payload only.
 *
 * Digests (verified `@substrate/ledger` primitive `domainDigestHex`, SHA-256 over a length-prefixed canonical
 * encoding, so part lists never collide by concatenation):
 * - `payloadDigest = domainDigestHex("anda:decision-payload:v1", [payload])`
 * - `idempotencyKey = domainDigestHex("anda:decision-key:v1", [space, subject, payloadDigest])` — see
 *   {@link decisionKey}.
 *
 * Memo: `anda:v1:<payloadDigest>`. This is a PRE-ANCHOR memo payload, deliberately not the ledger's hourly
 * anchor format: `formatMemo`/`formatMemoV2` bind a whole-hour period, a Merkle root and an event count, none
 * of which a single decision has, so formatting one would claim facts that do not exist. The injected `submit`
 * owns carrying this payload on chain (memo instruction data or a later anchor batch).
 */
import { assertDevnetRpcUrl, domainDigestHex } from "@substrate/ledger";
import { type OperationEvent, type OperationState, transitionOperation } from "./fsm.ts";

/** The decision states an outcome can settle in. Closed: callers and status surfaces switch on it. */
export const DECISION_STATES = ["below-threshold", "ledgered", "replayed", "ledger-failed", "ledger-unknown", "error"] as const;
export type DecisionState = (typeof DECISION_STATES)[number];

/** One Nexus decision to consider ledgering. `score` and `threshold` are in 0..1; `payload` is 1..4000 chars. */
export interface DecisionInput {
	space: string;
	subject: string;
	score: number;
	threshold: number;
	payload: string;
}

/**
 * One time-series link row: the decision's identity and, when it reached the chain, its transaction reference.
 * `txRef: null` links nothing (below threshold, or a submit that failed); `memo: null` means no memo was ever
 * formed for the chain (below threshold). `at` is the deps clock as an ISO instant.
 */
export interface LedgerLink {
	idempotencyKey: string;
	payloadDigest: string;
	memo: string | null;
	txRef: string | null;
	at: string;
}

/** Every effect `decideAndLedger` may cause, injected. `submit` and `record` may throw; both are contained. */
export interface LedgerDeps {
	/** The prior link row for `key`, or null when this decision has never been recorded. */
	seen(key: string): Promise<LedgerLink | null>;
	/** Carry `memo` on devnet; resolves the transaction signature. May throw. */
	submit(memo: string): Promise<string>;
	/** Persist the time-series link row. May throw. */
	record(link: LedgerLink): Promise<void>;
	/** Judged by `assertDevnetRpcUrl` before anything else; never echoed into an outcome. */
	rpcUrl: string;
	/** The clock, ms since the epoch. */
	now(): number;
}

/**
 * How one decision settled. `reason` is set only where the header says (refusals, failures,
 * `link_persist_failed`); a clean `ledgered`/`replayed`/`below-threshold` outcome omits it. `statePath` is
 * the operation machine walked from `idle`: `success` for a clean ledger/replay, `empty` for below-threshold,
 * `degraded` for a partial landing (submit failed but recorded, or chain written but link row lost),
 * `error` for a refusal or a failed idempotency lookup.
 */
export interface DecisionOutcome {
	state: DecisionState;
	idempotencyKey: string;
	payloadDigest: string;
	txRef: string | null;
	memo: string | null;
	statePath: OperationState[];
	reason?: string;
}

const PAYLOAD_MAX_CHARS = 4000;
const PAYLOAD_DOMAIN = "anda:decision-payload:v1";
const KEY_DOMAIN = "anda:decision-key:v1";

/**
 * The idempotency key of a decision: SHA-256 hex (the ledger's `domainDigestHex`, length-prefixed so
 * `["ab","c",d]` and `["a","bc",d]` never collide) over `[space, subject, payloadDigest]`. Score and
 * threshold are deliberately excluded — the same payload decided twice is one decision, however scored.
 */
export function decisionKey(space: string, subject: string, payloadDigest: string): string {
	return domainDigestHex(KEY_DOMAIN, [space, subject, payloadDigest]);
}

/** `idle` → `start` → the terminal event, walked through the real machine so a path can never invent a step. */
function statePathFor(terminal: OperationEvent): OperationState[] {
	const loading = transitionOperation("idle", "start").state;
	return ["idle", loading, transitionOperation(loading, terminal).state];
}

function reasonOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/** A submit that timed out (`SubmitUnknownError`, or any error marked `outcomeUnknown`) may have landed, so it is unknown, not failed. */
function isOutcomeUnknown(err: unknown): boolean {
	return err instanceof Error && (err.name === "SubmitUnknownError" || (err as { outcomeUnknown?: unknown }).outcomeUnknown === true);
}

/** Runs of one key currently in flight; a simultaneous duplicate joins the existing run instead of submitting twice. */
const inFlight = new Map<string, Promise<DecisionOutcome>>();

/**
 * Decide whether `input` clears its threshold and, if it does, ledger it on devnet through `deps`. Never
 * rejects. See the module header for the exact rules and their order.
 */
export function decideAndLedger(input: DecisionInput, deps: LedgerDeps): Promise<DecisionOutcome> {
	// Digests are computed (never a dep call) so even a refused outcome names the decision it refused.
	// A non-string field from an untyped caller cannot be digested and settles as invalid input below.
	const digestible =
		typeof input.space === "string" && typeof input.subject === "string" && typeof input.payload === "string";
	const payloadDigest = digestible ? domainDigestHex(PAYLOAD_DOMAIN, [input.payload]) : "";
	const idempotencyKey = digestible ? decisionKey(input.space, input.subject, payloadDigest) : "";

	const refuse = (reason: string): Promise<DecisionOutcome> =>
		Promise.resolve({
			state: "error",
			idempotencyKey,
			payloadDigest,
			txRef: null,
			memo: null,
			statePath: statePathFor("fail"),
			reason,
		});

	// FIRST: the devnet-only hard gate. Nothing below runs for a refused URL, so no dep is touched.
	try {
		assertDevnetRpcUrl(deps.rpcUrl);
	} catch (err) {
		return refuse(reasonOf(err));
	}
	if (!digestible) return refuse("invalid-input: space, subject and payload must be strings");
	if (!Number.isFinite(input.score) || input.score < 0 || input.score > 1) {
		return refuse("invalid-score: score must be a finite number in 0..1");
	}
	if (!Number.isFinite(input.threshold) || input.threshold < 0 || input.threshold > 1) {
		return refuse("invalid-threshold: threshold must be a finite number in 0..1");
	}
	if (input.payload.length === 0 || input.payload.length > PAYLOAD_MAX_CHARS) {
		return refuse(`invalid-payload: payload must be 1..${PAYLOAD_MAX_CHARS} characters`);
	}

	// Synchronous up to the map write, so a duplicate started after this call returns always finds the run.
	const existing = inFlight.get(idempotencyKey);
	if (existing !== undefined) return existing;
	const run = execute(input, deps, idempotencyKey, payloadDigest).finally(() => {
		inFlight.delete(idempotencyKey);
	});
	inFlight.set(idempotencyKey, run);
	return run;
}

async function execute(
	input: DecisionInput,
	deps: LedgerDeps,
	idempotencyKey: string,
	payloadDigest: string,
): Promise<DecisionOutcome> {
	const base = { idempotencyKey, payloadDigest };
	const link = (memo: string | null, txRef: string | null): LedgerLink => ({
		...base,
		memo,
		txRef,
		at: new Date(deps.now()).toISOString(),
	});

	// A failed lookup must not fall through to submit: without it, idempotency cannot be honoured.
	let prior: LedgerLink | null;
	try {
		prior = await deps.seen(idempotencyKey);
	} catch (err) {
		return {
			...base,
			state: "error",
			txRef: null,
			memo: null,
			statePath: statePathFor("fail"),
			reason: `seen_failed: ${reasonOf(err)}`,
		};
	}
	if (prior !== null) {
		return {
			...base,
			state: "replayed",
			txRef: prior.txRef,
			memo: prior.memo,
			statePath: statePathFor("succeed"),
		};
	}

	if (input.score < input.threshold) {
		try {
			await deps.record(link(null, null));
			return {
				...base,
				state: "below-threshold",
				txRef: null,
				memo: null,
				statePath: statePathFor("no_results"),
			};
		} catch {
			return {
				...base,
				state: "below-threshold",
				txRef: null,
				memo: null,
				statePath: statePathFor("degrade"),
				reason: "link_persist_failed",
			};
		}
	}

	const memo = `anda:v1:${payloadDigest}`;
	let txRef: string;
	try {
		txRef = await deps.submit(memo);
	} catch (err) {
		const reason = reasonOf(err);
		if (isOutcomeUnknown(err)) {
			try {
				await deps.record(link(memo, null));
			} catch { /* link row lost; the chain may still have the memo, so the outcome stays unknown either way */ }
			return {
				...base,
				state: "ledger-unknown",
				txRef: null,
				memo,
				statePath: statePathFor("degrade"),
				reason: `outcome-unknown: the transfer may still land, do not retry until reconciled: ${reason}`,
			};
		}
		try {
			await deps.record(link(memo, null));
			return {
				...base,
				state: "ledger-failed",
				txRef: null,
				memo,
				statePath: statePathFor("degrade"),
				reason,
			};
		} catch {
			return {
				...base,
				state: "ledger-failed",
				txRef: null,
				memo,
				statePath: statePathFor("degrade"),
				reason: `${reason}; link_persist_failed`,
			};
		}
	}

	try {
		await deps.record(link(memo, txRef));
		return { ...base, state: "ledgered", txRef, memo, statePath: statePathFor("succeed") };
	} catch {
		// The chain has it, the row does not: keep the txRef so the caller can reconcile the missing link.
		return {
			...base,
			state: "ledgered",
			txRef,
			memo,
			statePath: statePathFor("degrade"),
			reason: "link_persist_failed",
		};
	}
}
