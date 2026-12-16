import { describe, expect, test } from "bun:test";
import { chainBriefTrace, composeBrief, freshnessHeaderLines, hindsightBankLines, isBriefTraceId, MAX_BRIEF_TRACE_PAST, mintBriefTraceId, toDate, validateWarehouseSnapshot } from "./brief.ts";

describe("toDate", () => {
	test("reads a Greptime millisecond epoch, which arrives as an integer", () => {
		// Regression: new Date("1790186361859") is not new Date(1790186361859),
		// which rendered every brief timestamp as --:--.
		expect(toDate(1790186361859)?.toISOString()).toBe("2026-09-23T17:59:21.859Z");
	});

	test("disambiguates precision by magnitude", () => {
		const expected = "2026-09-23T17:59:21";
		expect(toDate(1790186361)?.toISOString()).toStartWith(expected); // seconds
		expect(toDate(1790186361859)?.toISOString()).toStartWith(expected); // millis
		expect(toDate(1790186361859 * 1e3)?.toISOString()).toStartWith(expected); // micros
		expect(toDate(1790186361859 * 1e6)?.toISOString()).toStartWith(expected); // nanos
	});

	test("still accepts ISO strings and Dates", () => {
		expect(toDate("2026-09-23T17:59:21.859Z")?.toISOString()).toBe("2026-09-23T17:59:21.859Z");
		const now = new Date();
		expect(toDate(now)).toBe(now);
	});

	test("returns null for junk rather than an Invalid Date", () => {
		expect(toDate("not-a-date")).toBeNull();
		expect(toDate(null)).toBeNull();
		expect(toDate(undefined)).toBeNull();
	});
});

describe("composeBrief", () => {
	test("degrades to a usable line when no store is configured", async () => {
		const brief = await composeBrief(
			{ repo: "swcstudiospace/autonogrammer", surface: "claude-code" },
			{ index: null, greptime: null },
		);
		expect(brief).toContain("## Substrate brief: swcstudiospace/autonogrammer");
		expect(brief).toContain("first claude-code session here");
	});

	test("says so when a graph id is not in the index", async () => {
		const brief = await composeBrief(
			{ repo: "r", graph_id: "ut-nope-00000000", surface: "hermes" },
			{ index: null, greptime: null },
		);
		expect(brief).toContain("not in the index yet");
	});

	test("never throws when a store fails — a blocked prompt is worse than a thin brief", async () => {
		const exploding = {
			getGraph: () => Promise.reject(new Error("postgres is down")),
			openGraphs: () => Promise.reject(new Error("postgres is down")),
			memoryForBrief: () => Promise.reject(new Error("postgres is down")),
		};
		const failed: string[] = [];
		const brief = await composeBrief(
			{ repo: "swcstudiospace/autonogrammer", graph_id: "ut-x", surface: "claude-code" },
			{ index: exploding as never, greptime: null },
			undefined,
			(source) => {
				failed.push(source);
			},
		);
		expect(brief).toContain("## Substrate brief:");
		expect(brief).toContain("not in the index yet");
		// Once per failed source, in section order (uplift-2 R1); no ledger, so no recent-actions read.
		expect(failed).toEqual(["graph", "open graphs", "memory"]);
	});
});

describe("docs-plane section", () => {
	const NOW = 1_700_000_000_000;
	const REQUEST = { repo: "r", surface: "claude-code" } as const;

	test("appears with all five lines when the reader returns data", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			docs: () => ({ planningHash: "ph-abc", changedPages: 3, lastStateReflectMs: NOW - 5 * 60_000, corpusFreshnessMs: NOW - 65 * 60_000 }),
		});
		expect(brief).toContain("docs-planning: ph-abc");
		expect(brief).toContain("docs-changed: 3");
		expect(brief).toContain("docs-reflect: 5m ago");
		expect(brief).toContain("docs-corpus: 1h ago");
		expect(brief).toContain("Query planning docs with docs_search (graph mode).");
	});

	test("is absent when the reader is absent", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { now: () => NOW });
		expect(brief).not.toContain("docs-planning:");
		expect(brief).not.toContain("docs_search");
	});

	test("fails open when the reader throws — no section, no throw", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			docs: () => {
				throw new Error("ledger is down");
			},
		});
		expect(brief).toContain("## Substrate brief: r");
		expect(brief).not.toContain("docs-planning:");
	});
});

describe("anda section (A1)", () => {
	const NOW = 1_700_000_000_000;
	const REQUEST = { repo: "r", surface: "claude-code" } as const;

	test("appears with three lines when the reader reports a configured nexus", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			anda: () => ({ lifecycle: "ready", version: "2.1.0", lastLatencyMs: 42 }),
		});
		expect(brief).toContain("anda: ready");
		expect(brief).toContain("anda-version: 2.1.0");
		expect(brief).toContain("anda-latency: 42ms");
	});

	test("is absent when unconfigured or throwing — byte-identical for absent", async () => {
		const expected = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { now: () => NOW });
		for (const anda of [() => ({ lifecycle: "unconfigured", version: null, lastLatencyMs: null }), () => { throw new Error("nexus down"); }]) {
			const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { now: () => NOW, anda });
			expect(brief).toBe(expected);
			expect(brief).not.toContain("anda:");
		}
	});

	test("null fields render as unknown, never a health claim", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			anda: () => ({ lifecycle: "degraded", version: null, lastLatencyMs: null }),
		});
		expect(brief).toContain("anda: degraded");
		expect(brief).toContain("anda-version: unknown");
		expect(brief).toContain("anda-latency: unknown");
	});

	test("A3: a non-ok dragonfly gate verdict names state and first reason in the heading", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, {
			now: () => NOW,
			dragonflyGate: () => ({ state: "degraded", reasons: ["memory headroom ratio at or above 0.80"] }),
		});
		expect(brief).toContain("dragonfly-gate: degraded (memory headroom ratio at or above 0.80)");
	});

	test("A3: ok/absent/throwing gate readers add no line", async () => {
		const expected = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { now: () => NOW });
		for (const dragonflyGate of [() => ({ state: "ok", reasons: [] }), () => null, () => { throw new Error("probe down"); }]) {
			const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { now: () => NOW, dragonflyGate });
			expect(brief).toBe(expected);
		}
	});
});

describe("B7: supersession chain in brief memory lines", () => {
	const entry = (over: Record<string, unknown>) => ({
		id: "m1", scope: "global", kind: "decision", text: "use pnpm", writer: "hermes", trust: "human-confirmed",
		actor: { surface: "hermes" }, version: 2, created: "2026-01-01T00:00:00.000Z", needs_reverification: false,
		reverify_after: null, expires_at: null, expired: false, ...over,
	});
	const indexWith = (entries: unknown[]) => ({
		getGraph: async () => null,
		openGraphs: async () => [],
		memoryForBrief: async () => entries,
	});

	test("a superseded entry names its replacement; a superseding entry names what it replaces", async () => {
		const brief = await composeBrief(
			{ repo: "r", surface: "claude-code" },
			{ index: indexWith([entry({ superseded_by: "m2" }), entry({ id: "m2", text: "use bun", supersedes: "m1" })]) as never, greptime: null },
		);
		expect(brief).toContain("use pnpm (hermes, human-confirmed, v2) — superseded by m2");
		expect(brief).toContain("use bun (hermes, human-confirmed, v2) — supersedes m1");
	});

	test("MF11: under enforce the older of two conflicting decisions is marked superseded; under shadow the brief is unchanged", async () => {
		const rows = [
			entry({ id: "m1", subject: "package manager", text: "use pnpm", created: "2026-01-01T00:00:00.000Z" }),
			entry({ id: "m2", subject: "Package Manager", text: "Use bun.", created: "2026-02-01T00:00:00.000Z" }),
		];
		const request = { repo: "r", surface: "claude-code" } as const;
		const plain = await composeBrief(request, { index: indexWith(rows) as never, greptime: null });
		const shadow = await composeBrief(request, { index: indexWith(rows) as never, greptime: null }, undefined, undefined, { contradictions: "shadow" });
		const enforced = await composeBrief(request, { index: indexWith(rows) as never, greptime: null }, undefined, undefined, { contradictions: "enforce" });
		expect(shadow).toBe(plain);
		expect(enforced).toContain("use pnpm (hermes, human-confirmed, v2) — superseded by m2");
		expect(enforced).toContain("Use bun. (hermes, human-confirmed, v2)");
		expect(enforced).not.toContain("Use bun. (hermes, human-confirmed, v2) — superseded");
	});

	test("no chain fields: the line is unchanged", async () => {
		const brief = await composeBrief(
			{ repo: "r", surface: "claude-code" },
			{ index: indexWith([entry({})]) as never, greptime: null },
		);
		expect(brief).toContain("use pnpm (hermes, human-confirmed, v2)");
		expect(brief).not.toContain("supersed");
	});
});

describe("D16: realm socket line", () => {
	const REQUEST = { repo: "r", surface: "claude-code" } as const;

	test("present and absent render one line; unresolved or throwing omit byte-identically", async () => {
		const up = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { realm: () => ({ present: true }) });
		expect(up).toContain("realm-socket: present");
		const down = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { realm: () => ({ present: false }) });
		expect(down).toContain("realm-socket: absent");
		const expected = await composeBrief(REQUEST, { index: null, greptime: null });
		for (const realm of [() => null, () => ({}), () => { throw new Error("fs down"); }]) {
			const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { realm });
			expect(brief).toBe(expected);
		}
	});
});

describe("E24: hindsight bank-coverage line", () => {
	const REQUEST = { repo: "r", surface: "claude-code" } as const;
	const health = (over: Record<string, unknown> = {}) => ({
		upstreamBanks: 5,
		truncated: false,
		drift: { missing: ["sub-a"], unconfigured: ["sub-x", "sub-y"], notChunks: [], more: 0 },
		...over,
	});

	test("a valid reading renders exactly one line with the counts", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { hindsightBanks: () => health() });
		expect(brief).toContain("hindsight-banks: 5 upstream, 1 missing, 2 unconfigured");
		expect(brief.split("\n").filter((line) => line.startsWith("hindsight-banks:"))).toHaveLength(1);
		expect(brief).not.toContain(", truncated");
	});

	test("a truncated listing appends the suffix", async () => {
		const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, { hindsightBanks: () => health({ truncated: true }) });
		expect(brief).toContain("hindsight-banks: 5 upstream, 1 missing, 2 unconfigured, truncated");
	});

	test("absent, throwing, or misshapen readers omit byte-identically", async () => {
		const expected = await composeBrief(REQUEST, { index: null, greptime: null });
		for (const hindsightBanks of [
			undefined,
			() => null,
			() => ({}),
			() => { throw new Error("probe down"); },
			() => health({ upstreamBanks: null }),
			() => health({ upstreamBanks: "5" }),
			() => health({ drift: null }),
			() => health({ drift: {} }),
			() => health({ drift: { missing: "sub-a", unconfigured: [] } }),
			() => health({ drift: { missing: [1], unconfigured: [] } }),
			() => health({ drift: { missing: [], unconfigured: [null] } }),
		]) {
			const options = hindsightBanks === undefined ? {} : { hindsightBanks };
			const brief = await composeBrief(REQUEST, { index: null, greptime: null }, undefined, undefined, options);
			expect(brief).toBe(expected);
		}
	});

	test("hindsightBankLines: one line for a valid reading, [] for every malformed shape, never throws", () => {
		expect(hindsightBankLines(undefined)).toEqual([]);
		expect(hindsightBankLines(() => { throw new Error("probe down"); })).toEqual([]);
		expect(hindsightBankLines(() => health())).toEqual(["hindsight-banks: 5 upstream, 1 missing, 2 unconfigured"]);
		expect(hindsightBankLines(() => health({ truncated: true }))).toEqual(["hindsight-banks: 5 upstream, 1 missing, 2 unconfigured, truncated"]);
		for (const reader of [
			() => null,
			() => 42,
			() => ({}),
			() => health({ upstreamBanks: null }),
			() => health({ drift: null }),
			() => health({ drift: { missing: [], unconfigured: "sub-x" } }),
			() => health({ drift: { missing: [1], unconfigured: [] } }),
		]) {
			expect(hindsightBankLines(reader)).toEqual([]);
		}
	});

	test("a relations bank with failed or pending work appends its clause; every other relations shape is byte-identical", () => {
		const relations = (entry: Record<string, unknown>) => health({ relationsBank: "sub-relations", banks: [entry] });
		const withWork = relations({ bank: "sub-relations", present: true, failedOperations: 3, pendingOperations: 1 });
		expect(hindsightBankLines(() => withWork)).toEqual(["hindsight-banks: 5 upstream, 1 missing, 2 unconfigured, relations 3 failed, 1 pending"]);
		const unchanged = [
			relations({ bank: "sub-relations", present: true, failedOperations: 0, pendingOperations: 0 }),
			relations({ bank: "sub-relations", present: true, failedOperations: null, pendingOperations: null }),
			relations({ bank: "sub-other", present: true, failedOperations: 3, pendingOperations: 1 }),
			health({ relationsBank: "sub-relations", banks: [] }),
			health({ banks: [{ bank: "sub-relations", present: true, failedOperations: 3, pendingOperations: 1 }] }),
			health({ relationsBank: 42, banks: [{ bank: "sub-relations", present: true, failedOperations: 3, pendingOperations: 1 }] }),
			health({ relationsBank: "", banks: [{ bank: "", present: true, failedOperations: 3, pendingOperations: 1 }] }),
			relations({ bank: "sub-relations", present: false, failedOperations: 3, pendingOperations: 1 }),
			relations({ bank: "sub-relations", present: null, failedOperations: 3, pendingOperations: 1 }),
		];
		for (const reading of unchanged) {
			expect(hindsightBankLines(() => reading)).toEqual(["hindsight-banks: 5 upstream, 1 missing, 2 unconfigured"]);
		}
	});
});

describe("how the brief reports a lease", () => {
	/** One graph, one node, with whatever lease the test wants on it. */
	function indexWith(node: Record<string, unknown>) {
		return {
			getGraph: async () => ({
				graph_id: "ut-1",
				repo: "swcstudiospace/agent-substrate",
				branch: "main",
				surface: "hermes",
				status: "In Progress",
				pr_url: null,
				nodes: [
					{
						graph_id: "ut-1",
						node_id: "n2",
						linear_identifier: "SPE-4792",
						state: "started",
						lease_epoch: 1,
						...node,
					},
				],
				steps: [],
				edges: [],
			}),
			openGraphs: async () => [],
			memoryForBrief: async () => [],
		};
	}

	async function briefFor(node: Record<string, unknown>): Promise<string> {
		return composeBrief(
			{ repo: "swcstudiospace/agent-substrate", graph_id: "ut-1", surface: "omp" },
			{ index: indexWith(node) as never, greptime: null },
		);
	}

	test("a live lease is reported as held, by whom, and since when", async () => {
		const brief = await briefFor({
			claimed_by: "hermes",
			claim_session: "sess-a",
			claimed_at: new Date(Date.now() - 300_000).toISOString(),
			lease_id: "lse_live",
			lease_expires_at: new Date(Date.now() + 600_000).toISOString(),
		});

		expect(brief).toContain("n2 SPE-4792 held by hermes 5 min ago");
	});

	test("a lapsed lease is reported as free, naming who was last there", async () => {
		// The line that matters most. Reading "started by hermes" off a lease that
		// expired half an hour ago keeps the next agent off a node it may have, which
		// is the deadlock leases exist to end — and it is exactly what the old brief said.
		const brief = await briefFor({
			claimed_by: "hermes",
			claim_session: "sess-dead",
			claimed_at: new Date(Date.now() - 7_200_000).toISOString(),
			lease_id: "lse_dead",
			lease_expires_at: new Date(Date.now() - 1_800_000).toISOString(),
		});

		expect(brief).toContain("n2 SPE-4792 free — hermes's lease expired 30 min ago");
		expect(brief).not.toContain("held by");
	});

	test("a claim from before leases existed lapses in the brief too", async () => {
		// A Phase 0 row: claimed_by and claimed_at, no lease columns. Held for one
		// default TTL, then reported free, so the index heals rather than stranding it.
		const brief = await briefFor({
			claimed_by: "omp",
			claim_session: null,
			claimed_at: new Date(Date.now() - 86_400_000).toISOString(),
			lease_id: null,
			lease_expires_at: null,
		});

		expect(brief).toContain("free — omp's lease expired");
	});

	test("a completed node reads as done whatever its lease said", async () => {
		const brief = await briefFor({ state: "completed", claimed_by: "hermes", lease_id: null, lease_expires_at: null });
		expect(brief).toContain("n2 SPE-4792 done (hermes)");
	});

	test("an unclaimed node is neither held nor stale", async () => {
		const brief = await briefFor({ claimed_by: null, claimed_at: null, lease_id: null, lease_expires_at: null });
		expect(brief).toContain("n2 SPE-4792 started");
		expect(brief).not.toContain("lease expired");
	});
});

describe("recent-actions quoting follows the ledger's dialect", () => {
	/** A ledger stub that records each statement and answers with no rows, with the dialect the client would report. */
	function ledger(escapesBackslashes: boolean) {
		const sent: string[] = [];
		const greptime = {
			escapesBackslashes,
			sql: async (statement: string) => {
				sent.push(statement);
				return [];
			},
		};
		return { sent, greptime };
	}

	test("a server that does not escape backslashes is asked for the repo with its backslash verbatim", async () => {
		const { sent, greptime } = ledger(false);
		await composeBrief({ repo: "acme\\app", surface: "cursor" }, { index: null, greptime: greptime as never }, undefined, undefined, { budgetMs: 0 });
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain(`"repo" = 'acme\\app'`);
		expect(sent[0]).not.toContain("\\\\");
	});

	test("a server that escapes backslashes is asked for the doubled form, which is what it stored", async () => {
		const { sent, greptime } = ledger(true);
		await composeBrief({ repo: "acme\\app", surface: "cursor" }, { index: null, greptime: greptime as never }, undefined, undefined, { budgetMs: 0 });
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContain(`"repo" = 'acme\\\\app'`);
	});
});

describe("freshness header (phase 93)", () => {
	const NOW = Date.parse("2026-11-29T10:00:00.000Z");
	const sources = { index: null, greptime: null };

	test("absent reader leaves the text exactly today's", async () => {
		const brief = await composeBrief({ repo: "r", surface: "omp" }, sources, undefined, undefined, { now: () => NOW });
		expect(brief).not.toContain("generated-at:");
		expect(brief).not.toContain("Freshness:");
	});

	test("a healthy reading adds parseable lines plus a human line", async () => {
		const seen: Array<[string, number]> = [];
		const brief = await composeBrief({ repo: "r", surface: "omp" }, sources, undefined, undefined, {
			now: () => NOW,
			freshness: {
				project: "acme/app",
				read: (project, nowMs) => {
					seen.push([project, nowMs]);
					return { lagMs: 60_000, asOf: "2026-11-29T09:59:00.000Z", degraded: false };
				},
			},
		});
		expect(seen).toEqual([["acme/app", NOW]]);
		expect(brief).toContain("generated-at: 2026-11-29T10:00:00.000Z");
		expect(brief).toContain("graph-as-of: 2026-11-29T09:59:00.000Z");
		expect(brief).toContain("ingest-lag-ms: 60000");
		expect(brief).toContain("Freshness: the graph is 1m behind, within budget (as of 2026-11-29T09:59:00.000Z).");
		expect(brief).not.toContain("STALE");
	});

	test("a stale reading labels the brief STALE with the as-of instant", async () => {
		const brief = await composeBrief({ repo: "r", surface: "omp" }, sources, undefined, undefined, {
			now: () => NOW,
			freshness: { project: "acme/app", read: () => ({ lagMs: 20 * 60_000, asOf: "2026-11-29T09:40:00.000Z", degraded: true }) },
		});
		expect(brief).toContain("graph-as-of: 2026-11-29T09:40:00.000Z");
		expect(brief).toContain("ingest-lag-ms: 1200000");
		expect(brief).toContain("Freshness: STALE — the graph is 20m behind (as of 2026-11-29T09:40:00.000Z).");
	});

	test("nothing waiting reads unknown, and a throwing reader still renders a brief", async () => {
		const quiet = await composeBrief({ repo: "r", surface: "omp" }, sources, undefined, undefined, {
			now: () => NOW,
			freshness: { project: "ghost", read: () => ({ lagMs: null, asOf: null, degraded: false }) },
		});
		expect(quiet).toContain("graph-as-of: unknown");
		expect(quiet).toContain("ingest-lag-ms: unknown");
		expect(quiet).toContain("Freshness: no unreflected changes; the graph is current.");
		const throwing = await composeBrief({ repo: "r", surface: "omp" }, sources, undefined, undefined, {
			now: () => NOW,
			freshness: {
				project: "ghost",
				read: () => {
					throw new Error("lag store down");
				},
			},
		});
		expect(throwing).toContain("ingest-lag-ms: unknown");
		expect(throwing).toContain("## Substrate brief:");
	});

	test("the header builder is fixed and parseable", () => {
		expect(freshnessHeaderLines(NOW, { lagMs: 3_600_000, asOf: "2026-11-29T09:00:00.000Z", degraded: false })).toEqual([
			"generated-at: 2026-11-29T10:00:00.000Z",
			"graph-as-of: 2026-11-29T09:00:00.000Z",
			"ingest-lag-ms: 3600000",
			"Freshness: the graph is 1h behind, within budget (as of 2026-11-29T09:00:00.000Z).",
		]);
	});
});

describe("warehouse snapshot (WH-10)", () => {
	const base = { database: "substrate_warehouse", tables: 2, totalRows: 14, newestIngestedAt: "2026-01-08 00:00:00", docsStale: 2 };

	test("carries docsProvenanceMissing when the reading provides it", () => {
		expect(validateWarehouseSnapshot({ ...base, docsProvenanceMissing: 7 })).toEqual({ ...base, docsProvenanceMissing: 7 });
	});

	test("defaults docsProvenanceMissing to 0 when the reading lacks it", () => {
		expect(validateWarehouseSnapshot(base)).toEqual({ ...base, docsProvenanceMissing: 0 });
		expect(validateWarehouseSnapshot({ ...base, docsProvenanceMissing: "x" })?.docsProvenanceMissing).toBe(0);
	});
});

describe("brief trace chain (phase 98 U1)", () => {
	test("minted ids match tr_ + 26 [0-9a-z] and differ per response", () => {
		const ids = new Set(Array.from({ length: 50 }, () => mintBriefTraceId()));
		expect(ids.size).toBe(50);
		for (const id of ids) expect(isBriefTraceId(id)).toBe(true);
		expect(isBriefTraceId("tr_SHORT")).toBe(false);
		expect(isBriefTraceId("xx_abcdefghijklmnopqrstuvwxyz")).toBe(false);
		expect(isBriefTraceId("tr_ABCDEFGHIJKLMNOPQRSTUVWXYZ")).toBe(false);
		expect(isBriefTraceId(42)).toBe(false);
		expect(isBriefTraceId(null)).toBe(false);
	});

	test("no linkage offered starts a fresh chain: a new id and an empty past", () => {
		const chain = chainBriefTrace();
		expect(isBriefTraceId(chain.trace_id)).toBe(true);
		expect(chain.past_trace_ids).toEqual([]);
		expect(chainBriefTrace({ last_trace_id: "junk", past_trace_ids: ["nope"] }).past_trace_ids).toEqual([]);
	});

	test("a last-seen id links in, order kept and de-duplicated", () => {
		const a = mintBriefTraceId();
		const b = mintBriefTraceId();
		expect(chainBriefTrace({ last_trace_id: a }).past_trace_ids).toEqual([a]);
		expect(chainBriefTrace({ last_trace_id: a, past_trace_ids: [a] }).past_trace_ids).toEqual([a]);
		expect(chainBriefTrace({ last_trace_id: b, past_trace_ids: [a, "junk", b] }).past_trace_ids).toEqual([a, b]);
	});

	test("the past is bounded to the last MAX_BRIEF_TRACE_PAST", () => {
		expect(MAX_BRIEF_TRACE_PAST).toBe(5);
		const ids = Array.from({ length: 7 }, () => mintBriefTraceId());
		expect(chainBriefTrace({ last_trace_id: ids[6], past_trace_ids: ids.slice(0, 6) }).past_trace_ids).toEqual(ids.slice(2));
	});
});
