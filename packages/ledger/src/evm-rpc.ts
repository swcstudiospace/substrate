/**
 * Chain B of the two-chain anchor: an EVM testnet. Reads are plain fetch JSON-RPC with a per-call timeout; the one write is a
 * 0-value self-transaction carrying the anchor memo as calldata, signed by Foundry's `cast` from a keystore whose path and
 * password-file path are the only things passed (nothing here opens either). Every response is shape-checked, but nothing is
 * proven: no signature recovery or inclusion proof, so a read is only as honest as the configured endpoint. No error message
 * carries the URL or a response body.
 */

import { isAbsolute } from "node:path";
import { parseMemo } from "./memo.ts";

export const EVM_NETWORKS = {
	/** Polygon Amoy. */
	amoy: { chainId: 80002, rpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com", genesisHash: "0x7202b2b53c5a0836e773e319d18922cc756dd67432f9a1f65352b61f4406c697" },
	sepolia: { chainId: 11155111, rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com", genesisHash: "0x25a5cc106eea7138acab33231d7160d69cb777ee0c2c553fcddf5138993e6dd9" },
	/**
	 * Polyhedra EXPchain testnet. No genesis hash is pinned: the operator supplies it, from a source other than the RPC
	 * endpoint. A hash read from that endpoint only detects a later reset, not an endpoint serving its own chain.
	 * `SUBSTRATE_EVM_ANCHOR=auto` pins the endpoint's block 0 only once the network's explorer reports the same hash.
	 */
	expchain: { chainId: 18880, rpcUrl: "https://expchain.polyhedra.network/rpc0-testnet", genesisHash: null },
} as const;
export type EvmNetwork = keyof typeof EVM_NETWORKS;

export const CAST_DEFAULT = "/root/.foundry/bin/cast";

/** Chain ids that are never anchored to or read from, whatever the config says. */
export const EVM_MAINNET_CHAIN_IDS: ReadonlySet<number> = new Set([1, 10, 25, 56, 100, 137, 250, 324, 1101, 5000, 8453, 42161, 42220, 43114, 59144, 81457, 534352]);

const HASH_RE = /^0x[0-9a-f]{64}$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const QUANTITY_RE = /^0x[0-9a-f]+$/i;

export class EvmRpcError extends Error {
	override name = "EvmRpcError";
}

export function isEvmAddress(value: string): boolean {
	return ADDRESS_RE.test(value.toLowerCase());
}

export function isEvmHash(value: string): boolean {
	return HASH_RE.test(value.toLowerCase());
}

/**
 * Refuses an RPC URL that is not https (plain http only to loopback), carries userinfo, a query or a fragment, or names
 * mainnet. Never echoes the URL.
 */
export function assertEvmRpcUrl(url: string): void {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new EvmRpcError("RPC URL is not a valid absolute URL");
	}
	const loopback = /^(localhost|\[::1\]|127(\.\d+){3})$/.test(parsed.hostname);
	// Chain B verdicts rest on these replies, so they never cross a network in the clear.
	if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) throw new EvmRpcError("RPC URL scheme is not https (http is allowed to loopback only)");
	if (parsed.username !== "" || parsed.password !== "" || /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(url)) throw new EvmRpcError("RPC URL must not carry userinfo");
	if (url.includes("?") || url.includes("#")) throw new EvmRpcError("RPC URL must not carry a query or a fragment");
	if (/mainnet/i.test(parsed.hostname)) throw new EvmRpcError("RPC host names a mainnet; chain B is testnet only");
}

export interface EvmTransaction {
	/** Lowercase. */
	from: string;
	/** Lowercase; null for a contract creation. */
	to: string | null;
	/** Lowercase hex calldata. */
	input: string;
	zeroValue: boolean;
	nonce: number;
	/** Null while pending. */
	blockNumber: number | null;
}

export interface EvmReceipt {
	succeeded: boolean;
	blockNumber: number;
}

export interface EvmRpc {
	chainId(): Promise<number>;
	genesisHash(): Promise<string>;
	blockNumber(): Promise<number>;
	transaction(hash: string): Promise<EvmTransaction | null>;
	receipt(hash: string): Promise<EvmReceipt | null>;
	transactionCount(address: string, tag: "latest" | "pending"): Promise<number>;
	/** The block's transactions with their hashes; throws when the node does not have the block. */
	blockTransactions(blockNumber: number): Promise<Array<EvmTransaction & { hash: string }>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function quantity(value: unknown, what: string): number {
	const n = typeof value === "string" && QUANTITY_RE.test(value) ? Number(value) : Number.NaN;
	if (!Number.isSafeInteger(n)) throw new EvmRpcError(`${what} is not a quantity`);
	return n;
}

function text(value: unknown, pattern: RegExp, what: string): string {
	const lower = typeof value === "string" ? value.toLowerCase() : "";
	if (!pattern.test(lower)) throw new EvmRpcError(`${what} is malformed`);
	return lower;
}

function parseTransaction(value: unknown): EvmTransaction {
	if (!isRecord(value)) throw new EvmRpcError("transaction is malformed");
	return {
		from: text(value.from, ADDRESS_RE, "transaction sender"),
		to: value.to === null ? null : text(value.to, ADDRESS_RE, "transaction recipient"),
		input: text(value.input, /^0x[0-9a-f]*$/, "transaction input"),
		// Wei routinely exceeds 2^53, so the value is compared as text and never converted to a number.
		zeroValue: /^0x0+$/i.test(text(value.value, QUANTITY_RE, "transaction value")),
		nonce: quantity(value.nonce, "transaction nonce"),
		blockNumber: value.blockNumber === null || value.blockNumber === undefined ? null : quantity(value.blockNumber, "transaction block"),
	};
}

export function createEvmRpc({ url, timeoutMs, fetchImpl = fetch }: { url: string; timeoutMs: number; fetchImpl?: typeof fetch }): EvmRpc {
	assertEvmRpcUrl(url);
	let nextId = 1;
	async function call(method: string, params: unknown[]): Promise<unknown> {
		let body: unknown;
		try {
			const response = await fetchImpl(url, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
				redirect: "error",
				signal: AbortSignal.timeout(timeoutMs),
			});
			if (!response.ok) throw new EvmRpcError(`${method} answered HTTP ${response.status}`);
			body = await response.json();
		} catch (cause) {
			if (cause instanceof EvmRpcError) throw cause;
			throw new EvmRpcError(`${method} failed: ${cause instanceof Error ? cause.name : "transport error"}`);
		}
		if (!isRecord(body) || (!("result" in body) && !body.error)) throw new EvmRpcError(`${method} returned a malformed reply`);
		if (body.error) throw new EvmRpcError(`${method} rpc error ${isRecord(body.error) ? String(Number(body.error.code)) : ""}`);
		return body.result;
	}
	const block = async (tag: string, full: boolean): Promise<Record<string, unknown> | null> => {
		const result = await call("eth_getBlockByNumber", [tag, full]);
		if (result === null) return null;
		if (!isRecord(result)) throw new EvmRpcError("block is malformed");
		return result;
	};
	return {
		chainId: async () => quantity(await call("eth_chainId", []), "chain id"),
		genesisHash: async () => text((await block("0x0", false))?.hash, HASH_RE, "genesis hash"),
		blockNumber: async () => quantity(await call("eth_blockNumber", []), "block number"),
		transaction: async (hash) => {
			const result = await call("eth_getTransactionByHash", [hash]);
			return result === null ? null : parseTransaction(result);
		},
		receipt: async (hash) => {
			const result = await call("eth_getTransactionReceipt", [hash]);
			if (result === null) return null;
			if (!isRecord(result)) throw new EvmRpcError("receipt is malformed");
			return { succeeded: quantity(result.status, "receipt status") === 1, blockNumber: quantity(result.blockNumber, "receipt block") };
		},
		transactionCount: async (address, tag) => quantity(await call("eth_getTransactionCount", [address, tag]), "transaction count"),
		blockTransactions: async (blockNumber) => {
			const found = await block(`0x${blockNumber.toString(16)}`, true);
			// Never "no transactions": a scan must not move past a block it could not read.
			if (found === null) throw new EvmRpcError("block is not available");
			if (!Array.isArray(found.transactions)) throw new EvmRpcError("block transactions are malformed");
			return found.transactions.map((tx: unknown) => ({ ...parseTransaction(tx), hash: text(isRecord(tx) ? tx.hash : null, HASH_RE, "transaction hash") }));
		},
	};
}

/**
 * The gate every read and send goes through: the endpoint must be the expected testnet. A mainnet chain id, another chain id or
 * another genesis (a reset) throws.
 */
export async function assertEvmChain(rpc: Pick<EvmRpc, "chainId" | "genesisHash">, expected: { chainId: number; genesisHash: string }): Promise<void> {
	const chainId = await rpc.chainId();
	if (EVM_MAINNET_CHAIN_IDS.has(chainId)) throw new EvmRpcError(`chain id ${chainId} is a mainnet; refused`);
	if (chainId !== expected.chainId) throw new EvmRpcError(`chain id ${chainId} is not the expected ${expected.chainId}`);
	if ((await rpc.genesisHash()) !== expected.genesisHash.toLowerCase()) throw new EvmRpcError("genesis hash is not the expected one (wrong or reset chain)");
}

export function memoToCalldata(memo: string): string {
	return `0x${Buffer.from(memo, "utf8").toString("hex")}`;
}

export function calldataToMemo(input: string): string {
	return Buffer.from(input.slice(2), "hex").toString("utf8");
}

export interface CastSigner {
	cast: string;
	keystorePath: string;
	passwordFile: string;
}

function signerArgs({ cast, keystorePath, passwordFile }: CastSigner): string[] {
	if (!isAbsolute(cast)) throw new Error("cast path must be absolute");
	if (!isAbsolute(keystorePath) || !isAbsolute(passwordFile)) throw new Error("keystore and password-file paths must be absolute");
	return ["--keystore", keystorePath, "--password-file", passwordFile];
}

export function castAddressArgv(signer: CastSigner): string[] {
	const keys = signerArgs(signer);
	return [signer.cast, "wallet", "address", ...keys];
}

/** argv for the 0-value self-transaction. `--async` prints the transaction hash without waiting for a receipt. */
export function castSendArgv(input: CastSigner & { address: string; memo: string; rpcUrl: string; chainId: number; nonce: number }): string[] {
	const keys = signerArgs(input);
	if (!isEvmAddress(input.address)) throw new Error("castSendArgv: address is not an EVM address");
	if (parseMemo(input.memo) === null) throw new Error("castSendArgv: memo is not a v1 or v2 anchor memo");
	if (EVM_MAINNET_CHAIN_IDS.has(input.chainId)) throw new Error("castSendArgv: mainnet chain id refused");
	assertEvmRpcUrl(input.rpcUrl);
	return [
		input.cast,
		"send",
		input.address,
		memoToCalldata(input.memo),
		"--value",
		"0",
		"--nonce",
		String(input.nonce),
		"--chain",
		String(input.chainId),
		"--rpc-url",
		input.rpcUrl,
		...keys,
		"--async",
	];
}

/** The transaction hash `cast send --async` prints. The output is not quoted in the error. */
export function parseCastTxHash(stdout: string): string {
	const hash = stdout.trim().replace(/^"|"$/g, "").toLowerCase();
	if (!HASH_RE.test(hash)) throw new Error("cast output is not a transaction hash");
	return hash;
}
