import { AuditUnavailableError } from "@substrate/audit";
import { describe, expect, test } from "bun:test";
import { auditToolCalls } from "../../../observe.ts";
import { GAP, type AuditSink, type LateRecord } from "./audit-gaps.ts";
import { EXPOSURE } from "./exposures.ts";
import { backtrackingRisk, RULE, SHADOW_MS } from "./runtime-rules.ts";
import { ROTATION } from "./rotation.ts";
import { CODEX, digest, OMP, OPERATOR, ok, read, TOKENS, world, type World } from "./testkit.ts";

async function incident(w: World, key: string | null) {
	const answer = await w.h.query(OPERATOR, EXPOSURE, "incident", { key: key ?? "" });
	if (!answer.ok) throw new Error(answer.error);
	return (answer.result as { incident: { state: string; sightings: number } }).incident;
}
const detection = { writer: "omp", rules: ["github"], span: "synthetic-span", detectedBy: "event-gate" as const };

describe("CF-IDENTITY-14 exposure incidents", () => {
	test("Given a configured bearer pasted without context into an event summary, when stored, then it is scrubbed and an exposure opens.", async () => {
		const w = world();
		const summary = await w.identity.exposures.scrub(w.context, `deployed with ${TOKENS.codex} today`, "omp", "evt-1");
		expect(summary).toBe("deployed with [REDACTED] today");
		const records = await w.h.features.list(EXPOSURE, { keyPrefix: "exp:" });
		expect(records).toMatchObject([{ state: "open", data: { writer: "omp", credentialDigest: digest("codex") } }]);
		expect(JSON.stringify(records)).not.toContain(TOKENS.codex);
		expect(w.actions()).toContain("identity.exposure.opened");
	});

	test("Given the same secret written five times, when detected, then one incident counts five sightings.", async () => {
		const w = world();
		let key: string | null = null;
		for (let write = 1; write <= 5; write += 1) key = await w.identity.exposures.report(w.context, { ...detection, sourceEventId: `evt-${write}` });
		expect(await w.h.features.list(EXPOSURE, { keyPrefix: "exp:" })).toHaveLength(1);
		expect((await incident(w, key)).sightings).toBe(5);
	});

	test("Given an exposure linked to an unfinished rotation, when resolve is requested, then it is refused.", async () => {
		const w = world();
		await w.identity.exposures.scrub(w.context, `token ${TOKENS.omp}`, "omp", "evt-1");
		const [record] = await w.h.features.list(EXPOSURE, { keyPrefix: "exp:" });
		const key = record?.key ?? "";
		const rotation = ok(await w.h.create(OMP, ROTATION, { surface: "omp", oldDigest: digest("omp"), newDigest: digest("ompTwo"), windowMinutes: 60 }));
		ok(await w.h.act(OMP, EXPOSURE, key, "acknowledge"));
		ok(await w.h.act(OMP, EXPOSURE, key, "link", { rotationKey: rotation.key }));
		const outcome = await w.h.act(OMP, EXPOSURE, key, "resolve");
		expect(outcome.ok === false && outcome.error).toContain("not completed");
		expect((await w.h.act(CODEX, EXPOSURE, key, "resolve")).ok).toBe(false);
	});
});

const fixtures = [
	{ text: "key zz9-AAAAAAAAAAAA", matches: true },
	{ text: "an ordinary sentence", matches: false },
];
const propose = (w: World, pattern: string, given = fixtures) => w.h.create(OMP, RULE, { ruleName: "acme-key", pattern, fixtures: given });

describe("CF-IDENTITY-15 runtime redaction rules", () => {
	test("Given an active rule, when text of that shape is written, then it is redacted without a restart.", async () => {
		const w = world();
		const made = ok(await propose(w, "zz9-[A-Za-z0-9]{12,40}"));
		expect((await read(w, RULE, made.key)).state).toBe("shadow");
		expect(w.identity.rules.apply("see zz9-BBBBBBBBBBBB")).toBe("see zz9-BBBBBBBBBBBB");
		expect((await w.h.act(OPERATOR, RULE, made.key, "activate")).ok).toBe(false);
		w.advance(SHADOW_MS);
		ok(await w.h.act(OPERATOR, RULE, made.key, "activate"));
		w.advance(60_000);
		expect(w.identity.rules.apply("see zz9-BBBBBBBBBBBB")).toBe("see [REDACTED]");
	});

	test("Given a pattern with catastrophic backtracking, when proposed, then it is rejected.", async () => {
		const w = world();
		const made = ok(await propose(w, "((a+))+$", [{ text: "aaaa", matches: true }, { text: "b", matches: false }]));
		expect((await read(w, RULE, made.key)).state).toBe("rejected");
		expect(backtrackingRisk("(a|aa)*x")).not.toBeNull();
		expect(backtrackingRisk("zz9-[A-Za-z0-9+*]{12,40}")).toBeNull();
	});

	test("Given a fixture that is itself caught by a high-confidence built-in rule, when proposed, then it is refused.", async () => {
		const w = world();
		const shaped = `ghp_${"a1".repeat(18)}`;
		const outcome = await propose(w, "ghp_[a-z0-9]{36}", [{ text: shaped, matches: true }, { text: "plain", matches: false }]);
		expect(outcome.ok === false && outcome.code).toBe("dataplane.refused");
	});
});

function sink() {
	const records: LateRecord[] = [];
	const state = { down: false };
	const audit: AuditSink = {
		append: async (record) => {
			if (state.down) return false;
			records.push(record);
			return true;
		},
		present: async (markers) => new Set(markers.filter((marker) => records.some((record) => record.reason.includes(marker)))),
	};
	return { records, state, audit };
}

/** Runs the server's audit gate over one call with a sink that refuses, wired to the gap recorder. */
async function callWithFullDisk(w: World, tool: string) {
	const pending: Promise<void>[] = [];
	const observability = {
		audit: {
			append: async (input: { mode: string }) => {
				if (input.mode === "fail-closed") throw new AuditUnavailableError(tool, "disk full");
				return { written: false };
			},
		},
		instruments: { recordAudit: () => {}, recordToolCall: () => {} },
		onAuditUnwritten: (info: { tool: string; surface: string }) => {
			pending.push(w.identity.gaps.unwritten(w.context, { ...info, args: { query: "x" } }));
		},
	} as unknown as Parameters<typeof auditToolCalls>[0];
	const outcome = await auditToolCalls(observability, "omp", [{ id: 1, tool, args: { query: "x" } }]);
	await Promise.all(pending);
	return outcome;
}

describe("CF-IDENTITY-16 unaudited calls", () => {
	test("Given the audit disk is full, when a read tool is called, then the call proceeds and a gap row is kept.", async () => {
		const w = world();
		const outcome = await callWithFullDisk(w, "memory_search");
		expect(outcome.denials.size).toBe(0);
		expect(await w.h.features.list(GAP)).toMatchObject([{ state: "missing", data: { surface: "omp", tool: "memory_search" } }]);
	});

	test("Given the sink recovers, when swept twice, then one late record is appended per gap.", async () => {
		const s = sink();
		s.state.down = true;
		const w = world({ audit: s.audit });
		await callWithFullDisk(w, "memory_search");
		w.advance(1_000);
		await callWithFullDisk(w, "graph_get");
		await w.h.sweep();
		s.state.down = false;
		await w.h.sweep();
		await w.h.sweep();
		expect(s.records).toHaveLength(2);
		expect((await w.h.features.list(GAP)).map((record) => record.state)).toEqual(["backfilled", "backfilled"]);
	});

	test("Given a fail-closed tool, when the sink refuses, then the call is denied and no gap is recorded.", async () => {
		const w = world();
		const outcome = await callWithFullDisk(w, "graph_claim");
		expect(outcome.denials.size).toBe(1);
		expect(await w.h.features.list(GAP)).toHaveLength(0);
	});
});
