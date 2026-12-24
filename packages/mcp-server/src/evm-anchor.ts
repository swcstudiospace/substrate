/**
 * Chain B anchoring and verification (SUBSTRATE_EVM_ANCHOR): the memo the Solana job anchored for an hour, sent again as the
 * calldata of a 0-value self-transaction on an EVM testnet, one `anchors_evm` row per (chain, hour).
 *
 * Adopt before send: a row with the sender, nonce and start block is written BEFORE `cast send`, so a lost hash or a crash
 * leaves enough to find the transaction again. A retry resends only with the recorded nonce (at most one can be mined), or with
 * a new one once the chain shows that nonce went to some other transaction.
 *
 * All chain I/O runs behind the chain's breaker. A failure to read is never `mismatch`.
 */
import {
	assertEvmChain,
	calldataToMemo,
	castAddressArgv,
	castSendArgv,
	hourEnd,
	hourIso,
	isClosed,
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
import { INGEST_LAG_MS, type EvmAnchorRow, type GreptimeClient } from "./greptime.ts";
import type { PlaneBreaker } from "./planes/plane-kit.ts";
import { redact } from "./redact.ts";

export interface EvmAnchorConfig {
	network: EvmNetwork;
	chainId: number;
	/** Null only with a `problem` (expchain with no SUBSTRATE_EVM_GENESIS). */
	genesisHash: string | null;
	rpcUrl: string;
	/** Lowercase. The first signs new anchors; every one is accepted when verifying. */
	addresses: string[];
	keystorePath: string | null;
	passwordFile: string | null;
	cast: string;
	quorum: AnchorQuorum;
	/** Set when chain B may not be touched; names variables and rules, never values. */
	problem: string | null;
}

export const EVM_RPC_TIMEOUT_MS = 8_000;
const EVM_LOOKBACK_MS = 7 * 24 * 3_600_000;
const EVM_MAX_HOURS_PER_RUN = 24;
/** Blocks searched, from the recorded start block, for a transaction whose hash was lost. */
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
}

/** The row's transaction once its hash was lost: the sender's transaction with the recorded nonce. */
async function findByNonce(deps: EvmJobDeps, row: EvmAnchorRow): Promise<(EvmTransaction & { hash: string }) | null> {
	const head = await guardChain(deps.breaker, () => deps.rpc.blockNumber());
	for (let n = row.from_block; n <= Math.min(head, row.from_block + EVM_SCAN_BLOCKS); n++) {
		const found = (await guardChain(deps.breaker, () => deps.rpc.blockTransactions(n))).find((tx) => tx.from === row.sender && tx.nonce === row.nonce);
		if (found !== undefined) return found;
	}
	return null;
}

/**
 * Anchors on chain B every hour of the lookback that chain A has a row for and chain B has no mined transaction for. Never
 * throws: the first failure stops the run and is counted, and the next run resumes from the rows.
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
	const [address] = config.addresses;
	const { keystorePath, passwordFile, genesisHash } = config;
	if (config.problem !== null || genesisHash === null || address === undefined) return fail(`not usable: ${config.problem ?? "incomplete configuration"}`);
	if (keystorePath === null || passwordFile === null) return fail("SUBSTRATE_EVM_KEYSTORE and SUBSTRATE_EVM_PASSWORD_FILE must be set to send");
	const signer = { cast: config.cast, keystorePath, passwordFile };

	try {
		await ledger.ensureEvmAnchorsTable();
		const hours = await ledger.anchorsBetween(now - EVM_LOOKBACK_MS, now);
		const rows = new Map((await ledger.evmAnchorsBetween(now - EVM_LOOKBACK_MS, now, config.chainId)).map((row) => [row.period_start, row]));
		const todo = hours.filter((hour) => (rows.get(hour.period_start)?.block_number ?? null) === null).slice(0, EVM_MAX_HOURS_PER_RUN);
		if (todo.length === 0) return result;
		await guardChain(breaker, () => assertEvmChain(rpc, { chainId: config.chainId, genesisHash }));

		let signerChecked = false;
		for (const hour of todo) {
			const period = hour.period_start;
			const intent = rows.get(period);
			const mined = async (row: EvmAnchorRow, hash: string, blockNumber: number): Promise<void> => {
				await ledger.insertEvmAnchor({ ...row, tx_hash: hash, block_number: blockNumber, anchored_at: new Date(now).toISOString() });
			};
			let reuseNonce: number | null = null;
			if (intent !== undefined) {
				const calldata = memoToCalldata(intent.memo);
				const known = intent.tx_hash === "" ? null : await guardChain(breaker, () => rpc.transaction(intent.tx_hash));
				if (known !== null) {
					if (known.blockNumber === null) result.pending += 1;
					else {
						await mined(intent, intent.tx_hash, known.blockNumber);
						result.adopted += 1;
					}
					continue;
				}
				if ((await guardChain(breaker, () => rpc.transactionCount(intent.sender, "latest"))) > intent.nonce) {
					const found = await findByNonce(deps, intent);
					if (found === null) return fail(`${period}: nonce ${intent.nonce} is used but its transaction was not found; nothing sent`);
					if (found.to === intent.sender && found.input === calldata && found.blockNumber !== null) {
						await mined(intent, found.hash, found.blockNumber);
						result.adopted += 1;
						continue;
					}
					// The nonce went to another transaction, so this anchor was never mined.
				} else if ((await guardChain(breaker, () => rpc.transactionCount(intent.sender, "pending"))) > intent.nonce && intent.tx_hash === "") {
					result.pending += 1;
					continue;
				} else if (intent.sender === address) {
					reuseNonce = intent.nonce;
				}
			}
			if (!signerChecked) {
				const shown = await guardChain(breaker, () => deps.runner(castAddressArgv(signer)));
				if (shown.code !== 0 || shown.stdout.trim().toLowerCase() !== address) return fail("the keystore's address is not SUBSTRATE_EVM_ANCHOR_ADDRESS");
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
				if (sent.code !== 0) throw new Error(`cast send exited ${String(sent.code)}: ${sent.stderr.replaceAll(config.rpcUrl, "<rpc-url>").slice(0, 200)}`);
				return parseCastTxHash(sent.stdout);
			});
			await ledger.insertEvmAnchor({ ...row, tx_hash: hash });
			let receipt: EvmReceipt | null = null;
			for (let poll = 0; receipt === null && poll < RECEIPT_POLLS; poll++) {
				if (poll > 0) await sleep(RECEIPT_POLL_MS);
				receipt = await guardChain(breaker, () => rpc.receipt(hash));
			}
			if (receipt === null) result.pending += 1;
			else {
				await mined(row, hash, receipt.blockNumber);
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
}

export interface EvmVerifyDeps {
	config: EvmAnchorConfig;
	breaker: PlaneBreaker;
	rpc: () => EvmRpc;
	readRow(hourStartMs: number): Promise<EvmAnchorRow | null>;
	listHourLeaves(hourStartMs: number): Promise<readonly { event_id: string; hash: string }[]>;
	nowMs: number;
	anchorLagMs: number;
	maxLeaves: number;
}

/** Chain B's verdict on one event of one hour. Never throws. */
export async function verifyEvmAnchor(deps: EvmVerifyDeps, hour: number | null, eventId: string, eventHash: string): Promise<EvmChainEvidence> {
	const { config, nowMs } = deps;
	const evidence: EvmChainEvidence = { status: "unverified", network: config.network, chain_id: config.chainId, tx_hash: null, block_number: null, signer: null, anchored_root: null, count: null, reasons: [] };
	const result = (status: CheckpointVerifyStatus, ...reasons: string[]): EvmChainEvidence => ({ ...evidence, status, reasons });
	const { genesisHash } = config;
	// Fixed text: the detail names configuration and belongs in the boot warnings, not in a tool reply.
	if (config.problem !== null || genesisHash === null) return result("unverified", "chain B is not usable: its configuration was refused (the server's boot warnings say why)");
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
		return result("unverified", `the chain could not be read: ${describe(cause)}`);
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
	return findings.length > 0 ? result("mismatch", ...findings) : result("anchored");
}
