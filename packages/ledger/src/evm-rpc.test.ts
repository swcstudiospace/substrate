import { describe, expect, test } from "bun:test";
import { formatMemo } from "./memo.ts";
import { HOUR_MS } from "./period.ts";
import { assertEvmChain, assertEvmRpcUrl, calldataToMemo, castSendArgv, createEvmRpc, memoToCalldata } from "./evm-rpc.ts";

const GENESIS = `0x${"a".repeat(64)}`;
const MEMO = formatMemo({ periodStartMs: HOUR_MS, rootHex: "b".repeat(64), count: 2 });

const chain = (chainId: number, genesis = GENESIS) => ({ chainId: async () => chainId, genesisHash: async () => genesis });

describe("evm chain gate", () => {
	test("mainnet, another chain id and another genesis are refused", async () => {
		const expected = { chainId: 80002, genesisHash: GENESIS };
		await expect(assertEvmChain(chain(137), expected)).rejects.toThrow("mainnet");
		await expect(assertEvmChain(chain(1), { ...expected, chainId: 1 })).rejects.toThrow("mainnet");
		await expect(assertEvmChain(chain(11155111), expected)).rejects.toThrow("not the expected");
		await expect(assertEvmChain(chain(80002, `0x${"c".repeat(64)}`), expected)).rejects.toThrow("genesis");
		await expect(assertEvmChain(chain(80002), expected)).resolves.toBeUndefined();
	});

	test("URLs with credentials, a query or a mainnet host are refused without being echoed", () => {
		for (const url of ["https://user:pw@rpc.example.test", "https://rpc.example.test/?apikey=sekret", "https://polygon-mainnet.example.test", "ftp://rpc.example.test", "http://rpc.example.test", "http://127.0.0.1.example.test"]) {
			expect(() => assertEvmRpcUrl(url)).toThrow();
		}
		try {
			assertEvmRpcUrl("https://user:sekret@rpc.example.test");
		} catch (cause) {
			expect(String(cause)).not.toContain("sekret");
		}
	});

	test("plain http is accepted to loopback only", () => {
		for (const url of ["http://localhost:8545", "http://127.0.0.1:8545", "http://[::1]:8545"]) expect(() => assertEvmRpcUrl(url)).not.toThrow();
	});

	test("a value above 2^53 wei parses as non-zero, and a missing block is an error, not an empty one", async () => {
		const address = `0x${"1".repeat(40)}`;
		const wire = { from: address, to: address, input: "0x", value: "0xde0b6b3a7640000", nonce: "0x1", blockNumber: "0x2" };
		const replying = (result: unknown) =>
			createEvmRpc({ url: "https://rpc.example.test", timeoutMs: 100, fetchImpl: Object.assign(async () => Response.json({ result }), { preconnect: fetch.preconnect }) });
		expect((await replying(wire).transaction(GENESIS))?.zeroValue).toBe(false);
		expect((await replying({ ...wire, value: "0x0" }).transaction(GENESIS))?.zeroValue).toBe(true);
		await expect(replying(null).blockTransactions(2)).rejects.toThrow("not available");
	});

	test("a transport failure names the method and never the URL", async () => {
		const rpc = createEvmRpc({
			url: "https://rpc.example.test/v2/pathkey",
			timeoutMs: 100,
			fetchImpl: (async () => {
				throw new Error("connect failed https://rpc.example.test/v2/pathkey");
			}) as unknown as typeof fetch,
		});
		const failure = await rpc.chainId().catch((cause: unknown) => String(cause));
		expect(failure).toContain("eth_chainId");
		expect(failure).not.toContain("pathkey");
	});
});

describe("cast send argv", () => {
	const input = { cast: "/opt/foundry/cast", keystorePath: "/k/keystore", passwordFile: "/k/pw", address: `0x${"1".repeat(40)}`, memo: MEMO, rpcUrl: "https://rpc.example.test", chainId: 80002, nonce: 3 };

	test("is a 0-value self-transaction carrying the memo, keys by path only", () => {
		const argv = castSendArgv(input);
		expect(argv.slice(0, 4)).toEqual([input.cast, "send", input.address, memoToCalldata(MEMO)]);
		expect(argv[argv.indexOf("--value") + 1]).toBe("0");
		expect(argv[argv.indexOf("--password-file") + 1]).toBe("/k/pw");
		expect(argv).not.toContain("--private-key");
		expect(calldataToMemo(memoToCalldata(MEMO))).toBe(MEMO);
	});

	test("refuses a relative cast path, a mainnet chain id and a non-memo", () => {
		expect(() => castSendArgv({ ...input, cast: "cast" })).toThrow();
		expect(() => castSendArgv({ ...input, chainId: 137 })).toThrow();
		expect(() => castSendArgv({ ...input, memo: "hello" })).toThrow();
	});
});
