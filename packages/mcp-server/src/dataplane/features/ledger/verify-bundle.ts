/**
 * The offline verifier of a CF-LEDGER-13 proof bundle. It reads only the bundle and, when given one, a public RPC: it
 * needs no server, no ledger and no credential.
 */
import { type Rpc, parseMemo, verifyMerkleProofAgainstCommitment } from "@substrate/ledger";
import { canonicalJson, eventHash, sha256Hex } from "../../../event.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { CallInclusionProof, ProofBundle } from "../../catalogue/ledger.ts";
import { captureOf } from "../../receipts.ts";

export interface ChainEntry {
	id: string;
	hash: string;
	prev: string | null;
	/** The entry is a tool receipt, so the bundle must carry it. */
	receipt: boolean;
}

export interface Bundle extends ProofBundle {
	sessionId: string;
	/** The session chain, digests only, in chain order. */
	chain: ChainEntry[];
	/** The chain's last hash and length, committed by the digest. */
	tip: string;
	count: number;
	/** The receipt events: their payloads are digests and names, and their hashes are recomputed. */
	events: SubstrateEvent[];
	proofs: CallInclusionProof[];
	/** The memo of each proven hour, with the transaction that carries it. */
	memos: Array<{ periodStartMs: number; memo: string; tx: string }>;
}

export const bundleDigestOf = (sessionId: string, chain: readonly ChainEntry[]): string =>
	sha256Hex(canonicalJson([sessionId, chain.length, chain.at(-1)?.hash ?? "", chain.filter((entry) => entry.receipt).map((entry) => entry.hash)]));

export interface BundleVerdict {
	ok: boolean;
	problems: string[];
	/** `checked`: every memo was read from the chain. `recorded`: verified against the memos the bundle records. */
	chain: "checked" | "recorded";
}

/**
 * `signers` is the verifier's own list of anchor signer public keys and `expectedDigest` the bundle digest it was given
 * independently of the bundle, never the bundle's: a bundle's own commitments can be recomputed after removing from it.
 * Without an RPC the memos are only what the bundle records, which the verdict says.
 */
export async function verifyBundle(bundle: Bundle, signers: readonly string[], expectedDigest: string, rpc: Pick<Rpc, "transactionMemo"> | null = null): Promise<BundleVerdict> {
	const problems: string[] = [];
	if (signers.length === 0) problems.push("no trusted anchor signer is given");
	if (bundle.chain[0]?.prev !== null) problems.push("the chain does not start at the session's first event");
	if (bundle.chain.length !== bundle.count || bundle.chain.at(-1)?.hash !== bundle.tip) problems.push("the chain does not end at its committed tip");
	if (bundleDigestOf(bundle.sessionId, bundle.chain) !== bundle.bundleDigest) problems.push("the bundle digest does not match its chain");
	if (bundle.bundleDigest !== expectedDigest) problems.push("the bundle digest is not the expected one");
	bundle.chain.forEach((entry, i) => {
		if (i > 0 && entry.prev !== bundle.chain[i - 1]?.hash) problems.push(`the chain breaks before ${entry.id}`);
	});
	const events = new Map(bundle.events.map((event) => [event.id, event]));
	const receipts = new Map(bundle.receipts.map((receipt) => [receipt.eventId, receipt]));
	const proofs = new Map(bundle.proofs.map((proof) => [proof.eventId, proof]));
	const receiptEntries = bundle.chain.filter((candidate) => candidate.receipt);
	if (receiptEntries.length === 0 || bundle.receipts.length !== receiptEntries.length) problems.push("the receipts are not those of the chain");
	for (const entry of receiptEntries) {
		const event = events.get(entry.id);
		const receipt = receipts.get(entry.id);
		const capture = event === undefined ? null : captureOf(event);
		if (event === undefined || receipt === undefined || capture === null) {
			problems.push(`the receipt of ${entry.id} is missing`);
			continue;
		}
		const { hash, ...body } = event;
		if (hash !== entry.hash || eventHash(body) !== hash) problems.push(`the event ${entry.id} does not give its hash`);
		if (event.prev !== entry.prev) problems.push(`the chain does not link ${entry.id} as its event does`);
		if (receipt.hash !== hash || receipt.tool !== capture.tool || receipt.argsDigest !== capture.args_digest || receipt.toolCallId !== capture.call_id) {
			problems.push(`the receipt of ${entry.id} differs from its event`);
		}
		const proof = proofs.get(entry.id);
		if (proof === undefined) {
			problems.push(`the receipt of ${entry.id} has no proof`);
			continue;
		}
		const recorded = bundle.memos.find((memo) => memo.periodStartMs === proof.periodStartMs);
		const memo = recorded === undefined ? null : parseMemo(recorded.memo);
		if (memo === null || memo.periodStartMs !== proof.periodStartMs || !verifyMerkleProofAgainstCommitment(hash, proof, { rootHex: memo.rootHex, count: memo.count })) {
			problems.push(`the proof of ${entry.id} does not reach its hour's memo`);
		}
	}
	let chain: BundleVerdict["chain"] = rpc === null || bundle.memos.length === 0 ? "recorded" : "checked";
	if (rpc !== null) {
		for (const recorded of bundle.memos) {
			try {
				const seen = await rpc.transactionMemo(recorded.tx, "confirmed");
				if (seen === null) problems.push(`the chain does not know the transaction ${recorded.tx}`);
				else if (seen.err !== null || seen.memo !== recorded.memo) problems.push(`the on-chain memo of ${recorded.tx} differs`);
				else if (!seen.payerSigned || seen.payer === null || !signers.includes(seen.payer)) problems.push(`the transaction ${recorded.tx} was not signed by a trusted anchor signer`);
			} catch {
				chain = "recorded";
			}
		}
	}
	return { ok: problems.length === 0, problems, chain };
}
