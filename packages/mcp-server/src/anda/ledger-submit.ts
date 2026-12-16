/**
 * MF18 (V117 Phase 115): the devnet submitter behind Feature B's `submit` port (`LedgerDeps.submit` in
 * ledger-decision.ts). It takes a decision memo and sends it as a self-transfer of one lamport through the repo's
 * Solana CLI convention: `transferMemoArgv` (packages/ledger/src/solana.ts) run through a {@link Runner} (execFile
 * with an argv, never a shell). The signature the CLI prints is parsed with `parseSignature` and resolved.
 *
 * Modes (`SUBSTRATE_ANDA_LEDGER_SUBMIT`, default off; see flag-registry.ts):
 * - off: the submit rejects without running the CLI.
 * - shadow: the submit rejects without running the CLI; the decision still records with its memo, nothing is sent.
 * - enforce: per decision, exactly one transfer invocation. Once per submitter instance, before the first transfer,
 *   the signer is checked the way the anchor path checks it: `solana-keygen pubkey` through the Runner must equal the
 *   configured pubkey. That memoized check is not a transfer and is not counted per decision.
 *
 * Guards:
 * - Devnet: `assertDevnetRpcUrl` runs at construction, so a mainnet or testnet URL throws `RpcUrlError` before any
 *   submit exists, in every mode.
 * - enforce needs the configured keypair path and pubkey (the anchor's `SOLANA_ANCHOR_KEYPAIR` and
 *   `SOLANA_ANCHOR_PUBKEY`). Either missing fails construction with a `SubmitConfigError` that names only the
 *   variable. Neither value is logged, echoed or stored.
 * - The memo must be a decision memo (`anda:v1:` + 64 lowercase hex, the shape ledger-decision.ts forms). It is
 *   deliberately not an hourly anchor memo: an anchor-shaped memo would claim a Merkle root and a count that one
 *   decision does not have (see the ledger-decision.ts header). `transferMemoArgv` is told to accept exactly that
 *   shape in place of the anchor guard.
 */
import {
	AMOUNT_ONE_LAMPORT,
	assertDevnetRpcUrl,
	execFileRunner,
	keygenPath,
	parseSignature,
	pubkeyArgv,
	type Runner,
	transferMemoArgv,
} from "@substrate/ledger";

export const SUBMIT_MODE_ENV = "SUBSTRATE_ANDA_LEDGER_SUBMIT";
export const SUBMIT_MODES = ["off", "shadow", "enforce"] as const;
export type SubmitMode = (typeof SUBMIT_MODES)[number];

/** The anchor path's operator variables the enforce submitter needs; named in errors, never valued. */
export const SIGNER_KEYPAIR_ENV = "SOLANA_ANCHOR_KEYPAIR";
export const SIGNER_PUBKEY_ENV = "SOLANA_ANCHOR_PUBKEY";

/** The decision memo shape ledger-decision.ts forms: `anda:v1:<payloadDigest>`. */
export const DECISION_MEMO_PREFIX = "anda:v1:";
export const DECISION_MEMO_RE = /^anda:v1:[0-9a-f]{64}$/;

/** Registry rule: case- and space-insensitive; anything else is off. */
export function parseSubmitMode(raw: string | undefined): SubmitMode {
	const value = (raw ?? "").replace(/\s+/g, "").toLowerCase();
	return value === "shadow" || value === "enforce" ? value : "off";
}

export function submitModeFrom(env: (name: string) => string | undefined): SubmitMode {
	return parseSubmitMode(env(SUBMIT_MODE_ENV));
}

export class SubmitTimeoutError extends Error {
	override name = "SubmitTimeoutError";
}

/**
 * The submit deadline fired before the transfer settled, so its outcome is UNKNOWN: the CLI
 * was already running and may still land the transfer after this rejects. It extends
 * {@link SubmitTimeoutError} so existing timeout checks still match. Callers must never treat
 * it as "nothing was sent": `decideAndLedger` settles `ledger-unknown`, and a retry must not
 * send a second `anda:v1` memo for the decision until the first transfer is reconciled.
 */
export class SubmitUnknownError extends SubmitTimeoutError {
	override name = "SubmitUnknownError";
	readonly outcomeUnknown = true;
}

export class SubmitConfigError extends Error {
	override name = "SubmitConfigError";
}

export interface DecisionSubmitOptions {
	mode: SubmitMode;
	/** The devnet RPC URL, judged by `assertDevnetRpcUrl` at construction. */
	rpcUrl: string;
	/** The absolute solana CLI path (`config.solana.cli`); solana-keygen is resolved beside it. */
	cli: string;
	/** The signer keypair path (`config.solana.keypairPath`); required in enforce, read by no one else. */
	keypairPath: string | null;
	/** The configured signer pubkey (`config.solana.pubkey`); required in enforce. */
	pubkey: string | null;
	/** Deadline for one enforce send: the one-time precheck (when not yet run) and the transfer together. */
	timeoutMs: number;
	/** The CLI runner; the production execFile runner when omitted. */
	runner?: Runner;
}

/** Run `work` under one deadline. The timeout rejects first, so the race settles on the timeout. */
async function withDeadline<T>(ms: number, work: Promise<T>): Promise<T> {
	const { promise: expired, reject } = Promise.withResolvers<never>();
	const timer = setTimeout(() => reject(new SubmitUnknownError(`devnet submit timed out after ${ms} ms: outcome unknown, the transfer may still land`)), ms);
	try {
		return await Promise.race([work, expired]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The anchor path's signer check (anchor.ts checkPreconditions): `solana-keygen pubkey` through the Runner must exit 0
 * and print the configured pubkey. A non-zero exit or a mismatch is a typed refusal.
 */
async function checkSigner(runner: Runner, keygen: string, keypairPath: string, pubkey: string): Promise<void> {
	const result = await runner(pubkeyArgv({ keygen, keypairPath }));
	if (result.code !== 0) throw new SubmitConfigError(`solana-keygen pubkey exited ${String(result.code)}`);
	if (result.stdout.trim() !== pubkey) throw new SubmitConfigError(`solana-keygen pubkey does not equal ${SIGNER_PUBKEY_ENV}`);
}

/**
 * The `submit(memo)` for `LedgerDeps`. Throws on a non-devnet URL, or on a missing signer in enforce, at construction.
 * The returned function never runs the CLI in off or shadow mode, and in enforce mode rejects (never hangs) on any
 * failure or timeout.
 */
export function makeDecisionSubmitter(options: DecisionSubmitOptions): (memo: string) => Promise<string> {
	const { mode, rpcUrl, cli, keypairPath, pubkey, timeoutMs, runner = execFileRunner } = options;
	assertDevnetRpcUrl(rpcUrl);
	if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("makeDecisionSubmitter: timeoutMs must be a positive number");
	if (mode === "off") {
		return async () => {
			throw new Error("anda ledger submit is off: nothing is sent");
		};
	}
	if (mode === "shadow") {
		return async () => {
			throw new Error("anda ledger submit shadow: the decision records; the devnet send does not run in shadow");
		};
	}
	if (keypairPath === null) throw new SubmitConfigError(`${SIGNER_KEYPAIR_ENV} is not set`);
	if (pubkey === null) throw new SubmitConfigError(`${SIGNER_PUBKEY_ENV} is not set`);
	const keygen = keygenPath(cli);
	let checked: Promise<void> | null = null;
	let checkedSettled = false;
	const checkedOnce = (): Promise<void> => {
		checked ??= checkSigner(runner, keygen, keypairPath, pubkey).then(
			() => {
				checkedSettled = true;
			},
			(cause: unknown) => {
				checked = null;
				throw cause;
			},
		);
		return checked;
	};
	return async (memo) => {
		if (!DECISION_MEMO_RE.test(memo)) throw new Error("memo is not an anda decision memo");
		try {
			return await withDeadline(
				timeoutMs,
				(async () => {
					await checkedOnce();
					const argv = transferMemoArgv({
						cli,
						pubkey,
						memo,
						rpcUrl,
						keypairPath,
						amountSol: AMOUNT_ONE_LAMPORT,
						memoValid: (text) => DECISION_MEMO_RE.test(text),
					});
					const result = await runner(argv);
					if (result.code !== 0) throw new Error(`solana transfer exited ${String(result.code)}`);
					return parseSignature(result.stdout);
				})(),
			);
		} catch (cause) {
			// WithDeadline rejected on the deadline while the signer precheck was still in flight: the cached promise stays
			// pending forever, so every later submit would reuse it and time out without ever retrying the check. Drop an
			// unsettled precheck so the next submit re-checks; a settled one is kept (the once-per-submitter guarantee).
			if (!checkedSettled) checked = null;
			throw cause;
		}
	};
}
