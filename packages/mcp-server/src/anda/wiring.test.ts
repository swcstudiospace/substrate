/**
 * Wave B wiring (docs/anda-roadmap.md): mode gates, salience, the shadow composition's evidence row,
 * formation drain and Feature B's deferred-send decisions — against a stub NexusPort and an in-memory
 * evidence store. No network, no ledger, no chain.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import type { AndaDecisionLinkRow, AndaRecallRunRow } from "../greptime.ts";
import type { DecisionEnvelope } from "./decision-events.ts";
import type { NexusPort, NexusResult, ObserveReceipt, RecallOutput } from "./port.ts";
import { ANDA_FORMATION_DEAD_FALLBACK_PATH, ANDA_FORMATION_QUEUE_FALLBACK_PATH, ANDA_SALIENCE_FALLBACK_PATH, AndaWiring, formationDeadLetterPath, formationQueueJournalPath, salienceFromReceipt, salienceJournalPath, type AndaEvidenceStore, type AndaWiringDeps } from "./wiring.ts";

function stubPort(overrides: Partial<{ observe: (text: string) => ObserveReceipt; recallHits: RecallOutput["hits"] }> = {}): NexusPort & { observed: string[] } {
	const observed: string[] = [];
	const port: NexusPort & { observed: string[] } = {
		observed,
		configured: true,
		health: async () => ({ ok: true, value: { version: "stub", spaces: 1, latencyMs: 1 } }),
		executeKip: async () => ({ ok: false, reason: "bad-response" }),
		observe: async (input) => {
			observed.push(input.idempotencyKey);
			const receipt = overrides.observe?.(input.text) ?? { receiptId: `r:${input.idempotencyKey}`, formed: 1 };
			return { ok: true, value: receipt } as NexusResult<ObserveReceipt>;
		},
		recall: async () => ({ ok: true, value: { hits: overrides.recallHits ?? [], briefing: null } }) as NexusResult<RecallOutput>,
		revise: async () => ({ ok: true, value: { revised: true } }),
		forget: async () => ({ ok: true, value: { forgotten: false, dryRun: true } }),
		probe: async () => ({ ok: true, value: { known: false } }),
		attention: async () => ({ ok: true, value: [] }),
		maintain: async () => ({ ok: false, reason: "unavailable" }),
		exportDigest: async () => ({ ok: true, value: { digest: "", bytes: 0 } }),
		exactRead: async () => ({ ok: false, reason: "not-configured" }),
	};
	return port;
}

function memoryStore(): AndaEvidenceStore & { links: AndaDecisionLinkRow[]; runs: AndaRecallRunRow[] } {
	const links: AndaDecisionLinkRow[] = [];
	const runs: AndaRecallRunRow[] = [];
	return {
		links,
		runs,
		andaDecisionLink: async (key) => links.find((row) => row.idempotency_key === key) ?? null,
		insertAndaDecisionLink: async (row) => {
			links.push(row);
		},
		insertAndaRecallRun: async (row) => {
			runs.push(row);
		},
	};
}

function wiring(overrides: Partial<AndaWiringDeps> = {}) {
	const port = stubPort();
	const store = memoryStore();
	const instance = new AndaWiring({
		port,
		globalMode: "shadow",
		recallMode: "shadow",
		ledgerMode: "shadow",
		ledgerThreshold: 0.5,
		rpcUrl: "https://api.devnet.solana.com",
		store,
		now: () => 1_700_000_000_000,
		...overrides,
	});
	return { instance, port, store };
}

describe("AndaWiring mode gates", () => {
	test("modes map to the feature gates", () => {
		const { instance } = wiring();
		expect(instance.recallActive).toBe(true);
		expect(instance.recallServes).toBe(false);
		expect(instance.formationActive).toBe(true);
		expect(instance.ledgerActive).toBe(true);
		const off = new AndaWiring({
			port: stubPort(),
			globalMode: "off",
			recallMode: "off",
			ledgerMode: "off",
			ledgerThreshold: 0.5,
			rpcUrl: "https://api.devnet.solana.com",
			store: null,
		});
		expect(off.recallActive).toBe(false);
		expect(off.formationActive).toBe(false);
		expect(off.ledgerActive).toBe(false);
	});
});

describe("salienceFromReceipt", () => {
	test("formed counts map to the diminishing score", () => {
		expect(salienceFromReceipt({ receiptId: "r", formed: 0 })).toBe(0);
		expect(salienceFromReceipt({ receiptId: "r", formed: 1 })).toBe(0.5);
		expect(salienceFromReceipt({ receiptId: "r", formed: 3 })).toBe(0.75);
		expect(salienceFromReceipt({ receiptId: "r", formed: -2 })).toBe(0);
	});
});

describe("AndaWiring.composeForSearch", () => {
	const sources = {
		indexHits: [{ source: "index" as const, concept: "deploy-window", text: "Deploys happen on Fridays.", score: 0, provenance: "entry-1" }],
		hindsightHits: [{ source: "hindsight" as const, concept: "deploy-window", text: "Deploys happen on Fridays.", score: 0, provenance: "bank-a" }],
		lightragSearch: async () => [{ source: "lightrag" as const, concept: "release-train", text: "The release train leaves weekly.", score: 0.4, provenance: "doc-1" }],
	};

	test("shadow composition persists the run record with its parity row", async () => {
		const { instance, store } = wiring();
		const outcome = await instance.composeForSearch({
			query: "when do deploys happen",
			surface: "muse",
			servedConcepts: ["deploy-window"],
			sources,
		});
		expect(outcome).not.toBeNull();
		expect(outcome?.composed.hits.length).toBeGreaterThan(0);
		expect(store.runs).toHaveLength(1);
		expect(store.runs[0]?.space).toBe("sub-muse");
		expect(store.runs[0]?.parity).not.toBeNull();
		expect(typeof store.runs[0]?.latencyMs).toBe("number");
		expect(store.runs[0]?.latencyMs ?? -1).toBeGreaterThanOrEqual(0);
		const parity = JSON.parse(store.runs[0]?.parity ?? "null") as { stores: { store: string; recallAtK: number }[] } | null;
		expect(parity?.stores.map((row) => row.store).sort()).toEqual(["anda", "hindsight", "lightrag"]);
		expect(instance.stats().lastRun?.hitCount).toBe(outcome?.composed.hits.length);
	});

	test("no served concepts scores no parity, and the run still records", async () => {
		const { instance, store } = wiring();
		const outcome = await instance.composeForSearch({ query: "anything", surface: "muse", servedConcepts: [], sources });
		expect(outcome?.parity).toBeNull();
		expect(store.runs).toHaveLength(1);
		expect(store.runs[0]?.parity).toBeNull();
	});

	test("F-1/F-2: wiring forwards plane deadlines and lag into the production composition", async () => {
		const { instance } = wiring();
		const outcome = await instance.composeForSearch({
			query: "when do deploys happen",
			surface: "muse",
			servedConcepts: [],
			planeDeadlinesMs: { lightrag: 5 },
			planeLagMs: { index: 2 * 86_400_000 },
			sources: {
				indexHits: [{ source: "index" as const, concept: "deploy-window", text: "Deploys happen on Fridays.", score: 0.8, provenance: "entry-1" }],
				hindsightHits: [],
				lightragSearch: async () => new Promise<never>(() => {}),
			},
		});
		expect(outcome?.composed.planeResults).toContainEqual({ name: "lightrag", status: "timed-out" });
		expect(outcome?.composed.degradedReasons).toContain("source_timed_out:lightrag");
		expect(outcome?.composed.hits.find((hit) => hit.source === "index")?.stale).toBe(true);
	});

	test("an omitted plane deadline is unbounded: a slow-but-valid lightrag leg still answers", async () => {
		const { instance } = wiring();
		const outcome = await instance.composeForSearch({
			query: "when do deploys happen",
			surface: "muse",
			servedConcepts: [],
			sources: {
				indexHits: [],
				hindsightHits: [],
				lightragSearch: async () => {
					await new Promise<void>((resolve) => setTimeout(resolve, 25));
					return [{ source: "lightrag" as const, concept: "deploy-window", text: "Deploys happen on Fridays.", score: 0.8, provenance: "lr-1" }];
				},
			},
		});
		expect(outcome?.composed.planeResults).toContainEqual({ name: "lightrag", status: "ok" });
		expect(outcome?.composed.hits.some((hit) => hit.source === "lightrag")).toBe(true);
	});

	test("the feature off answers null and records nothing", async () => {
		const { instance, store } = wiring({ recallMode: "off" });
		expect(await instance.composeForSearch({ query: "q", surface: "muse", servedConcepts: ["x"], sources })).toBeNull();
		expect(store.runs).toHaveLength(0);
	});
});

describe("AndaWiring formation + Feature B", () => {
	test("noteWrite is null while formation is off, and queues while on", () => {
		const { instance } = wiring();
		expect(instance.noteWrite({ id: "m1", surface: "muse", text: "A fact.", accepted: true })?.status).toBe("queued");
		const off = new AndaWiring({
			port: stubPort(),
			globalMode: "off",
			recallMode: "off",
			ledgerMode: "off",
			ledgerThreshold: 0.5,
			rpcUrl: "https://api.devnet.solana.com",
			store: null,
		});
		expect(off.noteWrite({ id: "m1", surface: "muse", text: "A fact.", accepted: true })).toBeNull();
	});

	test("a drain forms the writes and records their decisions; the shadow send defers", async () => {
		const port = stubPort({ observe: (text) => ({ receiptId: "r", formed: text.includes("salient") ? 2 : 0 }) });
		const store = memoryStore();
		const instance = new AndaWiring({
			port,
			globalMode: "shadow",
			recallMode: "off",
			ledgerMode: "shadow",
			ledgerThreshold: 0.5,
			rpcUrl: "https://api.devnet.solana.com",
			store,
			now: () => 1_700_000_000_000,
		});
		instance.noteWrite({ id: "m-salient", surface: "muse", text: "A salient fact.", accepted: true });
		instance.noteWrite({ id: "m-quiet", surface: "muse", text: "A quiet reinforcement.", accepted: true });
		const { drain, decisions } = await instance.drainFormation();
		expect(drain.sent).toBe(2);
		expect(decisions).toHaveLength(2);
		const bySubject = new Map(decisions.map((decision) => [decision.idempotencyKey, decision]));
		expect(bySubject.size).toBe(2);
		const states = decisions.map((decision) => decision.state).sort();
		// formed=2 scores 2/3 >= 0.5: memo formed, send deferred in shadow -> ledger-failed with the memo recorded.
		// formed=0 scores 0 < 0.5: below-threshold, recorded with no memo.
		expect(states).toEqual(["below-threshold", "ledger-failed"]);
		expect(store.links).toHaveLength(2);
		expect(store.links.some((row) => row.memo !== null && row.tx_ref === null)).toBe(true);
		expect(store.links.some((row) => row.memo === null)).toBe(true);
		expect(instance.stats().decisions["below-threshold"]).toBe(1);
	});

	test("a replayed drain sends nothing twice and decides nothing twice", async () => {
		const port = stubPort();
		const store = memoryStore();
		const instance = new AndaWiring({
			port,
			globalMode: "enforce",
			recallMode: "off",
			ledgerMode: "enforce",
			ledgerThreshold: 0.5,
			rpcUrl: "https://api.devnet.solana.com",
			store,
			now: () => 1_700_000_000_000,
		});
		instance.noteWrite({ id: "m1", surface: "muse", text: "A fact.", accepted: true });
		const first = await instance.drainFormation();
		expect(first.drain.sent).toBe(1);
		const second = await instance.drainFormation();
		expect(second.drain.sent).toBe(0);
		expect(second.decisions).toHaveLength(0);
		expect(port.observed).toHaveLength(1);
	});

	test("the ledger off drains formation without deciding", async () => {
		const store = memoryStore();
		const instance = new AndaWiring({
			port: stubPort(),
			globalMode: "shadow",
			recallMode: "off",
			ledgerMode: "off",
			ledgerThreshold: 0.5,
			rpcUrl: "https://api.devnet.solana.com",
			store,
		});
		instance.noteWrite({ id: "m1", surface: "muse", text: "A fact.", accepted: true });
		const { drain, decisions } = await instance.drainFormation();
		expect(drain.sent).toBe(1);
		expect(decisions).toHaveLength(0);
		expect(store.links).toHaveLength(0);
	});
});

describe("AndaWiring F13 probe-first gate", () => {
	function countingPort(probeAnswer: NexusResult<{ known: boolean }>) {
		const calls = { probe: 0, recall: 0 };
		const port = stubPort({ recallHits: [{ concept: "deploy-window", text: "Deploys happen on Fridays.", score: 1, actor: null, provenance: "E-1" }] });
		port.probe = async () => {
			calls.probe += 1;
			return probeAnswer;
		};
		const innerRecall = port.recall;
		port.recall = async (input) => {
			calls.recall += 1;
			return innerRecall(input);
		};
		return { port, calls };
	}
	const gateSources = {
		indexHits: [],
		hindsightHits: [],
		lightragSearch: async () => [],
	};

	test("a definitive probe negative gates the recall leg, and the answer is cached", async () => {
		const { port, calls } = countingPort({ ok: true, value: { known: false } });
		const { instance } = wiring({ port });
		const first = await instance.composeForSearch({ query: "nothing here", surface: "muse", servedConcepts: [], sources: gateSources });
		expect(first).not.toBeNull();
		expect(calls.probe).toBe(1);
		expect(calls.recall).toBe(0);
		expect(instance.stats().probeGate).toEqual({ checks: 1, skips: 1 });
		const second = await instance.composeForSearch({ query: "nothing here", surface: "muse", servedConcepts: [], sources: gateSources });
		expect(second).not.toBeNull();
		expect(calls.probe).toBe(1);
		expect(calls.recall).toBe(0);
		expect(instance.stats().probeGate).toEqual({ checks: 2, skips: 2 });
	});

	test("a probe positive lets the recall leg run", async () => {
		const { port, calls } = countingPort({ ok: true, value: { known: true } });
		const { instance } = wiring({ port });
		const outcome = await instance.composeForSearch({ query: "deploy windows", surface: "muse", servedConcepts: [], sources: gateSources });
		expect(outcome).not.toBeNull();
		expect(calls.probe).toBe(1);
		expect(calls.recall).toBe(1);
		expect(instance.stats().probeGate).toEqual({ checks: 1, skips: 0 });
	});

	test("an uncertain probe (port refusal) never gates: the recall leg still runs", async () => {
		const { port, calls } = countingPort({ ok: false, reason: "unavailable" });
		const { instance } = wiring({ port });
		const outcome = await instance.composeForSearch({ query: "deploy windows", surface: "muse", servedConcepts: [], sources: gateSources });
		expect(outcome).not.toBeNull();
		expect(calls.recall).toBe(1);
		expect(instance.stats().probeGate).toEqual({ checks: 1, skips: 0 });
	});
});

describe("formation dead-letter sink (v1.15 W2)", () => {
	test("the sink path is the env override trimmed, else the StateDirectory fallback", () => {
		expect(formationDeadLetterPath({})).toBe(ANDA_FORMATION_DEAD_FALLBACK_PATH);
		expect(formationDeadLetterPath({ SUBSTRATE_ANDA_FORMATION_DEAD_PATH: "   " })).toBe(ANDA_FORMATION_DEAD_FALLBACK_PATH);
		expect(formationDeadLetterPath({ SUBSTRATE_ANDA_FORMATION_DEAD_PATH: "  /tmp/dead.jsonl  " })).toBe("/tmp/dead.jsonl");
	});

	test("a newly dead-lettered formation appends exactly one JSONL line; later drains append nothing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "anda-formation-dead-"));
		const path = join(dir, "dead.jsonl");
		const previous = process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH;
		process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH = path;
		try {
			const port = stubPort();
			port.observe = async () => ({ ok: false, reason: "unavailable" }) as NexusResult<ObserveReceipt>;
			const instance = new AndaWiring({
				port,
				globalMode: "shadow",
				recallMode: "off",
				ledgerMode: "off",
				ledgerThreshold: 0.5,
				rpcUrl: "https://api.devnet.solana.com",
				store: null,
				now: () => 1_700_000_000_000,
			});
			instance.noteWrite({ id: "m-dead", surface: "muse", text: "A fact that never forms.", accepted: true });
			for (let drain = 0; drain < 5; drain++) await instance.drainFormation();
			expect(instance.stats().outboxDeadLettered).toBe(1);
			const lines = readFileSync(path, "utf8").trim().split("\n");
			expect(lines).toHaveLength(1);
			const row = JSON.parse(lines[0] ?? "") as { id: string; surface: string; text: string; attempts: number; deadLetteredAt: string };
			expect(row).toEqual({ id: "m-dead", surface: "muse", text: "A fact that never forms.", attempts: 5, deadLetteredAt: "2023-11-14T22:13:20.000Z" });
			await instance.drainFormation();
			expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(1);
		} finally {
			if (previous === undefined) delete process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH;
			else process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH = previous;
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

function setJournalEnv(queue: string, salience: string, dead: string) {
	const previous = {
		q: process.env.SUBSTRATE_ANDA_FORMATION_QUEUE_PATH,
		s: process.env.SUBSTRATE_ANDA_SALIENCE_PATH,
		d: process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH,
	};
	process.env.SUBSTRATE_ANDA_FORMATION_QUEUE_PATH = queue;
	process.env.SUBSTRATE_ANDA_SALIENCE_PATH = salience;
	process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH = dead;
	return () => {
		if (previous.q === undefined) delete process.env.SUBSTRATE_ANDA_FORMATION_QUEUE_PATH;
		else process.env.SUBSTRATE_ANDA_FORMATION_QUEUE_PATH = previous.q;
		if (previous.s === undefined) delete process.env.SUBSTRATE_ANDA_SALIENCE_PATH;
		else process.env.SUBSTRATE_ANDA_SALIENCE_PATH = previous.s;
		if (previous.d === undefined) delete process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH;
		else process.env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH = previous.d;
	};
}

describe("NX journals (queue + salience)", () => {
	test("journal paths are the env overrides trimmed, else the StateDirectory fallbacks", () => {
		expect(formationQueueJournalPath({})).toBe(ANDA_FORMATION_QUEUE_FALLBACK_PATH);
		expect(formationQueueJournalPath({ SUBSTRATE_ANDA_FORMATION_QUEUE_PATH: "  " })).toBe(ANDA_FORMATION_QUEUE_FALLBACK_PATH);
		expect(formationQueueJournalPath({ SUBSTRATE_ANDA_FORMATION_QUEUE_PATH: " /tmp/q.jsonl " })).toBe("/tmp/q.jsonl");
		expect(salienceJournalPath({})).toBe(ANDA_SALIENCE_FALLBACK_PATH);
		expect(salienceJournalPath({ SUBSTRATE_ANDA_SALIENCE_PATH: " /tmp/s.jsonl " })).toBe("/tmp/s.jsonl");
	});

	test("enqueue, replay and drain resolution journal per entry, and the formed write journals its salience", async () => {
		const dir = mkdtempSync(join(tmpdir(), "anda-nx-journal-"));
		const queuePath = join(dir, "queue.jsonl");
		const saliencePath = join(dir, "salience.jsonl");
		const restore = setJournalEnv(queuePath, saliencePath, join(dir, "dead.jsonl"));
		try {
			const { instance } = wiring();
			const memory = { id: "m1", surface: "muse", text: "A formed fact.", accepted: true };
			expect(instance.noteWrite(memory)?.status).toBe("queued");
			expect(instance.noteWrite(memory)?.status).toBe("replayed");
			const outcome = await instance.drainFormation();
			expect(outcome.drain.sent).toBe(1);
			const queueRows = readFileSync(queuePath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { id: string; surface: string; action: string; at: string });
			expect(queueRows.map((row) => row.action).sort()).toEqual(["enqueued", "replayed", "resolved"]);
			for (const row of queueRows) {
				expect(row.id).toBe("m1");
				expect(row.surface).toBe("muse");
				expect(row.at).toBe("2023-11-14T22:13:20.000Z");
			}
			const salienceRows = readFileSync(saliencePath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
			expect(salienceRows).toEqual([{ id: "m1", surface: "muse", salience: 0.5, space: "sub-muse", at: "2023-11-14T22:13:20.000Z" }]);
		} finally {
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a dead-lettered entry journals `dead` once, and a journal failure never breaks noteWrite or drain", async () => {
		const dir = mkdtempSync(join(tmpdir(), "anda-nx-dead-"));
		const queuePath = join(dir, "queue.jsonl");
		const restore = setJournalEnv(queuePath, join(dir, "salience.jsonl"), join(dir, "dead.jsonl"));
		try {
			const port = stubPort();
			port.observe = async () => ({ ok: false, reason: "unavailable" }) as never;
			const instance = new AndaWiring({ port, globalMode: "shadow", recallMode: "off", ledgerMode: "off", ledgerThreshold: 0.5, rpcUrl: "https://api.devnet.solana.com", store: null, now: () => 1_700_000_000_000 });
			instance.noteWrite({ id: "m-dead", surface: "muse", text: "Never forms.", accepted: true });
			for (let drain = 0; drain !== 5; drain++) await instance.drainFormation();
			expect(instance.stats().outboxDeadLettered).toBe(1);
			const rows = readFileSync(queuePath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { id: string; action: string });
			expect(rows.filter((row) => row.action === "dead")).toHaveLength(1);
			expect(rows.find((row) => row.action === "dead")?.id).toBe("m-dead");
		} finally {
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a journal sink failure counts persist failures and never breaks noteWrite or drain", async () => {
		const dir = mkdtempSync(join(tmpdir(), "anda-nx-failsoft-"));
		const restore = setJournalEnv(join(dir, "missing", "queue.jsonl"), join(dir, "missing", "salience.jsonl"), join(dir, "missing", "dead.jsonl"));
		try {
			const { instance } = wiring();
			expect(instance.noteWrite({ id: "m1", surface: "muse", text: "A formed fact.", accepted: true })?.status).toBe("queued");
			const outcome = await instance.drainFormation();
			expect(outcome.drain.sent).toBe(1);
			expect(instance.stats().persistFailures).toBeGreaterThan(0);
		} finally {
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("decision events (XFD-69)", () => {
	const SIG = `${"5".repeat(87)}k`;
	const SIGNER = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";

	async function decided(over: Partial<AndaWiringDeps>, options: { formed?: number; bus?: "ok" | "down" } = {}) {
		const envelopes: DecisionEnvelope[] = [];
		const memos: string[] = [];
		const { instance, store } = wiring({
			port: stubPort({ observe: () => ({ receiptId: "r", formed: options.formed ?? 2 }) }),
			ledgerMode: "enforce",
			submitMemo: async (memo) => {
				memos.push(memo);
				return SIG;
			},
			decisionEvents: {
				readBack: { signer: SIGNER, transactionMemo: async () => ({ memo: memos[0] ?? null, payer: SIGNER, payerSigned: true, err: null, fee: 5000, slot: 1, blockTime: 1 }) },
				publish: async (envelope) => {
					envelopes.push(envelope);
					if (options.bus === "down") throw new Error("nats down");
				},
			},
			...over,
		});
		instance.noteWrite({ id: "m1", surface: "muse", text: "A fact.", accepted: true });
		const { decisions } = await instance.drainFormation();
		await instance.drainFormation();
		return { envelopes, memos, decisions, instance, store };
	}

	test("a decision over the threshold is sent once, read back and announced once", async () => {
		const { envelopes, memos, decisions } = await decided({});
		expect(memos).toHaveLength(1);
		expect(envelopes).toEqual([{ subject: "fabric.anda.decision.ledgered", payload: { decision_id: String(decisions[0]?.idempotencyKey), tx_sig: SIG }, dedupeKey: `decision:${decisions[0]?.idempotencyKey}` }]);
	});
	test("a failed send is announced once as failed and never sent again", async () => {
		let sends = 0;
		const { envelopes } = await decided({ submitMemo: async () => { sends += 1; throw new Error("rpc down"); } });
		expect(sends).toBe(1);
		expect(envelopes.map((e) => [e.subject, e.payload.reason])).toEqual([["fabric.anda.decision.failed", "send-failed"]]);
	});
	test("below the threshold, or in shadow, nothing is announced", async () => {
		expect((await decided({}, { formed: 0 })).envelopes).toEqual([]);
		expect((await decided({ ledgerMode: "shadow" })).envelopes).toEqual([]);
	});
	test("a bus that is down leaves the decision ledgered and sends no second transaction", async () => {
		const { decisions, memos, store } = await decided({}, { bus: "down" });
		expect(decisions.map((d) => d.state)).toEqual(["ledgered"]);
		expect(memos).toHaveLength(1);
		expect(store.links[0]?.tx_ref).toBe(SIG);
	});
});
