import { describe, expect, test } from "bun:test";
import { docJoinKey, type DocReference } from "./anda/graph-cognition.ts";
import type { NexusPort, NexusResult, ObserveInput, ObserveReceipt } from "./anda/port.ts";
import { createDocFormation, DOC_FORMATION_CONSUMER, docEventKey, type DocFormation } from "./anda-docs.ts";
import { MemoryFabricStore } from "./fabric-outbox.ts";
import type { DocRefreshEvent } from "./planes/doc-refresh.ts";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const EVENT: DocRefreshEvent = { docKey: "substrate:docs/runbook.md", cursor: 42 };
const RUNBOOK: DocReference = { path: "docs/runbook.md", contentSha256: SHA_A, title: "Runbook", excerpt: "Restart the relay before draining." };
const ADR: DocReference = { path: "docs/adr/0007.md", contentSha256: SHA_B, title: "ADR 7", excerpt: "Outbox rows are append-only." };
const RUNBOOK_KEY = `${docEventKey(EVENT)}|doc:${docJoinKey("docs/runbook.md", SHA_A)}`;

const notConfigured = <T>(): Promise<NexusResult<T>> => Promise.resolve({ ok: false, reason: "not-configured" });

/** A port that records every observe and answers each with `answer`; every other method is unconfigured. */
function recordingPort(answer: (input: ObserveInput) => NexusResult<ObserveReceipt>): { port: NexusPort; observed: ObserveInput[] } {
	const observed: ObserveInput[] = [];
	const port: NexusPort = {
		configured: true,
		health: () => notConfigured(),
		executeKip: () => notConfigured(),
		observe: (input) => {
			observed.push(input);
			return Promise.resolve(answer(input));
		},
		recall: () => notConfigured(),
		revise: () => notConfigured(),
		forget: () => notConfigured(),
		probe: () => notConfigured(),
		attention: () => notConfigured(),
		maintain: () => notConfigured(),
		exportDigest: () => notConfigured(),
		exactRead: () => notConfigured(),
	};
	return { port, observed };
}

const accepted = (): NexusResult<ObserveReceipt> => ({ ok: true, value: { receiptId: "r", formed: 1 } });

function formationOver(port: NexusPort, store: MemoryFabricStore): DocFormation {
	const formation = createDocFormation(true, {
		store,
		port,
		surface: "claude-code",
		consumerOptions: { clock: () => 1_000, sleep: () => Promise.resolve(), maxAttempts: 2 },
	});
	if (formation === null) throw new Error("formation expected with the flag on");
	return formation;
}

describe("docs formation (MF14)", () => {
	test("the flag off registers nothing: no formation, no observation, no claim", () => {
		const { port, observed } = recordingPort(accepted);
		const store = new MemoryFabricStore();
		const formation = createDocFormation(false, { store, port, surface: "claude-code" });
		expect(formation).toBeNull();
		expect(observed).toEqual([]);
		expect(store.deadLetters()).toEqual([]);
	});

	test("one doc event forms one observation per reference, each keyed by its doc join key", async () => {
		const { port, observed } = recordingPort(accepted);
		const results = await formationOver(port, new MemoryFabricStore()).form(EVENT, [RUNBOOK, ADR]);

		expect(results.map((result) => result.outcome)).toEqual(["applied", "applied"]);
		expect(observed.map((input) => input.idempotencyKey)).toEqual([
			`doc:${docJoinKey("docs/runbook.md", SHA_A)}`,
			`doc:${docJoinKey("docs/adr/0007.md", SHA_B)}`,
		]);
		expect(observed.every((input) => input.space === "sub-claude-code")).toBe(true);
		expect(observed[0]?.text).toContain("Restart the relay before draining.");
	});

	test("a redelivered event claims nothing new and forms no second observation", async () => {
		const { port, observed } = recordingPort(accepted);
		const store = new MemoryFabricStore();
		const formation = formationOver(port, store);

		await formation.form(EVENT, [RUNBOOK, ADR]);
		const redelivered = await formation.form(EVENT, [RUNBOOK, ADR]);

		expect(redelivered.map((result) => result.outcome)).toEqual(["duplicate", "duplicate"]);
		expect(observed).toHaveLength(2);
		expect(redelivered[0]?.key).toBe(RUNBOOK_KEY);
		expect(store.deadLetters()).toEqual([]);
	});

	test("a reference listed twice in one event is one observation", async () => {
		const { port, observed } = recordingPort(accepted);
		const results = await formationOver(port, new MemoryFabricStore()).form(EVENT, [RUNBOOK, RUNBOOK]);

		expect(results).toHaveLength(1);
		expect(observed).toHaveLength(1);
	});

	test("a reference with a malformed content digest forms no observation and no claim", async () => {
		const { port, observed } = recordingPort(accepted);
		const store = new MemoryFabricStore();
		const malformed: DocReference = { ...ADR, contentSha256: "not-a-digest" };

		expect(await formationOver(port, store).form(EVENT, [malformed])).toEqual([]);
		expect(observed).toEqual([]);
	});

	test("an observe the nexus keeps refusing dead-letters once, and forms no observation", async () => {
		const { port, observed } = recordingPort(() => ({ ok: false, reason: "unavailable" }));
		const store = new MemoryFabricStore();

		const results = await formationOver(port, store).form(EVENT, [RUNBOOK]);

		expect(results).toEqual([{ key: RUNBOOK_KEY, outcome: "dead-lettered" }]);
		expect(observed).toHaveLength(2);
		expect(store.deadLetters()).toHaveLength(1);
		expect(store.deadLetters()[0]?.consumer).toBe(DOC_FORMATION_CONSUMER);
	});
});
