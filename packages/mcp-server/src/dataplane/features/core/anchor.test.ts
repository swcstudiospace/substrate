import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { loadConfig } from "../../../config.ts";
import type { FeatureDeps } from "../../engine/types.ts";
import { anchorModules, solanaAnchorPort, type AnchorPort } from "./anchor.ts";
import { actor, clock, ledgerEvent, omp, operator } from "./test-support.ts";

const DIGEST = "e".repeat(64);
const KEY = `${DIGEST}|devnet`;

/** A chain that holds what was sent but has no slot for it yet. */
function setup() {
	const time = clock();
	const calls = { sends: 0, searches: 0 };
	const memos = new Map<string, string>();
	const port: AnchorPort = {
		unavailable: async () => null,
		find: async (memo) => {
			calls.searches += 1;
			return memos.get(memo) ?? null;
		},
		send: async (memo) => {
			calls.sends += 1;
			memos.set(memo, "signature-1");
			return "signature-1";
		},
		slot: async () => null,
	};
	const harness = testHarness(
		anchorModules(() => port),
		{ now: time.now, ledger: [ledgerEvent({ payload: { action: "session.checkpoint", ckpt_id: "ckpt-1", manifest_sha256: DIGEST } })] },
	);
	return { harness, time, calls };
}

const enqueue = { checkpointId: "ckpt-1", manifestDigest: DIGEST };

test("Given a signature seen without a slot, When retried, Then the chain is searched before a second submit.", async () => {
	const { harness, time, calls } = setup();
	await harness.create(omp, "CF-CORE-05", enqueue);
	await harness.act(operator, "CF-CORE-05", KEY, "submit", {});
	expect((await harness.features.get("CF-CORE-05", KEY))?.state).toBe("deferred");
	time.advance(7200);
	const searched = calls.searches;
	const retried = await harness.act(operator, "CF-CORE-05", KEY, "retry", {});
	expect(retried.ok).toBe(false);
	expect(calls.searches).toBeGreaterThan(searched);
	expect(calls.sends).toBe(1);
});

test("Given two workers drain the queue, When claiming, Then each digest is submitted once.", async () => {
	const { harness, calls } = setup();
	await harness.create(omp, "CF-CORE-05", enqueue);
	await Promise.all([harness.act(operator, "CF-CORE-05", KEY, "submit", {}), harness.act(actor("omp", true), "CF-CORE-05", KEY, "submit", {})]);
	expect(calls.sends).toBe(1);
});

test("a memo of a failed transaction is not found, so the digest is submitted again", async () => {
	const rpc = { addressMemos: async () => [{ signature: "failed", memo: "m", err: { InstructionError: 0 } }] };
	const config = { ...loadConfig({}), solana: { ...loadConfig({}).solana, pubkey: "signer", keypairPath: "/dev/null" } };
	const port = solanaAnchorPort(() => rpc as never)({ config } as FeatureDeps);
	expect(await port.find("m")).toBeNull();
});
