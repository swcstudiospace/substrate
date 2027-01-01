/**
 * The gate-accepted retain forward proven against the fake banks server.
 *
 * Only accepted, sourced, redacted memories reach their writer's bank
 * exactly once per idempotency key; everything else warns without touching
 * the write — which already succeeded, so the forward never blocks it.
 */
import { describe, expect, test } from "bun:test";
import { HindsightFake } from "./hindsight-fake.ts";
import { forwardRetain, replayRetain, retainDocumentId, type RetainDeps } from "./memory-retain.ts";
import { clearEnsuredBanks, type HindsightConfig } from "./planes/hindsight.ts";
import type { EventInput, MemoryEntry, MemoryWriteResult } from "./types.ts";

const CONFIG: HindsightConfig = { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" };

function entry(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
	return {
		id: "mem_1",
		scope: "repo:acme/app",
		kind: "fact",
		text: "fence the lease before handoff",
		writer: "cursor",
		actor: "agent",
		trust: "agent-claimed",
		// Permanent, so these forwards never age into `retain.expired`; lifetime has its own tests below.
		ttl: "permanent",
		created: "2026-10-10T00:00:00.000Z",
		version: 1,
		entry_hash: "hash_1",
		needs_reverification: false,
		...overrides,
	};
}

function accepted(overrides: Partial<MemoryWriteResult> = {}): MemoryWriteResult {
	return {
		outcome: "accepted",
		reason: "stored",
		remedy: "durable",
		verified_persisted: true,
		idempotency_key: "mwd_key1",
		writer: "cursor",
		entry: entry(),
		...overrides,
	};
}

/** An unaccepted result: the key is dropped, because an `entry: undefined` override would not survive `exactOptionalPropertyTypes`. */
function withoutEntry(overrides: Partial<MemoryWriteResult> = {}): MemoryWriteResult {
	const { entry: _entry, ...rest } = accepted(overrides);
	return rest;
}

function sourced() {
	return { source_event: "evt_proof_run" };
}

function setup(): { fake: HindsightFake; emitted: EventInput[]; deps: RetainDeps } {
	clearEnsuredBanks();
	const fake = new HindsightFake();
	const emitted: EventInput[] = [];
	const deps: RetainDeps = {
		config: CONFIG,
		fetchImpl: fake.fetch,
		emit: async (event: EventInput) => {
			emitted.push(event);
			return { stored: true };
		},
	};
	return { fake, emitted, deps };
}

describe("forwardRetain class tag (v1.18 NF16)", () => {
	const gotcha = () => accepted({ entry: entry({ text: "Beware: the cache silently serves stale rows" }) });
	const request = { ...sourced(), scope: "repo:acme/app", kind: "fact" as const, text: "x", writer: "cursor" };
	const tagsOf = (fake: HindsightFake): unknown => fake.retains[0]?.item.tags;

	test("off and absent add no class tag and call nothing", async () => {
		for (const classMode of [undefined, "off" as const]) {
			const { fake, deps } = setup();
			const verdicts: unknown[] = [];
			await forwardRetain({ ...deps, ...(classMode ? { classMode } : {}), onClass: (v) => verdicts.push(v) }, request, gotcha());
			expect(tagsOf(fake)).toEqual(["cursor", "fact"]);
			expect(verdicts).toEqual([]);
		}
	});

	test("shadow classifies and reports, but the retained item is byte-identical to off", async () => {
		const { fake, deps } = setup();
		const verdicts: { class: string; disagrees: boolean }[] = [];
		await forwardRetain({ ...deps, classMode: "shadow", onClass: (v) => verdicts.push(v) }, request, gotcha());
		expect(tagsOf(fake)).toEqual(["cursor", "fact"]);
		expect(verdicts).toEqual([expect.objectContaining({ class: "gotcha", disagrees: true })]);
	});

	test("enforce adds class:<name> and the bank stays the writer's", async () => {
		const { fake, deps } = setup();
		const out = await forwardRetain({ ...deps, classMode: "enforce" }, request, gotcha());
		expect(tagsOf(fake)).toEqual(["cursor", "fact", "class:gotcha"]);
		expect(out).toMatchObject({ forwarded: true, bank: "sub-cursor" });
	});
});

describe("forwardRetain", () => {
	test("an accepted sourced memory lands once in its writer bank as a faithful copy", async () => {
		const { fake, emitted, deps } = setup();
		const outcome = await forwardRetain(deps, { ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" }, accepted());
		expect(outcome).toEqual({ forwarded: true, bank: "sub-cursor", document_id: "mwd_key1" });
		expect(fake.banks.get("sub-cursor")?.mode).toBe("chunks");
		expect(fake.retains.length).toBe(1);
		expect(fake.retains[0]?.bank).toBe("sub-cursor");
		const item = fake.retains[0]?.item;
		if (item === null || item === undefined || typeof item !== "object") throw new Error("no retained item");
		expect(item).toMatchObject({
			content: "fence the lease before handoff",
			document_id: "mwd_key1",
			update_mode: "replace",
		});
		if (!("tags" in item) || !Array.isArray(item.tags)) throw new Error("retained item had no tags");
		expect(item.tags).toContain("cursor");
		if (!("metadata" in item) || item.metadata === null || typeof item.metadata !== "object") {
			throw new Error("retained item had no metadata");
		}
		for (const value of Object.values(item.metadata)) expect(typeof value).toBe("string");
		expect(emitted).toEqual([]);
	});

	test("an agent-scope memory carries its repo in the retain metadata, and one with no repo carries none", async () => {
		const { fake, deps } = setup();
		const request = { ...sourced(), scope: "agent:cursor", kind: "fact" as const, text: "x", writer: "cursor" };
		const named = await forwardRetain(deps, request, accepted({ entry: entry({ scope: "agent:cursor", repo: "acme/app" }) }));
		const unnamed = await forwardRetain(
			deps,
			request,
			accepted({ entry: entry({ id: "mem_2", scope: "agent:cursor" }), idempotency_key: "mwd_key2" }),
		);
		expect(named.forwarded).toBe(true);
		expect(unnamed.forwarded).toBe(true);
		const [withRepo, withoutRepo] = fake.retains.map((retained) => retained.item.metadata);
		expect(withRepo).toMatchObject({ scope: "agent:cursor", repo: "acme/app" });
		expect(withoutRepo).not.toHaveProperty("repo");
	});

	describe("join keys", () => {
		const request = { ...sourced(), scope: "repo:acme/app", kind: "fact" as const, text: "x", writer: "cursor" };

		/** `MemoryEntry` does not declare `node_id`, so the join-key tests carry it structurally. */
		function keyed(overrides: Record<string, unknown>): MemoryEntry {
			return { ...entry(), ...overrides } as MemoryEntry;
		}

		function retainedMetadata(fake: HindsightFake, at = 0): Record<string, unknown> {
			const metadata = fake.retains[at]?.item.metadata;
			if (metadata === null || metadata === undefined || typeof metadata !== "object") throw new Error("no retained metadata");
			return metadata as Record<string, unknown>;
		}

		test("an entry that holds graph_id, session_id and node_id retains them as metadata, never as tags", async () => {
			const { fake, deps } = setup();
			const outcome = await forwardRetain(
				deps,
				request,
				accepted({ entry: keyed({ graph_id: "ut-1", session_id: "sess-1", node_id: "n2" }) }),
			);
			expect(outcome.forwarded).toBe(true);
			expect(retainedMetadata(fake)).toMatchObject({ graph_id: "ut-1", session_id: "sess-1", node_id: "n2" });
			expect(fake.retains[0]?.item.tags).toEqual(["cursor", "fact"]);
		});

		test("an entry without them carries no such keys at all", async () => {
			const { fake, deps } = setup();
			await forwardRetain(deps, request, accepted());
			const metadata = retainedMetadata(fake);
			for (const key of ["graph_id", "session_id", "node_id"]) expect(metadata).not.toHaveProperty(key);
		});

		test("only the keys the entry holds are sent", async () => {
			const { fake, deps } = setup();
			await forwardRetain(deps, request, accepted({ entry: keyed({ graph_id: "ut-1" }) }));
			const metadata = retainedMetadata(fake);
			expect(metadata).toMatchObject({ graph_id: "ut-1" });
			expect(metadata).not.toHaveProperty("session_id");
			expect(metadata).not.toHaveProperty("node_id");
		});

		test("an invalid identifier is dropped and does not fail the write", async () => {
			const { fake, emitted, deps } = setup();
			const outcome = await forwardRetain(
				deps,
				request,
				accepted({
					entry: keyed({
						graph_id: "g".repeat(600), // past the identifier cap
						session_id: "", // empty reads as absent
						node_id: 7, // not a string
					}),
				}),
			);
			expect(outcome.forwarded).toBe(true);
			expect(emitted).toEqual([]);
			const metadata = retainedMetadata(fake);
			for (const key of ["graph_id", "session_id", "node_id"]) expect(metadata).not.toHaveProperty(key);
		});

		test("an identifier the redactor would rewrite is dropped rather than refusing the forward", async () => {
			const { fake, emitted, deps } = setup();
			const outcome = await forwardRetain(
				deps,
				request,
				accepted({ entry: keyed({ graph_id: "password: hunter2", session_id: "sess-1" }) }),
			);
			expect(outcome.forwarded).toBe(true);
			expect(emitted).toEqual([]);
			const metadata = retainedMetadata(fake);
			expect(metadata).not.toHaveProperty("graph_id");
			expect(metadata).toMatchObject({ session_id: "sess-1" });
			expect(JSON.stringify(fake.requests)).not.toContain("hunter2");
		});

		test("the document id is the same whether or not the keys are present, and is pinned", async () => {
			const withKeys = keyed({ subject: "lease-fence", graph_id: "ut-1", session_id: "sess-1", node_id: "n2" });
			const withoutKeys = keyed({ subject: "lease-fence" });
			// sha256 of {"kind":"fact","scope":"repo:acme/app","subject":"lease-fence"}, first 32 hex characters.
			const pinned = "subj_a7edbfde83720cc6b5a0b6c70a1f533b";
			expect(retainDocumentId(withKeys, "mwd_key1")).toBe(pinned);
			expect(retainDocumentId(withoutKeys, "mwd_key1")).toBe(pinned);
			// Without a subject the idempotency key is the id, keys or not.
			expect(retainDocumentId(keyed({ graph_id: "ut-1" }), "mwd_key1")).toBe("mwd_key1");
			const { fake, deps } = setup();
			const outcome = await forwardRetain(deps, request, accepted({ entry: withKeys }));
			expect(outcome.document_id).toBe(pinned);
			expect(fake.retains[0]?.item.document_id).toBe(pinned);
		});

		test("an outbox replay derives the same keys from the entry it re-read", async () => {
			const { fake, deps } = setup();
			const outcome = await replayRetain(deps, {
				entry: keyed({ source_event: "evt_proof_run", graph_id: "ut-1", session_id: "sess-1", node_id: "n2" }),
				writer: "cursor",
				bank: "sub-cursor",
				documentId: "mwd_key1",
			});
			expect(outcome.forwarded).toBe(true);
			expect(retainedMetadata(fake)).toMatchObject({ graph_id: "ut-1", session_id: "sess-1", node_id: "n2", entry_id: "mem_1" });
		});

		test("redaction is unchanged: a secret in the body still refuses the forward when keys are present", async () => {
			const { fake, emitted, deps } = setup();
			const outcome = await forwardRetain(
				deps,
				request,
				accepted({ entry: keyed({ text: "deploy password: hunter2", graph_id: "ut-1" }) }),
			);
			expect(outcome.reason).toBe("retain.unredacted");
			expect(fake.requests.length).toBe(0);
			expect(emitted.length).toBe(1);
		});
	});

	test("a retry under the same key replaces instead of duplicating", async () => {
		const { fake, deps } = setup();
		const request = { ...sourced(), scope: "repo:acme/app", kind: "fact" as const, text: "x", writer: "cursor" };
		await forwardRetain(deps, request, accepted());
		const outcome = await forwardRetain(deps, request, accepted());
		expect(outcome.forwarded).toBe(true);
		expect(fake.banks.get("sub-cursor")?.memories.length).toBe(1);
	});

	test("unaccepted or unverified writes forward nothing and warn nothing", async () => {
		for (const result of [
			withoutEntry({ outcome: "denied", verified_persisted: false }),
			withoutEntry({ outcome: "quarantined", verified_persisted: false }),
			withoutEntry({ outcome: "conflict", verified_persisted: false }),
			accepted({ verified_persisted: false }),
		]) {
			const { fake, emitted, deps } = setup();
			const outcome = await forwardRetain(
				deps,
				{ ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
				result,
			);
			expect(outcome).toMatchObject({ forwarded: false, reason: "not-accepted" });
			expect(fake.requests.length).toBe(0);
			expect(emitted).toEqual([]);
		}
	});

	test("a write whose request names no source is forwarded with the entry's own", async () => {
		const { fake, emitted, deps } = setup();
		const outcome = await forwardRetain(
			deps,
			{ scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted({ entry: entry({ source_event: "evt_from_gate" }) }),
		);
		expect(outcome.forwarded).toBe(true);
		expect(fake.retains[0]?.item.metadata).toMatchObject({ source: "evt_from_gate" });
		expect(emitted).toEqual([]);
	});

	test("an unsourced write is refused with a locator-only warning", async () => {
		const { fake, emitted, deps } = setup();
		const outcome = await forwardRetain(
			deps,
			{ scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted(),
		);
		expect(outcome).toMatchObject({ forwarded: false, reason: "retain.unsourced" });
		expect(fake.requests.length).toBe(0);
		expect(emitted.length).toBe(1);
		expect(emitted[0]).toMatchObject({
			kind: "warning",
			payload: { action: "memory.retain", reason: "retain.unsourced", bank: "sub-cursor", document_id: "mwd_key1" },
		});
	});

	test("a secret finding refuses the forward and names the rule, never the value", async () => {
		const { fake, emitted, deps } = setup();
		const outcome = await forwardRetain(
			deps,
			{ ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted({ entry: entry({ text: "deploy password: hunter2" }) }),
		);
		expect(outcome.forwarded).toBe(false);
		expect(outcome.reason).toBe("retain.unredacted");
		expect(outcome.rules).toContain("password");
		expect(fake.requests.length).toBe(0);
		expect(emitted.length).toBe(1);
		const payload = emitted[0]?.payload;
		expect(payload).toMatchObject({ action: "memory.retain", reason: "retain.unredacted", entry_hash: "hash_1" });
		expect(JSON.stringify(emitted[0])).not.toContain("hunter2");
	});

	test("a plane failure warns without re-opening the write", async () => {
		const { fake, emitted, deps } = setup();
		fake.failRetainWith = 500;
		const outcome = await forwardRetain(
			deps,
			{ ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted(),
		);
		expect(outcome).toMatchObject({ forwarded: false });
		expect(outcome.reason).toContain("retain-");
		expect(emitted.length).toBe(1);
		expect(emitted[0]).toMatchObject({ kind: "warning", payload: { action: "memory.retain" } });
	});

	test("a VM guest is refused before any network call", async () => {
		const { fake, emitted, deps } = setup();
		const outcome = await forwardRetain(
			{ ...deps, vmGuest: true },
			{ ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted(),
		);
		expect(outcome).toMatchObject({ forwarded: false, reason: "vm-guest" });
		expect(fake.requests.length).toBe(0);
		expect(emitted.length).toBe(1);
	});

	test("an unconfigured plane is a silent no-op", async () => {
		const { fake, emitted, deps } = setup();
		const outcome = await forwardRetain(
			{ ...deps, config: null },
			{ ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted(),
		);
		expect(outcome).toMatchObject({ forwarded: false, reason: "hindsight is not configured" });
		expect(fake.requests.length).toBe(0);
		expect(emitted).toEqual([]);
	});

	test("an entry past its ttl is refused in either expiry mode — a dead memory is never copied into a bank", async () => {
		// The forward does not know the mode, by design: `report` is about what the
		// index still serves, and a bank keeps what it is given until replaced.
		const { fake, emitted, deps } = setup();
		const request = { ...sourced(), scope: "repo:acme/app", kind: "fact" as const, text: "x", writer: "cursor" };
		const stale = entry({ ttl: "30d", created: new Date(Date.now() - 31 * 86_400_000).toISOString() });
		const outcome = await forwardRetain(deps, request, accepted({ entry: stale }));
		expect(outcome).toMatchObject({ forwarded: false, reason: "retain.expired" });
		expect(fake.requests.length).toBe(0);
		expect(emitted).toHaveLength(1);
		expect(emitted[0]).toMatchObject({
			kind: "warning",
			payload: { action: "memory.retain", reason: "retain.expired", ttl: "30d", expiry: "30d", bank: "sub-cursor", document_id: "mwd_key1" },
		});
		expect(JSON.stringify(emitted[0])).not.toContain("fence the lease");

		// Day 29 of the same class forwards.
		const fresh = entry({ ttl: "30d", created: new Date(Date.now() - 29 * 86_400_000).toISOString() });
		expect((await forwardRetain(deps, request, accepted({ entry: fresh }))).forwarded).toBe(true);
	});

	test("a graph entry is judged against the graph the index knows, and forwarded when nobody can say", async () => {
		const request = { ...sourced(), scope: "graph:ut-1", kind: "fact" as const, text: "x", writer: "cursor" };
		const scoped = entry({ ttl: "graph", scope: "graph:ut-1", graph_id: "ut-1" });
		const asked: string[] = [];
		for (const [status, forwarded, reason] of [
			["In Progress", true, undefined],
			["Merged", false, "graph-terminal"],
			[null, false, "graph-unindexed"],
		] as const) {
			const { fake, emitted, deps } = setup();
			const outcome = await forwardRetain(
				{
					...deps,
					graphLifetime: async (candidate) => {
						asked.push(candidate.graph_id ?? "");
						return status === null ? null : { status };
					},
				},
				request,
				accepted({ entry: scoped }),
			);
			expect(outcome.forwarded).toBe(forwarded);
			expect(fake.retains.length).toBe(forwarded ? 1 : 0);
			if (!forwarded) expect(emitted[0]).toMatchObject({ payload: { reason: "retain.expired", ttl: "graph", expiry: reason } });
		}
		expect(asked).toEqual(["ut-1", "ut-1", "ut-1"]);

		// No resolver (no index at hand): alive rather than guessed dead. A resolver
		// that fails is the same — this forward, not the entry, pays for the outage.
		const bare = setup();
		expect((await forwardRetain(bare.deps, request, accepted({ entry: scoped }))).forwarded).toBe(true);
		const failing = setup();
		const outcome = await forwardRetain(
			{ ...failing.deps, graphLifetime: async () => { throw new Error("index down"); } },
			request,
			accepted({ entry: scoped }),
		);
		expect(outcome.forwarded).toBe(true);
	});
});

describe("supersede", () => {
	test("a newer version of a subject-addressed memory replaces the retired copy", async () => {
		const { fake, emitted, deps } = setup();
		const request = { ...sourced(), scope: "repo:acme/app", kind: "fact" as const, text: "x", writer: "cursor" };
		const first = await forwardRetain(deps, request, accepted({ idempotency_key: "mwd_old", entry: entry({ subject: "lease", text: "old rule" }) }));
		const second = await forwardRetain(deps, request, accepted({ idempotency_key: "mwd_new", entry: entry({ subject: "lease", text: "new rule" }) }));
		expect(first.forwarded).toBe(true);
		expect(second.forwarded).toBe(true);
		expect(second.document_id).toBe(first.document_id);
		expect(second.document_id).not.toBe("mwd_new");
		const memories = fake.banks.get("sub-cursor")?.memories ?? [];
		expect(memories.length).toBe(1);
		expect(memories.at(0)?.document_id).toBe(first.document_id);
		expect(emitted).toEqual([]);
	});

	test("subject-less appends keep the idempotency key", async () => {
		const { deps } = setup();
		const outcome = await forwardRetain(
			deps,
			{ ...sourced(), scope: "repo:acme/app", kind: "fact", text: "x", writer: "cursor" },
			accepted({ idempotency_key: "mwd_key9", entry: entry() }),
		);
		expect(outcome).toMatchObject({ forwarded: true, document_id: "mwd_key9" });
	});
});
