/**
 * W3 Unit B: claude-mem routing into the recall path and the memory-health
 * status reading, all against stubs/fakes.
 *
 * Routing contract: claude-mem results carry their three-part provenance and
 * are GROUPED by plane and kind beside the Hindsight groups — never merged
 * into `results` as equivalents. Plane NOT_CONFIGURED/DISABLED or in error:
 * the reply is Hindsight-only and byte-identical to the plane-off reply.
 */
import { describe, expect, test } from "bun:test";
import { HindsightFake } from "./hindsight-fake.ts";
import { claudeMemPlaneStatus } from "./memory-health.ts";
import { claudeMemRecallGroups, recallMemories, type ClaudeMemRecallPort, type RecallDeps } from "./memory-recall.ts";
import { MEMORY_SCOPE_EMPTY, type MemoryScopeConfig } from "./memory-scope.ts";
import type { ClaudeMemItem } from "./planes/claude-mem.ts";
import type { ClaudeMemConfig } from "./planes/claude-mem.ts";
import { ClaudeMemFake } from "./planes/claude-mem-fake.ts";
import { claudeMemConnectorFromConfig, type ClaudeMemConnector, type ClaudeMemLifecycleState } from "./planes/claude-mem-lifecycle.ts";
import type { HindsightConfig } from "./planes/hindsight.ts";

const HS_CONFIG: HindsightConfig = { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" };
const CM_CONFIG: ClaudeMemConfig = { url: "https://cmem.ai/api/mcp", mode: "shadow", accessToken: "test-token", refreshToken: null, clientId: null };

function hsDeps(fake: HindsightFake, extra: Partial<RecallDeps> = {}): RecallDeps {
	return { config: HS_CONFIG, banks: ["sub-hermes"], fetchImpl: fake.fetch, budgetMs: 2000, ...extra };
}

function seededHs(): HindsightFake {
	const fake = new HindsightFake();
	fake.seed("sub-hermes", [{ id: "h1", text: "quote versions in conflicts", document_id: "mwd_h1", tags: ["hermes"], metadata: {}, score: 0.9 }]);
	return fake;
}

/** Byte-identity modulo the recall freshness stamp (`asOf`), which is the wall clock of each call. */
function bytes(reply: unknown): string {
	return JSON.stringify(reply, (key, value) => (key === "asOf" ? "T" : value));
}

function cmPort(state: ClaudeMemLifecycleState, connector: ClaudeMemConnector): ClaudeMemRecallPort {
	return { state, connector };
}

function fakeConnector(fake: ClaudeMemFake): ClaudeMemConnector {
	return claudeMemConnectorFromConfig(CM_CONFIG, { fetchImpl: fake.fetch });
}

describe("claude-mem routing: grouping", () => {
	test("SHADOW recall groups claude-mem beside Hindsight, never merged into results", async () => {
		const cmFake = new ClaudeMemFake();
		const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("SHADOW", fakeConnector(cmFake)) }), "quote", "hermes");
		// Hindsight results are exactly the Hindsight hits.
		expect(reply.results.map((hit) => hit.id)).toEqual(["h1"]);
		expect(reply.degraded).toBe(false);
		// Groups: hindsight first, then claude-mem, each labelled by plane+kind.
		expect(reply.groups).toBeDefined();
		const planes = (reply.groups ?? []).map((group) => group.plane);
		expect(planes).toContain("hindsight");
		expect(planes).toContain("claude-mem");
		expect(planes.indexOf("hindsight")).toBeLessThan(planes.indexOf("claude-mem"));
		const cmGroups = (reply.groups ?? []).filter((group) => group.plane === "claude-mem");
		expect(cmGroups.length).toBeGreaterThan(0);
		for (const group of cmGroups) {
			if (group.plane !== "claude-mem") continue;
			for (const item of group.items) {
				expect(item.provenance.plane).toBe("claude-mem");
				expect(item.provenance.kind).toBe(group.kind);
				expect(item.provenance.id.length).toBeGreaterThan(0);
				// No claude-mem item leaked into the Hindsight results list.
				expect(reply.results.map((hit) => hit.id)).not.toContain(item.provenance.id);
			}
		}
		expect(reply.claudeMem?.length).toBeGreaterThan(0);
	});

	test("ENFORCE recall groups the same way", async () => {
		const cmFake = new ClaudeMemFake();
		const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("ENFORCE", fakeConnector(cmFake)) }), "quote", "hermes");
		expect(reply.results.map((hit) => hit.id)).toEqual(["h1"]);
		expect((reply.groups ?? []).some((group) => group.plane === "claude-mem")).toBe(true);
	});

	test("an empty account answers with no claude-mem groups but the plane leg ran", async () => {
		const cmFake = new ClaudeMemFake();
		cmFake.emptyAccount = true;
		const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("SHADOW", fakeConnector(cmFake)) }), "quote", "hermes");
		expect(reply.results.map((hit) => hit.id)).toEqual(["h1"]);
		expect(reply.claudeMem).toEqual([]);
		expect((reply.groups ?? []).filter((group) => group.plane === "claude-mem")).toEqual([]);
		expect(cmFake.toolCalls()).toContain("memory_search");
	});

	test("Hindsight not configured: a live claude-mem plane still answers, grouped", async () => {
		const cmFake = new ClaudeMemFake();
		const reply = await recallMemories({ config: null, claudeMem: cmPort("ENFORCE", fakeConnector(cmFake)) }, "quote", "hermes");
		expect(reply.results).toEqual([]);
		expect(reply.reason).toBe("hindsight is not configured");
		expect((reply.groups ?? []).every((group) => group.plane === "claude-mem")).toBe(true);
		expect(reply.claudeMem?.length).toBeGreaterThan(0);
	});
});

describe("claude-mem routing: fallback and plane-off identity", () => {
	test("DISABLED and NOT_CONFIGURED replies are byte-identical to plane-off, and the connector is never called", async () => {
		const off = await recallMemories(hsDeps(seededHs()), "quote", "hermes");
		for (const state of ["DISABLED", "NOT_CONFIGURED"] as const) {
			const cmFake = new ClaudeMemFake();
			const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort(state, fakeConnector(cmFake)) }), "quote", "hermes");
			expect(bytes(reply)).toBe(bytes(off));
			expect(reply.groups).toBeUndefined();
			expect(cmFake.requests).toEqual([]);
		}
	});

	test("a claude-mem error degrades to Hindsight-only, byte-identical, not degraded", async () => {
		const off = await recallMemories(hsDeps(seededHs()), "quote", "hermes");
		const cmFake = new ClaudeMemFake();
		cmFake.failWith = 500;
		const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("ENFORCE", fakeConnector(cmFake)) }), "quote", "hermes");
		expect(bytes(reply)).toBe(bytes(off));
		expect(reply.degraded).toBe(false);
	});

	test("an unattributed caller gets no claude-mem leg (F-7): the shared provider account is only read for an attributed surface", async () => {
		const cmFake = new ClaudeMemFake();
		const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("ENFORCE", fakeConnector(cmFake)) }), "quote", null);
		expect(reply.groups).toBeUndefined();
		expect(cmFake.requests).toEqual([]);
	});

	test("a hanging claude-mem connector is cut by the recall budget (F-2) and recall still answers Hindsight-only", async () => {
		const hanging: ClaudeMemConnector = {
			search: (_query, _limit, signal) =>
				new Promise((_resolve, reject) => {
					signal?.addEventListener("abort", () => reject(new Error("aborted")));
				}),
			timeline: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveObservations: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveSessionSummary: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveMemory: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			sessionStart: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
		};
		const started = Date.now();
		const reply = await recallMemories(hsDeps(seededHs(), { budgetMs: 50, claudeMem: cmPort("ENFORCE", hanging) }), "quote", "hermes");
		expect(Date.now() - started).toBeLessThan(1500);
		expect(reply.results.map((hit) => hit.id)).toEqual(["h1"]);
		expect(reply.groups).toBeUndefined();
	});

	test("a signal-IGNORING hanging connector is still cut by the deadline race (F-8)", async () => {
		const hanging: ClaudeMemConnector = {
			search: () => new Promise(() => {}),
			timeline: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveObservations: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveSessionSummary: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveMemory: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			sessionStart: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
		};
		const started = Date.now();
		const reply = await recallMemories(hsDeps(seededHs(), { budgetMs: 50, claudeMem: cmPort("ENFORCE", hanging) }), "quote", "hermes");
		expect(Date.now() - started).toBeLessThan(1500);
		expect(reply.results.map((hit) => hit.id)).toEqual(["h1"]);
		expect(reply.groups).toBeUndefined();
	});

	test("an unknown surface string gets no leg (F-9), and another surface's project items are filtered out (F-11)", async () => {
		const cmFake = new ClaudeMemFake();
		const unknown = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("ENFORCE", fakeConnector(cmFake)) }), "quote", "not-a-surface");
		expect(unknown.groups).toBeUndefined();
		expect(cmFake.requests).toEqual([]);

		const item = (id: string, project: string | null) => ({ provenance: { plane: "claude-mem" as const, kind: "observation" as const, id }, text: id, project, createdAt: null });
		const stub: ClaudeMemConnector = {
			search: () => Promise.resolve({ ok: true, value: [item("a", "hermes"), item("b", "cursor"), item("c", null)] }),
			timeline: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveObservations: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveSessionSummary: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			saveMemory: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
			sessionStart: () => Promise.resolve({ ok: false, error: { kind: "network", message: "unused" } }),
		};
		const reply = await recallMemories(hsDeps(seededHs(), { claudeMem: cmPort("ENFORCE", stub) }), "quote", "hermes");
		expect((reply.claudeMem ?? []).map((entry) => entry.provenance.id).sort()).toEqual(["a", "c"]);
	});

	test("no claudeMem dep at all: the pre-W3 shape, no groups key", async () => {
		const reply = await recallMemories(hsDeps(seededHs()), "quote", "hermes");
		expect("groups" in reply).toBe(false);
		expect("claudeMem" in reply).toBe(false);
	});
});

describe("claude-mem status reading (memory-health surface)", () => {
	const probeWith = (fake: ClaudeMemFake) => async () => {
		const connector = fakeConnector(fake);
		const out = await connector.timeline(1);
		return out.ok ? { ok: true as const, value: out.value } : out;
	};

	test("unconfigured: engaged mode, no credential", async () => {
		const status = await claudeMemPlaneStatus({ mode: "enforce", config: null });
		expect(status.state).toBe("NOT_CONFIGURED");
		expect(status.configured).toBe(false);
		expect(status.account).toBe("unknown");
		expect(status.probe).toBeNull();
	});

	test("disabled: the kill switch, distinct from unconfigured", async () => {
		const status = await claudeMemPlaneStatus({ mode: "off", config: null });
		expect(status.state).toBe("DISABLED");
		expect(status.configured).toBe(false);
		expect(status.message).toContain("off");
	});

	test("shadow with an empty account: connected, account empty (no sync yet) — not an error", async () => {
		const fake = new ClaudeMemFake();
		fake.emptyAccount = true;
		const status = await claudeMemPlaneStatus({ mode: "shadow", config: CM_CONFIG }, probeWith(fake));
		expect(status.state).toBe("SHADOW");
		expect(status.configured).toBe(true);
		expect(status.account).toBe("empty");
		expect(status.probe).toEqual({ ok: true });
		expect(status.message).toBe("connected, account empty (no sync yet)");
	});

	test("shadow with synced memories: account non-empty", async () => {
		const fake = new ClaudeMemFake();
		const status = await claudeMemPlaneStatus({ mode: "shadow", config: CM_CONFIG }, probeWith(fake));
		expect(status.account).toBe("non-empty");
		expect(status.probe).toEqual({ ok: true });
	});

	test("error: probe failure is its own reading, with the error kind", async () => {
		const fake = new ClaudeMemFake();
		fake.failWith = 401;
		const status = await claudeMemPlaneStatus({ mode: "enforce", config: { ...CM_CONFIG, mode: "enforce" } }, probeWith(fake));
		expect(status.state).toBe("ENFORCE");
		expect(status.configured).toBe(true);
		expect(status.account).toBe("error");
		expect(status.probe).toEqual({ ok: false, error_kind: "auth" });
	});

	test("a probe that throws a non-timeout error reads network, not timeout (F-10); a hanging probe reads timeout", async () => {
		const threw = await claudeMemPlaneStatus({ mode: "shadow", config: CM_CONFIG }, () => Promise.reject(new Error("boom")));
		expect(threw.account).toBe("error");
		expect(threw.probe).toEqual({ ok: false, error_kind: "network" });
		const hung = await claudeMemPlaneStatus({ mode: "shadow", config: CM_CONFIG }, () => new Promise(() => {}), 25);
		expect(hung.account).toBe("error");
		expect(hung.probe).toEqual({ ok: false, error_kind: "timeout" });
	});

	test("configured without a probe: account unknown, probe null", async () => {
		const status = await claudeMemPlaneStatus({ mode: "shadow", config: CM_CONFIG });
		expect(status.account).toBe("unknown");
		expect(status.probe).toBeNull();
	});
});

describe("W4.4 governance: scope grants and withholding over the recall leg", () => {
	function stubConnector(items: ClaudeMemItem[]): ClaudeMemConnector {
		const reply = async (): Promise<{ ok: true; value: never[] }> => ({ ok: true, value: [] });
		return {
			search: async () => ({ ok: true, value: items }),
			timeline: reply,
			saveObservations: reply,
			saveSessionSummary: reply,
			saveMemory: reply,
			sessionStart: reply,
		} as unknown as ClaudeMemConnector;
	}

	function cmItem(id: string, project: string | null): ClaudeMemItem {
		return { provenance: { plane: "claude-mem", kind: "observation", id }, text: `text of ${id}`, project, createdAt: null };
	}

	const ITEMS: ClaudeMemItem[] = [cmItem("obs-omp", "omp"), cmItem("obs-muse", "muse"), cmItem("obs-demo", "demo"), cmItem("obs-none", null)];

	const OMP_SCOPE: MemoryScopeConfig = {
		registry: new Map([["agent:omp", { scope: "agent:omp", kind: "agent", owner: "omp", bank: null }]]),
		grants: [],
	};

	test("without governance the W3 per-surface rule decides alone", async () => {
		const out = await claudeMemRecallGroups({ state: "SHADOW", connector: stubConnector(ITEMS) }, "q", 2000, "muse");
		expect(out?.items.map((item) => item.provenance.id)).toEqual(["obs-muse", "obs-demo", "obs-none"]);
	});

	test("a registered scope without a grant is refused; a grant serves it", async () => {
		const refused = await claudeMemRecallGroups(
			{ state: "SHADOW", connector: stubConnector(ITEMS), governance: { scope: OMP_SCOPE, withheldIds: new Set(), withholdingBroken: false } },
			"q",
			2000,
			"muse",
		);
		expect(refused?.items.map((item) => item.provenance.id)).toEqual(["obs-muse", "obs-demo", "obs-none"]);

		const grantedScope: MemoryScopeConfig = {
			registry: OMP_SCOPE.registry,
			grants: [{ scope: "agent:omp", grantee: "muse", access: "read", granted_by: "test", granted_at: "2026-12-30T00:00:00Z" }],
		};
		const granted = await claudeMemRecallGroups(
			{ state: "SHADOW", connector: stubConnector(ITEMS), governance: { scope: grantedScope, withheldIds: new Set(), withholdingBroken: false } },
			"q",
			2000,
			"muse",
		);
		expect(granted?.items.map((item) => item.provenance.id)).toEqual(["obs-omp", "obs-muse", "obs-demo", "obs-none"]);
	});

	test("a withheld id is dropped before serving, and a broken mapping serves nothing", async () => {
		const withheld = await claudeMemRecallGroups(
			{ state: "SHADOW", connector: stubConnector(ITEMS), governance: { scope: MEMORY_SCOPE_EMPTY, withheldIds: new Set(["obs-demo"]), withholdingBroken: false } },
			"q",
			2000,
			"muse",
		);
		expect(withheld?.items.map((item) => item.provenance.id)).toEqual(["obs-muse", "obs-none"]);

		const broken = await claudeMemRecallGroups(
			{ state: "SHADOW", connector: stubConnector(ITEMS), governance: { scope: MEMORY_SCOPE_EMPTY, withheldIds: new Set(), withholdingBroken: true } },
			"q",
			2000,
			"muse",
		);
		expect(broken?.items).toEqual([]);
	});
});
