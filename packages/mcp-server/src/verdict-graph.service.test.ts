/**
 * The verdict provenance graph (J4: F26) at the service seam, over a fake ledger: records written once on the provenance chain, integrity enforced against the graph as it stands, a trace across
 * loops and PRs, and repository scope hiding what the caller may not see.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
const MUSE = { surface: "muse" } as const;
const PR_A = "https://github.com/owner/a/pull/1";
const PR_B = "https://github.com/owner/b/pull/2";

function world(env: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_VERDICTS: "on", ...env }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const finding = (ref: string, over: Record<string, unknown> = {}) => ({ node_kind: "finding", ref, severity: "high", summary: "a real problem", ...over });

describe("verdict_record", () => {
	test("off, unauthenticated and malformed are refused typed", async () => {
		expect((await world({ SUBSTRATE_VERDICTS: "off" }).substrate.verdictRecordReply(MUSE, finding("F-1"))).body).toMatchObject({ error: "verdicts.disabled" });
		const { substrate } = world();
		expect((await substrate.verdictRecordReply({ surface: null }, finding("F-1"))).status).toBe(401);
		expect((await substrate.verdictRecordReply(MUSE, { node_kind: "finding", ref: "F-1" })).status).toBe(400);
	});

	test("a finding is written once on the provenance chain under the recorder's surface; the same ref again is a no-op", async () => {
		const { substrate, ledger } = world();
		expect((await substrate.verdictRecordReply(MUSE, finding("F-1"))).body).toMatchObject({ ok: true, deduplicated: false });
		expect((await substrate.verdictRecordReply(MUSE, finding("F-1"))).body).toMatchObject({ ok: true, deduplicated: true });
		const notes = ledger.byAction("verdict.record");
		expect(notes).toHaveLength(1);
		expect(notes[0]).toMatchObject({ surface: "muse", session_id: "verdict-provenance" });
	});

	test("a fix and a re-review must name findings that exist and a verdict needs a fix awaiting it", async () => {
		const { substrate } = world();
		await substrate.verdictRecordReply(MUSE, finding("F-1"));
		expect((await substrate.verdictRecordReply(OMP, { node_kind: "fix", ref: "X-1", fixes: ["GHOST"] })).status).toBe(409);
		expect((await substrate.verdictRecordReply(MUSE, { node_kind: "rereview", ref: "R-1", of: ["F-1"], outcome: "resolved" })).body).toMatchObject({ error: "verdicts.integrity" });
		expect((await substrate.verdictRecordReply(OMP, { node_kind: "fix", ref: "X-1", fixes: ["F-1"], change: "abc1234" })).status).toBe(200);
		expect((await substrate.verdictRecordReply(MUSE, { node_kind: "rereview", ref: "R-1", of: ["F-1"], outcome: "resolved" })).status).toBe(200);
		expect((await substrate.verdictRecordReply(MUSE, finding("X-1"))).status).toBe(409);
	});

	test("concurrent recorders of the same ref write one note", async () => {
		const { substrate, ledger } = world();
		await Promise.all([substrate.verdictRecordReply(MUSE, finding("F-1")), substrate.verdictRecordReply(OMP, finding("F-1"))]);
		expect(ledger.byAction("verdict.record")).toHaveLength(1);
	});

	test("a ledger error is 503, never a recorded verdict", async () => {
		const { substrate, ledger } = world();
		ledger.failQuery = "ledger down";
		expect((await substrate.verdictRecordReply(MUSE, finding("F-1"))).status).toBe(503);
	});
});

describe("verdict_trace", () => {
	async function story(substrate: Substrate) {
		await substrate.verdictRecordReply(MUSE, finding("F-1", { graph_id: "ut-verdict-g1", pr_url: PR_A }));
		await substrate.verdictRecordReply(MUSE, finding("F-2", { graph_id: "ut-verdict-g2", severity: "low" }));
		await substrate.verdictRecordReply(OMP, { node_kind: "fix", ref: "X-1", fixes: ["F-1"], graph_id: "ut-verdict-g1" });
		await substrate.verdictRecordReply(MUSE, { node_kind: "rereview", ref: "R-1", of: ["F-1"], outcome: "unresolved" });
	}

	test("exactly one of ref, graph_id or pr_url; unknown ref is not-found", async () => {
		const { substrate } = world();
		expect((await substrate.verdictTraceReply(MUSE, {})).status).toBe(400);
		expect((await substrate.verdictTraceReply(MUSE, { ref: "a", graph_id: "b" })).status).toBe(400);
		expect((await substrate.verdictTraceReply(MUSE, { ref: "nope" })).status).toBe(404);
	});

	test("a trace by ref, by loop and by PR returns the same connected provenance with statuses and blockers", async () => {
		const { substrate } = world();
		await story(substrate);
		const byRef = await substrate.verdictTraceReply(MUSE, { ref: "X-1" });
		const byPr = await substrate.verdictTraceReply(MUSE, { pr_url: PR_A });
		const byLoop = await substrate.verdictTraceReply(MUSE, { graph_id: "ut-verdict-g1" });
		for (const reply of [byRef, byPr, byLoop]) {
			expect((reply.body["nodes"] as Array<{ ref: string }>).map((node) => node.ref)).toEqual(["F-1", "R-1", "X-1"]);
			expect(reply.body["summary"]).toMatchObject({ findings: 1, by_status: { reopened: 1 }, open_blockers: ["F-1"] });
		}
		expect((await substrate.verdictTraceReply(MUSE, { graph_id: "ut-verdict-g2" })).body["summary"]).toMatchObject({ findings: 1, by_status: { open: 1 }, open_blockers: [] });
	});

	test("repository scope: nodes of a PR outside the caller's grant are not recorded by it, not shown to it and not bridges", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const { substrate } = world(scope);
		expect((await substrate.verdictRecordReply(OMP, finding("F-B", { pr_url: PR_B }))).status).toBe(403);
		await substrate.verdictRecordReply(MUSE, finding("F-A", { pr_url: PR_A }));
		await substrate.verdictRecordReply(MUSE, finding("F-B", { pr_url: PR_B }));
		await substrate.verdictRecordReply(MUSE, { node_kind: "fix", ref: "X-AB", fixes: ["F-A", "F-B"] });
		const seen = await substrate.verdictTraceReply(OMP, { ref: "F-A" });
		expect((seen.body["nodes"] as Array<{ ref: string }>).map((node) => node.ref)).toEqual(["F-A", "X-AB"]);
		expect(JSON.stringify(seen.body)).not.toContain("F-B");
		expect((await substrate.verdictTraceReply(OMP, { ref: "F-B" })).status).toBe(404);
		expect(((await substrate.verdictTraceReply(MUSE, { ref: "F-A" })).body["nodes"] as unknown[]).length).toBe(3);
	});
});
