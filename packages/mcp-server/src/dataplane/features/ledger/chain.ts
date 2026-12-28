/**
 * Memo transactions on the anchor chain (Solana devnet) for what the hourly job does not send: supplement and subroot roots.
 * A memo is looked up before it is sent, so two jobs or a retry after a lost reply leave one transaction.
 */
import { AMOUNT_ZERO, createRpc, parseSignature, type Rpc, transferMemoArgv } from "@substrate/ledger";
import type { FeatureDeps } from "../../engine/types.ts";
import type { LedgerPorts } from "./common.ts";

export function anchorRpc(ports: LedgerPorts, deps: FeatureDeps): Rpc {
	const solana = deps.config.solana;
	if (solana.problem !== null) throw new Error(solana.problem);
	return createRpc({ url: solana.rpcUrl, timeoutMs: 8_000, attempts: 2, backoffMs: 500, fetchImpl: ports.fetch });
}

export function memoSender(ports: LedgerPorts): (deps: FeatureDeps, memo: string) => Promise<string> {
	const inflight = new Map<string, Promise<string>>();
	const send = async (deps: FeatureDeps, memo: string): Promise<string> => {
		const { keypairPath, pubkey, cli, rpcUrl } = deps.config.solana;
		if (keypairPath === null || pubkey === null) throw new Error("this server has no anchor keypair (SOLANA_ANCHOR_KEYPAIR and SOLANA_ANCHOR_PUBKEY)");
		const rpc = anchorRpc(ports, deps);
		const earlier = (await rpc.addressMemos(pubkey, 100, undefined, "confirmed")).find((entry) => entry.memo === memo && entry.err === null);
		if (earlier !== undefined) return earlier.signature;
		const argv = transferMemoArgv({ cli, pubkey, memo, rpcUrl, keypairPath, amountSol: AMOUNT_ZERO, memoValid: (text) => text === memo });
		const run = await ports.runner(argv);
		if (run.code !== 0) throw new Error(`solana transfer exited ${String(run.code)}`);
		return parseSignature(run.stdout);
	};
	return (deps, memo) => {
		let sending = inflight.get(memo);
		if (sending === undefined) {
			sending = send(deps, memo).finally(() => inflight.delete(memo));
			inflight.set(memo, sending);
		}
		return sending;
	};
}
