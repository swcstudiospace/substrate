/**
 * Chain B anchoring and verification (SUBSTRATE_EVM_ANCHOR): the memo the Solana job anchored for an hour, sent again as the
 * calldata of a 0-value self-transaction on an EVM testnet, one `anchors_evm` row per (chain, hour).
 *
 * Adopt before send: a row with the sender, nonce and start block is written BEFORE `cast send`, so a lost hash or a crash
 * leaves enough to find the transaction again. A retry resends only with the recorded nonce (at most one can be mined), or with
 * a new one once the chain shows that nonce went to some other transaction, or that the transaction reverted.
 *
 * All chain I/O runs behind the chain's breaker. A failure to read is never `mismatch`.
 *
 * With `SUBSTRATE_EVM_ANCHOR=auto` the job runs only once `preflightAutoEvm` finds the network answering.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	assertEvmChain,
	calldataToMemo,
	castAddressArgv,
	castSendArgv,
	createEvmRpc,
	hourEnd,
	hourIso,
	isClosed,
	isEvmHash,
	memoToCalldata,
	merkleRootHex,
	parseCastTxHash,
	parseMemo,
	type EvmNetwork,
	type EvmReceipt,
	type EvmRpc,
	type EvmTransaction,
	type Runner,
} from "@substrate/ledger";
import type { AnchorQuorum } from "./anchor-quorum.ts";
import type { CheckpointVerifyStatus } from "./checkpoint-verify.ts";
import { envFlag } from "./env-flag.ts";
import { INGEST_LAG_MS, type EvmAnchorRow, type GreptimeClient } from "./greptime.ts";
import type { PlaneBreaker } from "./planes/plane-kit.ts";
import { redact } from "./redact.ts";

export interface EvmAnchorConfig {
	network: EvmNetwork;
	chainId: number;
	/** Null only with a `problem` (expchain with no SUBSTRATE_EVM_GENESIS), or in `auto` before the genesis is pinned. */
	genesisHash: string | null;
	rpcUrl: string;
	/** A second endpoint, on another host, that must agree before chain B counts without chain A. Null when unset. */
	witnessRpcUrl: string | null;
	/** Lowercase. The first signs new anchors; every one is accepted when verifying. */
	addresses: string[];
	keystorePath: string | null;
	passwordFile: string | null;
	cast: string;
	quorum: AnchorQuorum;
	/** Set when chain B may not be touched; names variables and rules, never values. */
	problem: string | null;
	/** Set only with `SUBSTRATE_EVM_ANCHOR=auto`; `pinned` when `genesisHash` came from `genesisFile`. */
	auto?: { genesisFile: string; pinned: boolean };
}

export const EVM_RPC_TIMEOUT_MS = 8_000;
const EVM_LOOKBACK_MS = 7 * 24 * 3_600_000;
const EVM_MAX_HOURS_PER_RUN = 24;
/** Blocks searched per run, from the row's start block, for a transaction whose hash was lost. */
export const EVM_SCAN_BLOCKS = 300;
const RECEIPT_POLLS = 10;
const RECEIPT_POLL_MS = 3_000;

/** One chain call behind its breaker. An open breaker throws without calling. */
export async function guardChain<T>(breaker: PlaneBreaker, work: () => Promise<T>): Promise<T> {
	if (!breaker.allow()) throw new Error("circuit open for this chain");
	try {
		const value = await work();
		breaker.onSuccess();
		return value;
	} catch (cause) {
		breaker.onFailure();
		throw cause;
	}
}

/** The warning for a `SUBSTRATE_EVM_ANCHOR` value that is neither an on nor an off spelling; the value is never echoed. */
export function evmToggleWarning(raw: string | undefined): string | null {
	if (envFlag(raw) || /^(|0|false|no|off|auto)$/i.test(raw?.trim() ?? "")) return null;
	return "SUBSTRATE_EVM_ANCHOR is not a recognised value (on|1|true|yes, auto, or off|0|false|no): chain B anchoring is off";
}

/** How long `auto` waits for an endpoint (or the explorer) before leaving chain B to the next run. */
export const EVM_PROBE_TIMEOUT_MS = 4_000;

/** Where block 0 is read besides the RPC endpoint, for a network with no preset genesis hash. */
const GENESIS_EXPLORERS: Partial<Record<EvmNetwork, string>> = { expchain: "https://expchain.polyhedra.network/blockscout-testnet/api/v2/blocks/0" };

export type EvmPreflight = { state: "ready"; config: EvmAnchorConfig } | { state: "waiting" | "refused"; reason: string };

async function explorerGenesis(url: string, fetchImpl: typeof fetch): Promise<string | null> {
	try {
		const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(EVM_PROBE_TIMEOUT_MS) });
		if (!response.ok) return null;
		const body: unknown = await response.json();
		return typeof body === "object" && body !== null && "hash" in body && typeof body.hash === "string" && isEvmHash(body.hash) ? body.hash.toLowerCase() : null;
	} catch {
		return null;
	}
}

/**
 * Whether chain B can be used now, for `auto`. Ready: the first of the primary and witness URLs that answers the network's
 * chain id and passes the block-0 check, which the returned config sends to; a witness promoted this way leaves no witness.
 * A network with no genesis hash has block 0 read from that endpoint and pinned to `genesisFile` only when the explorer
 * reports the same hash. When no endpoint passes, a pinned hash that any of them contradicted is refused; otherwise it waits.
 * Call only with a config that has `auto` and no `problem`.
 */
export async function preflightAutoEvm(config: EvmAnchorConfig, fetchImpl: typeof fetch = fetch): Promise<EvmPreflight> {
	const { auto, chainId, network, witnessRpcUrl } = config;
	const waiting = (reason: string): EvmPreflight => ({ state: "waiting", reason: `${network} ${reason}` });
	const urls = witnessRpcUrl === null ? [config.rpcUrl] : [config.rpcUrl, witnessRpcUrl];
	let failure = `no RPC endpoint answered chain id ${chainId}`;
	let contradicted = false;
	let published: string | null = null;
	for (const rpcUrl of urls) {
		const rpc = createEvmRpc({ url: rpcUrl, timeoutMs: EVM_PROBE_TIMEOUT_MS, fetchImpl });
		if ((await rpc.chainId().catch(() => null)) !== chainId) continue;
		const ready: EvmAnchorConfig = { ...config, rpcUrl, witnessRpcUrl: rpcUrl === witnessRpcUrl ? null : witnessRpcUrl };
		// A configured or preset genesis is checked by the job itself before it sends.
		if (config.genesisHash !== null && auto?.pinned !== true) return { state: "ready", config: ready };
		const seen = await rpc.genesisHash().catch(() => null);
		if (seen === null) {
			failure = "block 0 could not be read";
			continue;
		}
		if (config.genesisHash !== null) {
			if (seen === config.genesisHash) return { state: "ready", config: ready };
			contradicted = true;
			continue;
		}
		const explorer = GENESIS_EXPLORERS[network];
		published ??= explorer === undefined ? null : await explorerGenesis(explorer, fetchImpl);
		// Without the explorer, or a file to pin to, no endpoint can pass.
		if (published === null) return waiting("the explorer's block 0 could not be read");
		if (published !== seen) {
			failure = "the explorer's block 0 differs from the RPC endpoint's";
			continue;
		}
		if (auto === undefined) return waiting("no genesis pin file");
		try {
			mkdirSync(dirname(auto.genesisFile), { recursive: true });
			// Renamed into place: a torn pin would be refused on every later run.
			const partial = `${auto.genesisFile}.tmp`;
			writeFileSync(partial, `${JSON.stringify({ chain_id: chainId, genesis_hash: seen })}\n`);
			renameSync(partial, auto.genesisFile);
		} catch {
			return { state: "refused", reason: "the genesis pin could not be written to SUBSTRATE_EVM_GENESIS_FILE" };
		}
		return { state: "ready", config: { ...ready, genesisHash: seen } };
	}
	return contradicted ? { state: "refused", reason: "genesis hash is not the pinned one (wrong or reset chain)" } : waiting(failure);
}

function describe(cause: unknown): string {
	return redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200);
}

export interface EvmJobDeps {
	ledger: Pick<GreptimeClient, "ensureEvmAnchorsTable" | "anchorsBetween" | "evmAnchorsBetween" | "insertEvmAnchor">;
	rpc: EvmRpc;
	runner: Runner;
	config: EvmAnchorConfig;
	breaker: PlaneBreaker;
	clock?: () => number;
	sleep?: (ms: number) => Promise<void>;
}

export interface EvmJobResult {
	anchored: number;
	adopted: number;
	/** Hours sent but not yet mined; the next run settles them. */
	pending: number;
	failed: number;
	/** Set when the configuration does not let the job send: no later run gets past it. */
	refused?: true;
}

/**
 * The row's transaction once its hash was lost: the sender's transaction with the recorded nonce. One run reads at most
 * EVM_SCAN_BLOCKS blocks, to bound its RPC calls; the window is not fixed: once all of it exists and holds no hit, the row's
 * stored start block moves past it, so successive runs walk forward until they reach the block that mined the transaction.
 */
async function findByNonce(deps: EvmJobDeps, row: EvmAnchorRow): Promise<(EvmTransaction & { hash: string }) | null> {
	const head = await guardChain(deps.breaker, () => deps.rpc.blockNumber());
	const end = row.from_block + EVM_SCAN_BLOCKS;
	for (let n = row.from_block; n <= Math.min(head, end); n++) {
		const found = (await guardChain(deps.breaker, () => deps.rpc.blockTransactions(n))).find((tx) => tx.from === row.sender && tx.nonce === row.nonce);
		if (found !== undefined) return found;
	}
	if (head >= end) await deps.ledger.insertEvmAnchor({ ...row, from_block: end + 1 });
	return null;
}

/**
 * Whether `tx` is the send `row` recorded: the 0-value self-transaction with its nonce and memo. No other transaction is
 * ever adopted, however its hash was learned.
 */
function isRecordedSend(tx: EvmTransaction, row: EvmAnchorRow): boolean {
	return tx.from === row.sender && tx.to === row.sender && tx.nonce === row.nonce && tx.zeroValue && tx.input === memoToCalldata(row.memo);
}

/**
 * Anchors on chain B every hour of the lookback that chain A has a row for and chain B has no succeeded transaction for.
 * Never throws: a failure is counted and stops the run, except a lost transaction not yet found, which skips only its hour.
 * The next run resumes from the rows.
 */
export async function runEvmAnchorJob(deps: EvmJobDeps): Promise<EvmJobResult> {
	const { ledger, rpc, config, breaker } = deps;
	const now = (deps.clock ?? Date.now)();
	const sleep = deps.sleep ?? Bun.sleep;
	const result: EvmJobResult = { anchored: 0, adopted: 0, pending: 0, failed: 0 };
	const fail = (reason: string): EvmJobResult => {
		result.failed += 1;
		const safe = reason.replaceAll(config.rpcUrl, "<rpc-url>");
		process.stderr.write(`[anchor-evm] ${config.network} ${safe}\n`);
		return result;
	};
	const refuse = (reason: string): EvmJobResult => {
		result.refused = true;
		return fail(reason);
	};
	const [address] = config.addresses;
	const { keystorePath, passwordFile, genesisHash } = config;
	if (config.problem !== null || genesisHash === null || address === undefined) return refuse(`not usable: ${config.problem ?? "incomplete configuration"}`);
	if (keystorePath === null || passwordFile === null) return refuse("SUBSTRATE_EVM_KEYSTORE and SUBSTRATE_EVM_PASSWORD_FILE must be set to send");
	const signer = { cast: config.cast, keystorePath, passwordFile };

	try {
		await ledger.ensureEvmAnchorsTable();
		const hours = await ledger.anchorsBetween(now - EVM_LOOKBACK_MS, now);
		const rows = new Map((await ledger.evmAnchorsBetween(now - EVM_LOOKBACK_MS, now, config.chainId)).map((row) => [row.period_start, row]));
		const todo = hours.filter((hour) => (rows.get(hour.period_start)?.block_number ?? null) === null).slice(0, EVM_MAX_HOURS_PER_RUN);
		if (todo.length === 0) return result;
		// Read first, then judge: an unreadable endpoint is retried by the next run, the wrong chain is refused.
		const chainId = await guardChain(breaker, () => rpc.chainId());
		const seenGenesis = await guardChain(breaker, () => rpc.genesisHash());
		try {
			await assertEvmChain({ chainId: async () => chainId, genesisHash: async () => seenGenesis }, { chainId: config.chainId, genesisHash });
		} catch (cause) {
			return refuse(describe(cause));
		}

		let signerChecked = false;
		for (const hour of todo) {
			const period = hour.period_start;
			const intent = rows.get(period);
			/** Records `row` as mined only on a succeeded receipt: a reverted transaction anchored nothing. */
			const settle = async (row: EvmAnchorRow, hash: string): Promise<"mined" | "pending" | "reverted"> => {
				const receipt = await guardChain(breaker, () => rpc.receipt(hash));
				if (receipt === null) return "pending";
				if (!receipt.succeeded) return "reverted";
				await ledger.insertEvmAnchor({ ...row, tx_hash: hash, block_number: receipt.blockNumber, anchored_at: new Date(now).toISOString() });
				return "mined";
			};
			/** False when the earlier transaction reverted, so the hour has to be sent again. */
			const adopt = async (row: EvmAnchorRow, hash: string): Promise<boolean> => {
				const outcome = await settle(row, hash);
				if (outcome === "mined") result.adopted += 1;
				else if (outcome === "pending") result.pending += 1;
				return outcome !== "reverted";
			};
			let reuseNonce: number | null = null;
			if (intent !== undefined) {
				const recorded = intent.tx_hash === "" ? null : await guardChain(breaker, () => rpc.transaction(intent.tx_hash));
				// A hash that shows another transaction says nothing about this send: the nonce decides, as for a lost hash.
				const known = recorded !== null && isRecordedSend(recorded, intent) ? recorded : null;
				if (known !== null) {
					if (known.blockNumber === null) {
						result.pending += 1;
						continue;
					}
					if (await adopt(intent, intent.tx_hash)) continue;
					// Reverted: its nonce is spent and nothing was anchored.
				} else if ((await guardChain(breaker, () => rpc.transactionCount(intent.sender, "latest"))) > intent.nonce) {
					const found = await findByNonce(deps, intent);
					if (found === null) {
						// The nonce is spent, so later hours can be sent without colliding with this one.
						fail(`${period}: nonce ${intent.nonce} is used but its transaction was not found yet; nothing sent for this hour`);
						continue;
					}
					if (isRecordedSend(found, intent) && (await adopt(intent, found.hash))) continue;
					// The nonce went to another transaction or to a reverted one, so this hour is not anchored.
				} else if ((await guardChain(breaker, () => rpc.transactionCount(intent.sender, "pending"))) > intent.nonce) {
					// Something holds the nonce in the mempool, whether or not this node knows the recorded hash: wait, never replace it.
					result.pending += 1;
					continue;
				} else if (intent.sender === address) {
					reuseNonce = intent.nonce;
				}
			}
			if (!signerChecked) {
				// Local only (no RPC): a missing cast, an unreadable keystore or another address fails the same way every run.
				let argv: string[];
				try {
					argv = castAddressArgv(signer);
				} catch (cause) {
					return refuse(describe(cause));
				}
				const shown = await guardChain(breaker, () => deps.runner(argv));
				if (shown.code !== 0) return refuse(`cast could not read the keystore's address (exit ${String(shown.code)})`);
				if (shown.stdout.trim().toLowerCase() !== address) return refuse("the keystore's address is not SUBSTRATE_EVM_ANCHOR_ADDRESS");
				signerChecked = true;
			}
			const memo = hour.memo;
			const nonce = reuseNonce ?? (await guardChain(breaker, () => rpc.transactionCount(address, "pending")));
			// A resend keeps the first start block: the earlier transaction may be the one that is mined.
			const fromBlock = reuseNonce !== null && intent !== undefined ? intent.from_block : await guardChain(breaker, () => rpc.blockNumber());
			const row: EvmAnchorRow = { period_start: period, chain_id: config.chainId, memo, tx_hash: "", sender: address, nonce, from_block: fromBlock, block_number: null, anchored_at: new Date(now).toISOString() };
			await ledger.insertEvmAnchor(row);
			const argv = castSendArgv({ ...signer, address, memo, rpcUrl: config.rpcUrl, chainId: config.chainId, nonce });
			const hash = await guardChain(breaker, async () => {
				const sent = await deps.runner(argv);
				// Not a failed job: the next run retries once the address has funds.
				if (sent.code !== 0 && /insufficient funds/i.test(sent.stderr)) throw new Error(`insufficient balance: send testnet funds to ${address}`);
				if (sent.code !== 0) throw new Error(`cast send exited ${String(sent.code)}: ${sent.stderr.replaceAll(config.rpcUrl, "<rpc-url>").slice(0, 200)}`);
				return parseCastTxHash(sent.stdout);
			});
			await ledger.insertEvmAnchor({ ...row, tx_hash: hash });
			let outcome = await settle(row, hash);
			for (let poll = 1; outcome === "pending" && poll < RECEIPT_POLLS; poll++) {
				await sleep(RECEIPT_POLL_MS);
				outcome = await settle(row, hash);
			}
			if (outcome === "reverted") return fail(`${period}: transaction ${hash} reverted`);
			if (outcome === "pending") result.pending += 1;
			else {
				result.anchored += 1;
				process.stdout.write(`[anchor-evm] ${period} anchored ${hash}\n`);
			}
		}
	} catch (cause) {
		return fail(describe(cause));
	}
	return result;
}

export interface EvmChainEvidence {
	status: CheckpointVerifyStatus;
	network: EvmNetwork;
	chain_id: number;
	tx_hash: string | null;
	block_number: number | null;
	signer: string | null;
	anchored_root: string | null;
	count: number | null;
	reasons: string[];
	/** True when the witness endpoint reported the same mined transaction as the primary one. */
	witnessed: boolean;
}

export interface EvmVerifyDeps {
	config: EvmAnchorConfig;
	breaker: PlaneBreaker;
	rpc: () => EvmRpc;
	/** The second endpoint (SUBSTRATE_EVM_WITNESS_RPC_URL), behind its own breaker so its outage never trips the primary's. */
	witness?: { rpc: () => EvmRpc; breaker: PlaneBreaker } | null;
	readRow(hourStartMs: number): Promise<EvmAnchorRow | null>;
	listHourLeaves(hourStartMs: number): Promise<readonly { event_id: string; hash: string }[]>;
	nowMs: number;
	anchorLagMs: number;
	maxLeaves: number;
}

/**
 * Chain B's verdict on one event of one hour. Never throws.
 *
 * Nothing an endpoint says is proven. `witnessed` is false unless a second endpoint reported the same mined transaction, for
 * `mismatch` as for `anchored`; the caller lets an unwitnessed verdict neither stand in for chain A nor overrule it. A witness
 * that contradicts the primary is `unverified`.
 */
export async function verifyEvmAnchor(deps: EvmVerifyDeps, hour: number | null, eventId: string, eventHash: string): Promise<EvmChainEvidence> {
	const { config, nowMs } = deps;
	const evidence: EvmChainEvidence = { status: "unverified", network: config.network, chain_id: config.chainId, tx_hash: null, block_number: null, signer: null, anchored_root: null, count: null, reasons: [], witnessed: false };
	const result = (status: CheckpointVerifyStatus, ...reasons: string[]): EvmChainEvidence => ({ ...evidence, status, reasons });
	const { genesisHash } = config;
	// Fixed text: the detail names configuration and belongs in the boot warnings, not in a tool reply.
	if (config.problem !== null) return result("unverified", "chain B is not usable: its configuration was refused (the server's boot warnings say why)");
	if (genesisHash === null) return result("unverified", "chain B is not usable yet: no genesis was pinned when this server started");
	if (hour === null) return result("unanchored", "the event has no ingest record, so no hourly root covers it");
	if (!isClosed(hour, nowMs, INGEST_LAG_MS)) return result("pending", `hour ${hourIso(hour)} is not closed yet`);
	const young = nowMs < hourEnd(hour) + deps.anchorLagMs;

	let row: EvmAnchorRow | null;
	let leaves: readonly { event_id: string; hash: string }[];
	try {
		row = await deps.readRow(hour);
		if (row === null) return result(young ? "pending" : "unanchored", `no anchors_evm row for ${hourIso(hour)}`);
		if (row.tx_hash === "") return result(young ? "pending" : "unverified", "a send was recorded but no transaction hash yet");
		leaves = await deps.listHourLeaves(hour);
	} catch (cause) {
		return result("unverified", `the ledger could not be read: ${describe(cause)}`);
	}
	evidence.tx_hash = row.tx_hash;
	if (leaves.length > deps.maxLeaves) return result("unverified", `hour ${hourIso(hour)} holds more than ${deps.maxLeaves} events`);

	const hash = row.tx_hash;
	let transaction: EvmTransaction | null;
	let receipt: EvmReceipt | null = null;
	try {
		const rpc = deps.rpc();
		await guardChain(deps.breaker, () => assertEvmChain(rpc, { chainId: config.chainId, genesisHash }));
		transaction = await guardChain(deps.breaker, () => rpc.transaction(hash));
		if (transaction !== null) receipt = await guardChain(deps.breaker, () => rpc.receipt(hash));
	} catch (cause) {
		return result("unverified", `the chain could not be read: ${describe(cause)}`); // result() copies evidence as of this call: tx_hash only; block and signer are set after these reads.
	}
	if (transaction === null) return result("unverified", "the chain does not know the anchor transaction");
	if (receipt === null) return result(young ? "pending" : "unverified", "the anchor transaction is not mined");

	evidence.block_number = receipt.blockNumber;
	evidence.signer = transaction.from;
	const findings: string[] = [];
	if (!receipt.succeeded) findings.push("the anchor transaction failed on chain");
	if (!config.addresses.includes(transaction.from)) findings.push("the anchor transaction was not signed by a configured anchor address");
	if (transaction.to !== transaction.from || !transaction.zeroValue) findings.push("the anchor transaction is not a 0-value self-transaction");
	const text = calldataToMemo(transaction.input);
	const memo = parseMemo(text);
	if (memo === null) findings.push("the calldata is not a v1 or v2 anchor memo");
	else {
		evidence.anchored_root = memo.rootHex;
		evidence.count = memo.count;
		if (text !== row.memo) findings.push("the anchors_evm row disagrees with the chain memo");
		if (memo.periodStartMs !== hour) findings.push(`the chain memo names ${hourIso(memo.periodStartMs)}, not ${hourIso(hour)}`);
		if (leaves.length === 0 || leaves.some((leaf) => !/^[0-9a-f]{64}$/.test(leaf.hash))) findings.push("the hour's leaves are empty or malformed");
		else if (memo.rootHex !== merkleRootHex(leaves.map((leaf) => leaf.hash))) findings.push("the chain's root differs from the recomputed root");
		if (memo.count !== leaves.length) findings.push(`the chain memo counts ${memo.count} events, the ledger holds ${leaves.length}`);
		if (!leaves.some((leaf) => leaf.event_id === eventId && leaf.hash === eventHash)) findings.push("the event is not a member of its hour's leaves with its hash");
	}
	const verdict = (): EvmChainEvidence => (findings.length > 0 ? result("mismatch", ...findings) : result("anchored"));
	const { witness } = deps;
	if (witness === undefined || witness === null) return verdict();
	try {
		const second = witness.rpc();
		await guardChain(witness.breaker, () => assertEvmChain(second, { chainId: config.chainId, genesisHash }));
		const seen = await guardChain(witness.breaker, () => second.transaction(hash));
		const mined = seen === null ? null : await guardChain(witness.breaker, () => second.receipt(hash));
		if (seen === null || mined === null) return verdict();
		const agrees =
			seen.from === transaction.from &&
			seen.to === transaction.to &&
			seen.input === transaction.input &&
			seen.zeroValue === transaction.zeroValue &&
			mined.succeeded === receipt.succeeded &&
			mined.blockNumber === receipt.blockNumber;
		if (!agrees) return result("unverified", "the witness RPC endpoint disagrees about the anchor transaction");
	} catch {
		// An unreadable witness corroborates nothing and contradicts nothing.
		return verdict();
	}
	evidence.witnessed = true;
	return verdict();
}
