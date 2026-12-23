/**
 * Diff-risk memory (J6: F33) at the service seam, over a fake ledger: gate runs recorded once per change and gate, the shape (never the paths) stored, advice insufficient then strict as observations
 * accumulate, a gate filter, and repository scope.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
const BIG_DEPS = [{ path: "package.json", additions: 60, deletions: 60 }, { path: "src/secret-name.ts", additions: 10, deletions: 10 }];
const SMALL = [{ path: "docs/a.md", additions: 3, deletions: 1 }];

function world(env: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_DIFF_RISK: "on", ...env }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
let n = 0;
const run = (substrate: Substrate, outcome: string, files = BIG_DEPS, over: Record<string, unknown> = {}) => substrate.diffRiskRecordReply(OMP, { ref: `pr-${++n}`, gate: "ci", outcome, files, ...over });

describe("diff_risk_record", () => {
	test("off, unauthenticated and malformed are refused typed", async () => {
		expect((await world({ SUBSTRATE_DIFF_RISK: "off" }).substrate.diffRiskRecordReply(OMP, { ref: "r", gate: "ci", outcome: "pass", files: SMALL })).body).toMatchObject({ error: "diff-risk.disabled" });
		const { substrate } = world();
		expect((await substrate.diffRiskRecordReply({ surface: null }, { ref: "r", gate: "ci", outcome: "pass", files: SMALL })).status).toBe(401);
		expect((await substrate.diffRiskRecordReply(OMP, { ref: "r", gate: "ci", outcome: "maybe", files: SMALL })).status).toBe(400);
		expect((await substrate.diffRiskRecordReply(OMP, { ref: "r", gate: "ci", outcome: "pass", files: [] })).status).toBe(400);
	});

	test("one note per change and gate: the shape and outcome stored, the paths never; a retry is a no-op", async () => {
		const { substrate, ledger } = world();
		const first = await substrate.diffRiskRecordReply(OMP, { ref: "pr-1", gate: "ci", outcome: "fail", files: BIG_DEPS, reason: "tests red" });
		expect(first.body).toMatchObject({ ok: true, deduplicated: false, shape: "m|2-5|deps" });
		expect((await substrate.diffRiskRecordReply(OMP, { ref: "pr-1", gate: "ci", outcome: "pass", files: BIG_DEPS })).body).toMatchObject({ deduplicated: true });
		expect((await substrate.diffRiskRecordReply(OMP, { ref: "pr-1", gate: "review", outcome: "pass", files: BIG_DEPS })).body).toMatchObject({ deduplicated: false });
		const notes = ledger.byAction("diff.risk.record");
		expect(notes).toHaveLength(2);
		expect(notes[0]).toMatchObject({ surface: "omp", session_id: "diff-risk" });
		expect(notes[0]?.payload).toMatchObject({ outcome: "fail", key: "m|2-5|deps", classes: ["deps"], reason: "tests red" });
		expect(JSON.stringify(notes)).not.toContain("secret-name");
	});

	test("a repository outside the caller's grant is refused", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world(scope);
		expect((await run(substrate, "pass", SMALL, { repo: "owner/b" })).status).toBe(403);
		expect((await run(substrate, "pass", SMALL, { repo: "owner/a" })).status).toBe(200);
	});

	test("a ledger error is 503, never a recorded observation", async () => {
		const { substrate, ledger } = world();
		ledger.failQuery = "ledger down";
		expect((await run(substrate, "pass")).status).toBe(503);
	});
});

describe("diff_risk", () => {
	test("no observations is insufficient; the shape comes back so the caller sees what was judged", async () => {
		const { substrate } = world();
		const reply = await substrate.diffRiskReply(OMP, { files: BIG_DEPS });
		expect(reply.body).toMatchObject({ strictness: "insufficient", shape: { key: "m|2-5|deps" }, window: 500, baseline: { samples: 0 } });
	});

	test("a shape that keeps failing becomes strict against the baseline of everything else, and by gate", async () => {
		const { substrate } = world();
		for (let i = 0; i < 10; i++) await run(substrate, i < 7 ? "fail" : "pass");
		for (let i = 0; i < 40; i++) await run(substrate, i < 2 ? "fail" : "pass", SMALL);
		const reply = await substrate.diffRiskReply(OMP, { files: BIG_DEPS });
		expect(reply.body).toMatchObject({ strictness: "strict", basis: "exact", exact: { samples: 10, failures: 7, rate: 0.7 }, baseline: { samples: 50, failures: 9 } });
		expect((reply.body["by_gate"] as Array<{ gate: string }>).map((g) => g.gate)).toEqual(["ci"]);
		expect((await substrate.diffRiskReply(OMP, { files: SMALL })).body).toMatchObject({ strictness: "relaxed" });
		expect((await substrate.diffRiskReply(OMP, { files: BIG_DEPS, gate: "review" })).body).toMatchObject({ strictness: "insufficient" });
	});

	test("under repository scope only observations of granted repositories count", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const { substrate } = world(scope);
		for (let i = 0; i < 9; i++) await substrate.diffRiskRecordReply({ surface: "muse" }, { ref: `b-${i}`, gate: "ci", outcome: "fail", files: BIG_DEPS, repo: "owner/b" });
		expect((await substrate.diffRiskReply({ surface: "muse" }, { files: BIG_DEPS })).body).toMatchObject({ exact: { samples: 9 } });
		expect((await substrate.diffRiskReply(OMP, { files: BIG_DEPS })).body).toMatchObject({ exact: { samples: 0 }, strictness: "insufficient" });
		expect((await substrate.diffRiskReply(OMP, { files: BIG_DEPS, repo: "owner/b" })).body).toMatchObject({ exact: { samples: 0 } });
	});

	test("malformed arguments are refused", async () => {
		const { substrate } = world();
		expect((await substrate.diffRiskReply(OMP, { files: [] })).status).toBe(400);
		expect((await substrate.diffRiskReply(OMP, { files: SMALL, gate: "BAD GATE" })).status).toBe(400);
		expect((await substrate.diffRiskReply(OMP, { files: SMALL, repo: "nope" })).status).toBe(400);
		expect((await substrate.diffRiskReply({ surface: null }, { files: SMALL })).status).toBe(401);
	});
});
