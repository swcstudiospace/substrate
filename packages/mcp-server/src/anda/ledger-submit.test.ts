import { describe, expect, test } from "bun:test";
import { AMOUNT_ONE_LAMPORT, parseSignature, RpcUrlError, type Runner, type RunResult, SOLANA_CLI_DEFAULT } from "@substrate/ledger";
import { decideAndLedger, type DecisionInput, type LedgerDeps, type LedgerLink } from "./ledger-decision.ts";
import {
	DECISION_MEMO_RE,
	makeDecisionSubmitter,
	parseSubmitMode,
	SubmitConfigError,
	type SubmitMode,
	SubmitTimeoutError,
} from "./ledger-submit.ts";

const NOW_MS = Date.UTC(2026, 0, 1, 12, 0, 0);
const DEVNET_URL = "https://api.devnet.solana.com";
const MAINNET_URL = "https://api.mainnet-beta.solana.com";
/** Operator values as config.solana carries them; the path is never opened (the Runner is faked). */
const KEYPAIR = "/nonexistent/ledger-devnet-test.json";
const PUBKEY = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const SIG = `${"5".repeat(87)}k`;

const decision: DecisionInput = { space: "space-a", subject: "subject-x", score: 0.9, threshold: 0.5, payload: "payload text" };

interface FakeCli {
	runner: Runner;
	calls: string[][];
	/** `solana transfer` invocations: the per-decision sends. */
	transfers(): string[][];
	/** `solana-keygen pubkey` invocations: the one-time signer precheck. */
	keygens(): string[][];
}

/** A fake Runner that answers like the CLI, or (`hang`) never answers. `pubkey` is what solana-keygen prints. */
function fakeCli(options: { hang?: boolean; pubkey?: string; keygenCode?: number } = {}): FakeCli {
	const calls: string[][] = [];
	const runner: Runner = (argv) => {
		calls.push([...argv]);
		if (options.hang === true) return Promise.withResolvers<RunResult>().promise;
		if (argv[1] === "pubkey") {
			return Promise.resolve({ code: options.keygenCode ?? 0, stdout: `${options.pubkey ?? PUBKEY}\n`, stderr: "" });
		}
		return Promise.resolve({ code: 0, stdout: JSON.stringify({ signature: SIG }), stderr: "" });
	};
	return {
		runner,
		calls,
		transfers: () => calls.filter((argv) => argv[1] === "transfer"),
		keygens: () => calls.filter((argv) => argv[1] === "pubkey"),
	};
}

function harness(submit: (memo: string) => Promise<string>): { deps: LedgerDeps; links: LedgerLink[] } {
	const links: LedgerLink[] = [];
	const deps: LedgerDeps = {
		rpcUrl: DEVNET_URL,
		now: () => NOW_MS,
		seen: async () => null,
		submit,
		record: async (link) => {
			links.push(link);
		},
	};
	return { deps, links };
}

function submitterFor(mode: SubmitMode, cli: FakeCli, timeoutMs = 1000) {
	return makeDecisionSubmitter({
		mode,
		rpcUrl: DEVNET_URL,
		cli: SOLANA_CLI_DEFAULT,
		keypairPath: KEYPAIR,
		pubkey: PUBKEY,
		timeoutMs,
		runner: cli.runner,
	});
}

describe("makeDecisionSubmitter devnet gate", () => {
	test("(a) a mainnet URL throws RpcUrlError at construction in every mode, with no runner call", () => {
		const cli = fakeCli();
		for (const mode of ["off", "shadow", "enforce"] as const) {
			expect(() =>
				makeDecisionSubmitter({
					mode,
					rpcUrl: MAINNET_URL,
					cli: SOLANA_CLI_DEFAULT,
					keypairPath: KEYPAIR,
					pubkey: PUBKEY,
					timeoutMs: 1000,
					runner: cli.runner,
				}),
			).toThrow(RpcUrlError);
		}
		expect(cli.calls).toEqual([]);
	});
});

describe("makeDecisionSubmitter modes", () => {
	test("(b) mode off makes zero runner calls and settles with the pre-change outcome", async () => {
		const cli = fakeCli();
		const { deps, links } = harness(submitterFor("off", cli));
		const outcome = await decideAndLedger(decision, deps);
		expect(cli.calls).toEqual([]);
		expect(outcome.state).toBe("ledger-failed");
		expect(outcome.reason).toBe("anda ledger submit is off: nothing is sent");
		expect(links).toHaveLength(1);
		expect(links[0]?.txRef).toBeNull();
	});

	test("(c) mode shadow makes zero runner calls and records the decision with its memo", async () => {
		const cli = fakeCli();
		const { deps, links } = harness(submitterFor("shadow", cli));
		const outcome = await decideAndLedger(decision, deps);
		expect(cli.calls).toEqual([]);
		expect(outcome.state).toBe("ledger-failed");
		expect(outcome.reason).toBe("anda ledger submit shadow: the decision records; the devnet send does not run in shadow");
		expect(links).toHaveLength(1);
		expect(links[0]?.txRef).toBeNull();
		expect(links[0]?.memo).toBe(outcome.memo);
	});

	test("(d) mode enforce sends exactly one transfer carrying the decision memo, and returns its parsed signature", async () => {
		const cli = fakeCli();
		const { deps, links } = harness(submitterFor("enforce", cli));
		const outcome = await decideAndLedger(decision, deps);

		expect(outcome.state).toBe("ledgered");
		expect(cli.transfers()).toHaveLength(1);
		const [argv] = cli.transfers();
		const memoAt = argv?.indexOf("--with-memo") ?? -1;
		expect(memoAt).toBeGreaterThan(-1);
		const memo = argv?.[memoAt + 1] ?? "";
		expect(DECISION_MEMO_RE.test(memo)).toBe(true);
		expect(memo).toBe(outcome.memo ?? "");
		expect(argv?.[3]).toBe(AMOUNT_ONE_LAMPORT);
		expect(argv?.[2]).toBe(PUBKEY);
		expect(outcome.txRef).toBe(parseSignature(JSON.stringify({ signature: SIG })));
		expect(links[0]?.txRef).toBe(SIG);
	});

	test("(d) the signer precheck runs once per submitter, not per decision", async () => {
		const cli = fakeCli();
		const submit = submitterFor("enforce", cli);
		const first = await decideAndLedger(decision, harness(submit).deps);
		const second = await decideAndLedger({ ...decision, subject: "subject-y" }, harness(submit).deps);
		expect(first.state).toBe("ledgered");
		expect(second.state).toBe("ledgered");
		expect(cli.keygens()).toHaveLength(1);
		expect(cli.transfers()).toHaveLength(2);
	});

	test("a transient signer precheck failure is not cached: the next submit retries the check", async () => {
		let keygenCalls = 0;
		const runner: Runner = (argv) => {
			if (argv[1] === "pubkey") {
				keygenCalls += 1;
				if (keygenCalls === 1) return Promise.resolve({ code: 1, stdout: "", stderr: "" });
				return Promise.resolve({ code: 0, stdout: `${PUBKEY}\n`, stderr: "" });
			}
			return Promise.resolve({ code: 0, stdout: JSON.stringify({ signature: SIG }), stderr: "" });
		};
		const submit = makeDecisionSubmitter({ mode: "enforce", rpcUrl: DEVNET_URL, cli: SOLANA_CLI_DEFAULT, keypairPath: KEYPAIR, pubkey: PUBKEY, timeoutMs: 1000, runner });
		await expect(submit(`anda:v1:${"a".repeat(64)}`)).rejects.toThrow("solana-keygen pubkey exited 1");
		await expect(submit(`anda:v1:${"b".repeat(64)}`)).resolves.toBe(parseSignature(JSON.stringify({ signature: SIG })));
		expect(keygenCalls).toBe(2);
	});

	test("a signer precheck whose pubkey does not match the configured pubkey refuses every send", async () => {
		const cli = fakeCli({ pubkey: "1".repeat(32) });
		const { deps } = harness(submitterFor("enforce", cli));
		const outcome = await decideAndLedger(decision, deps);
		expect(outcome.state).toBe("ledger-failed");
		expect(outcome.reason).toBe("solana-keygen pubkey does not equal SOLANA_ANCHOR_PUBKEY");
		expect(cli.transfers()).toHaveLength(0);
	});

	test("(e) a hung runner settles ledger-unknown with reason outcome-unknown and nothing throws", async () => {
		const cli = fakeCli({ hang: true });
		const submit = submitterFor("enforce", cli, 5);
		await expect(submit(`anda:v1:${"a".repeat(64)}`)).rejects.toBeInstanceOf(SubmitTimeoutError);

		const { deps, links } = harness(submit);
		const outcome = await decideAndLedger(decision, deps);
		expect(outcome.state).toBe("ledger-unknown");
		expect(outcome.reason).toContain("outcome-unknown");
		expect(outcome.reason).toContain("timed out");
		expect(links[0]?.memo).toBe(outcome.memo);
		expect(links[0]?.txRef).toBeNull();
	});

	test("(f) a missing keypair path is a typed error naming only the variable, before any runner call", () => {
		const cli = fakeCli();
		expect(() =>
			makeDecisionSubmitter({
				mode: "enforce",
				rpcUrl: DEVNET_URL,
				cli: SOLANA_CLI_DEFAULT,
				keypairPath: null,
				pubkey: PUBKEY,
				timeoutMs: 1000,
				runner: cli.runner,
			}),
		).toThrow(new SubmitConfigError("SOLANA_ANCHOR_KEYPAIR is not set"));
		expect(cli.calls).toEqual([]);
	});

	test("a missing pubkey is a typed error naming only the variable; off and shadow accept the same nulls", () => {
		const cli = fakeCli();
		const base = { rpcUrl: DEVNET_URL, cli: SOLANA_CLI_DEFAULT, keypairPath: KEYPAIR, pubkey: null, timeoutMs: 1000, runner: cli.runner };
		expect(() => makeDecisionSubmitter({ ...base, mode: "enforce" })).toThrow(new SubmitConfigError("SOLANA_ANCHOR_PUBKEY is not set"));
		expect(() => makeDecisionSubmitter({ ...base, mode: "off" })).not.toThrow();
		expect(() => makeDecisionSubmitter({ ...base, mode: "shadow" })).not.toThrow();
		expect(cli.calls).toEqual([]);
	});

	test("the mode flag parses case- and space-insensitively and anything else is off", () => {
		expect(parseSubmitMode(" Enforce ")).toBe("enforce");
		expect(parseSubmitMode("SHADOW")).toBe("shadow");
		expect(parseSubmitMode("on")).toBe("off");
		expect(parseSubmitMode(undefined)).toBe("off");
	});
});
