import { describe, expect, test } from "bun:test";
import { redact, setExtraRedaction } from "../../../redact.ts";
import type { ServerContext } from "../../engine/types.ts";
import { AuditGaps, GAP, RECHECK_MS, type AuditSink, type LateRecord } from "./audit-gaps.ts";
import { EXPOSURE } from "./exposures.ts";
import { ELEVATION, elevationAllows } from "./grants.ts";
import { AuthFailures, LOCKED_MS } from "./lockout.ts";
import { backtrackingRisk, RULE, SHADOW_MS } from "./runtime-rules.ts";
import { REVOCATION } from "./revocation.ts";
import { ROTATION } from "./rotation.ts";
import { forgetSeat, SEAT } from "./seats.ts";
import { TENANT } from "./tenants.ts";
import { DAY, digest, HOUR, OMP, OPERATOR, ok, read, world, type World } from "./testkit.ts";

describe("redaction rules", () => {
	test("an active rule that the runtime pass applies is not retired by the sweep", async () => {
		const w = world();
		const made = ok(await w.h.create(OMP, RULE, { ruleName: "acme-key", pattern: "zz9-[A-Za-z0-9]{12,40}", fixtures: [{ text: "key zz9-AAAAAAAAAAAA", matches: true }, { text: "an ordinary sentence", matches: false }] }));
		w.advance(SHADOW_MS);
		ok(await w.h.act(OPERATOR, RULE, made.key, "activate"));
		setExtraRedaction((text) => w.identity.rules.apply(text));
		try {
			await w.h.sweep();
			expect((await read(w, RULE, made.key)).state).toBe("active");
			expect(redact("see zz9-BBBBBBBBBBBB")).toBe("see [REDACTED]");
		} finally {
			setExtraRedaction(null);
		}
	});

	test("shapes that backtrack polynomially or through optional chains are refused", () => {
		expect(backtrackingRisk("a*a*a*b")).not.toBeNull();
		expect(backtrackingRisk("q{0,500}q{0,500}z")).not.toBeNull();
		expect(backtrackingRisk(`${"a?".repeat(30)}${"a".repeat(30)}`)).not.toBeNull();
		expect(backtrackingRisk("(?:sk|pk)-[a-z0-9]{8,}?x?")).toBeNull();
	});
});

describe("elevation", () => {
	test("a surface raised to operator by an elevation approves nothing, and the data plane tools are never elevated", async () => {
		const w = world();
		const made = ok(await w.h.create(OMP, ELEVATION, { operations: ["memory_forget"], reason: "cleanup", minutes: 30 }));
		const raised = { surface: "codex" as const, isOperator: true, isServer: false };
		expect((await w.h.act(raised, ELEVATION, made.key, "approve")).ok).toBe(false);
		expect((await w.h.create(OMP, ELEVATION, { operations: ["dataplane_act"], reason: "approvals", minutes: 30 })).ok).toBe(false);
		ok(await w.h.act(OPERATOR, ELEVATION, made.key, "approve"));
		expect(await elevationAllows(w.context, "omp", "dataplane_act")).toBe(false);
	});
});

describe("guest seat purge", () => {
	test("superseded rows are purged once and do not hold the seat or hide the rows behind them", async () => {
		const rows = new Map<string, string | null>();
		for (let index = 0; index < 60; index += 1) rows.set(`m${String(index).padStart(3, "0")}`, "m999");
		rows.set("m100", null);
		const planned = new Set<string>();
		const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
			if (strings.join("?").includes("count(*)")) return [{ n: [...rows.values()].filter((by) => by === null).length }];
			const after = String(values[1]);
			return [...rows.keys()].sort().filter((id) => id > after && !rows.get(id)?.startsWith("forgotten:")).slice(0, 50).map((id) => ({ id }));
		};
		const marker = `forgotten:fg_${"a".repeat(26)}`;
		let ids: readonly string[] = [];
		const context = {
			deps: { sql, substrate: { index: { readEntry: async (id: string) => ({ id, superseded_by: rows.get(id) ?? undefined, scope: "global", kind: "fact", writer: "guest-01" }) } } },
			features: {
				create: async (_feature: string, input: { entryIds: string[] }) => {
					ids = input.entryIds;
					for (const id of ids) planned.add(id);
					return { ok: true, record: { key: "job", state: "PLANNED" } };
				},
				act: async () => {
					for (const id of ids) if (rows.get(id) === null) rows.set(id, marker);
					return { ok: true };
				},
				get: async () => ({ state: "COMPLETE", data: { layers: [] } }),
			},
		} as unknown as ServerContext;
		expect(await forgetSeat(context, "guest-01")).toEqual({ memoryEntries: 0, bankDocuments: 0 });
		expect(planned.size).toBe(61);
	});
});

describe("audit gaps", () => {
	test("a late record backfilled long ago is not looked for again", async () => {
		const records: LateRecord[] = [];
		const sink: AuditSink = {
			append: async (record) => {
				records.push(record);
				return true;
			},
			present: async (markers) => new Set(markers.filter((marker) => records.some((record) => record.reason.includes(marker)))),
		};
		const w = world({ audit: sink });
		await w.identity.gaps.unwritten(w.context, { surface: "omp", tool: "memory_search" });
		await w.h.sweep();
		w.advance(RECHECK_MS + HOUR);
		records.length = 0;
		await w.h.sweep();
		expect((await w.h.features.list(GAP)).map((record) => record.state)).toEqual(["backfilled"]);
	});

	test("concurrent flushes store every buffered gap", async () => {
		const w = world();
		const gaps = new AuditGaps();
		const stored: string[] = [];
		let down = true;
		const context = {
			...w.context,
			features: {
				...w.context.features,
				create: async (_feature: string, input: { tool: string }) => {
					await Promise.resolve();
					if (down) return { ok: false, error: "down" };
					stored.push(input.tool);
					return { ok: true };
				},
			},
		} as unknown as ServerContext;
		await gaps.unwritten(context, { surface: "omp", tool: "memory_search" });
		await gaps.unwritten(context, { surface: "omp", tool: "graph_get" });
		down = false;
		await Promise.all([gaps.flush(context), gaps.flush(context)]);
		expect(stored).toEqual(["memory_search", "graph_get"]);
	});
});

describe("exposures", () => {
	const secret = `ghp_${"a1".repeat(18)}`;
	const found = (w: World, span: string, sourceEventId: string) => w.identity.exposures.report(w.context, { writer: "omp", rules: ["github"], span, sourceEventId, detectedBy: "event-gate" });

	test("one secret in different texts is one incident", async () => {
		const w = world();
		const first = await found(w, `deploy with ${secret} now`, "a");
		expect(await found(w, `retrying: ${secret}`, "b")).toBe(first);
	});

	test("an incident with no credential digest is not closed by an earlier, unrelated revocation", async () => {
		const w = world();
		const revocation = ok(await w.h.create(OMP, REVOCATION, { credentialDigest: digest("omp"), reason: "old" }));
		w.advance(HOUR);
		const key = (await found(w, secret, "a")) ?? "";
		ok(await w.h.act(OMP, EXPOSURE, key, "acknowledge"));
		expect((await w.h.act(OMP, EXPOSURE, key, "link", { revocationKey: revocation.key })).ok).toBe(false);
		expect((await w.h.act(OPERATOR, EXPOSURE, key, "link", { revocationKey: revocation.key })).ok).toBe(false);
	});
});

describe("rotation", () => {
	test("a plan with a mistyped new digest can be withdrawn and the credential rotated again", async () => {
		const w = world();
		const typo = ok(await w.h.create(OMP, ROTATION, { surface: "omp", oldDigest: digest("omp"), newDigest: "f".repeat(64), windowMinutes: 60 }));
		ok(await w.h.act(OMP, ROTATION, typo.key, "withdraw"));
		const next = ok(await w.h.create(OMP, ROTATION, { surface: "omp", oldDigest: digest("omp"), newDigest: digest("ompTwo"), windowMinutes: 60 }));
		expect((await read(w, ROTATION, next.key)).state).toBe("dual_accept");
	});
});

describe("lockout", () => {
	test("a replica that did not release a lockout throttles the source again after it passed", async () => {
		const w = world();
		const first = new AuthFailures();
		const second = new AuthFailures();
		const call = { address: "203.0.113.9", reason: "unknown-bearer" as const };
		for (let n = 0; n < 101; n += 1) await first.refused(w.context, call);
		await second.admit(w.context, { address: call.address, surface: null });
		expect(await second.admit(w.context, { address: call.address, surface: null })).not.toBeNull();
		w.advance(LOCKED_MS + 1_000);
		let throttle = null;
		for (let n = 0; n < 31; n += 1) throttle = await second.refused(w.context, call);
		expect(throttle).not.toBeNull();
	});
});

describe("replayed creates", () => {
	test("a different allowance or seat assignment under the same key is a conflict", async () => {
		const w = world();
		const day = { kind: "day", tenant: "friend", day: "2026-03-02", perDay: { read: 1, write: 1, coordination: 1 }, maxStoredItems: 1 };
		ok(await w.h.create(OPERATOR, TENANT, day));
		ok(await w.h.create(OPERATOR, TENANT, day));
		expect(await w.h.create(OPERATOR, TENANT, { ...day, maxStoredItems: 2 })).toMatchObject({ ok: false, code: "dataplane.conflict" });
		const seat = { seat: "guest-01", tenant: "friend", tokenDigest: digest("guest"), expiresAt: new Date(w.now().getTime() + DAY).toISOString() };
		ok(await w.h.create(OPERATOR, SEAT, seat));
		expect(await w.h.create(OPERATOR, SEAT, { ...seat, tenant: "acme" })).toMatchObject({ ok: false, code: "dataplane.conflict" });
	});
});
