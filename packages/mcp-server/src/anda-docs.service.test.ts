/**
 * The docs formation at the service seam (v1.17 phase 114, MF14). With SUBSTRATE_ANDA_DOCS off, the formation is not
 * registered and forms nothing. With it on, one doc refresh event forms one observation per reference, and a redelivered
 * event forms none. No producer schedules the doc-refresh poll in this phase (see anda-docs.ts). Runs against the recording
 * {@link AndaFake} and an in-memory fabric store; no network, no Postgres.
 */
import { describe, expect, test } from "bun:test";
import type { DocReference } from "./anda/graph-cognition.ts";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import { MemoryFabricStore } from "./fabric-outbox.ts";
import type { DocRefreshEvent } from "./planes/doc-refresh.ts";
import { Substrate } from "./service.ts";

const DOCS_SPACE = "sub-docs";
const EVENT: DocRefreshEvent = { docKey: "substrate:docs/runbook.md", cursor: 42 };
const REFERENCES: DocReference[] = [
	{ path: "docs/runbook.md", contentSha256: "a".repeat(64), title: "Runbook", excerpt: "Restart the relay before draining." },
	{ path: "docs/adr/0007.md", contentSha256: "b".repeat(64), title: "ADR 7", excerpt: "Outbox rows are append-only." },
];

function substrateOver(fake: AndaFake, store: MemoryFabricStore, env: Record<string, string>): Substrate {
	return new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "shadow", ...env }), {
		index: null,
		greptime: null,
		andaFetch: fake.fetch,
		docFormationStore: store,
	});
}

/** The observations the Nexus received: one `CREATE EVIDENCE` per observe, counted from the recorded KIP requests. */
function observationRequests(fake: AndaFake): number {
	return fake.requests.filter((request) => JSON.stringify(request.body).includes("CREATE EVIDENCE")).length;
}

describe("docs formation at the service seam (phase 114, MF14)", () => {
	test("flag off: nothing is registered, so a doc event forms nothing and the Nexus is never written", async () => {
		const fake = new AndaFake();
		fake.provision(DOCS_SPACE);
		const store = new MemoryFabricStore();
		const substrate = substrateOver(fake, store, {});

		expect(await substrate.formDocEvent(EVENT, REFERENCES)).toEqual([]);
		expect(observationRequests(fake)).toBe(0);
		expect(store.deadLetters()).toEqual([]);
	});

	test("flag on: one doc event forms one observation per reference, and a redelivery forms none", async () => {
		const fake = new AndaFake();
		fake.provision(DOCS_SPACE);
		const substrate = substrateOver(fake, new MemoryFabricStore(), { SUBSTRATE_ANDA_DOCS: "on" });

		const first = await substrate.formDocEvent(EVENT, REFERENCES);
		expect(first.map((result) => result.outcome)).toEqual(["applied", "applied"]);
		expect(observationRequests(fake)).toBe(2);

		const redelivered = await substrate.formDocEvent(EVENT, REFERENCES);
		expect(redelivered.map((result) => result.outcome)).toEqual(["duplicate", "duplicate"]);
		expect(observationRequests(fake)).toBe(2);
	});
});
