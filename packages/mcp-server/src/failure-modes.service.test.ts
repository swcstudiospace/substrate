/**
 * The failure-mode library (J7: F32) at the service seam, over a fake ledger: failures distilled into patterns across runs, remedies kept, pre-flight returning relevant patterns with a risk, and
 * repository scope leaving out records of graphs the caller is not granted.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;

function world(env: Record<string, string> = {}, repos: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const index = { getGraph: async (id: string) => (repos[id] === undefined ? null : { graph_id: id, repo: repos[id] }), close: async () => {} };
	const substrate = new Substrate(loadConfig({ SUBSTRATE_FAILURE_MODES: "on", ...env }), { index: (Object.keys(repos).length > 0 ? index : null) as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const fail = (substrate: Substrate, message: string, over: Record<string, unknown> = {}) => substrate.failureRecordReply(OMP, { class: "infra", message, ...over });

describe("failure_record", () => {
	test("off, unauthenticated and malformed are refused typed", async () => {
		expect((await world({ SUBSTRATE_FAILURE_MODES: "off" }).substrate.failureRecordReply(OMP, { class: "infra", message: "boom here" })).body).toMatchObject({ error: "failure-modes.disabled" });
		const { substrate } = world();
		expect((await substrate.failureRecordReply({ surface: null }, { class: "infra", message: "boom here" })).status).toBe(401);
		expect((await substrate.failureRecordReply(OMP, { class: "nope", message: "boom here" })).status).toBe(400);
		expect((await substrate.failureRecordReply(OMP, { class: "infra", message: "12 34" })).status).toBe(400);
	});

	test("the same failure from different runs gets the same pattern key; a note is written once per call under the failure-library chain", async () => {
		const { substrate, ledger } = world();
		const a = await fail(substrate, "migration lock timeout on run 12 at /tmp/a/b.sql", { phase: "execute", tool: "psql", graph_id: "g1" });
		const b = await fail(substrate, "migration lock timeout on run 99 at /var/x/y.sql", { phase: "execute", tool: "psql", graph_id: "g2" });
		expect(a.body["pattern"]).toBe(b.body["pattern"]);
		const notes = ledger.byAction("failure.record");
		expect(notes).toHaveLength(2);
		expect(notes[0]).toMatchObject({ surface: "omp", session_id: "failure-library" });
		expect(notes[0]?.payload).toMatchObject({ class: "infra", phase: "execute", tool: "psql" });
	});

	test("a secret in the message is never stored", async () => {
		const { substrate, ledger } = world();
		await fail(substrate, "auth failed with token ghp_abcdefghijklmnopqrstuvwxyz0123456789 on push");
		expect(JSON.stringify(ledger.byAction("failure.record"))).not.toContain("ghp_");
	});

	test("a ledger error is 503, never a recorded failure", async () => {
		const { substrate, ledger } = world();
		ledger.failInsert = "ledger down";
		expect((await fail(substrate, "boom here")).status).toBe(503);
	});
});

describe("failure_preflight and failure_library", () => {
	async function seeded() {
		const w = world();
		for (const [i, run] of [12, 99, 7].entries()) await fail(w.substrate, `migration lock timeout on run ${run}`, { phase: "execute", tool: "psql", graph_id: `g${i}`, ...(i === 2 ? { remedy: "take the advisory lock first" } : {}) });
		await fail(w.substrate, "disk full on host 4", { phase: "deploy", tool: "rsync", graph_id: "h1" });
		return w;
	}

	test("the library counts a pattern across runs with its remedy; preflight warns high for the work that hit it and none for unrelated work", async () => {
		const { substrate } = await seeded();
		const library = await substrate.failureLibraryReply(OMP, {});
		expect(library.body).toMatchObject({ total: 2, patterns: [{ count: 3, loops: 3, remedies: ["take the advisory lock first"], tools: { psql: 3 } }, { count: 1 }] });
		const high = await substrate.failurePreflightReply(OMP, { phase: "execute", tool: "psql", text: "apply the database migration" });
		expect(high.body).toMatchObject({ risk: "high" });
		expect((high.body["hits"] as Array<{ pattern: { remedies: string[] } }>)[0]?.pattern.remedies).toEqual(["take the advisory lock first"]);
		expect((await substrate.failurePreflightReply(OMP, { phase: "plan", tool: "git" })).body).toMatchObject({ risk: "none", hits: [] });
	});

	test("preflight needs a description and validates it; the library limit is bounded", async () => {
		const { substrate } = world();
		expect((await substrate.failurePreflightReply(OMP, {})).status).toBe(400);
		expect((await substrate.failurePreflightReply(OMP, { tool: "bad tool!" })).status).toBe(400);
		expect((await substrate.failurePreflightReply(OMP, { class: "nope" })).status).toBe(400);
		expect((await substrate.failurePreflightReply({ surface: null }, { tool: "bun" })).status).toBe(401);
		expect((await substrate.failureLibraryReply(OMP, { limit: 5000 })).body).toMatchObject({ patterns: [], total: 0 });
	});

	test("an empty library is none, not an error", async () => {
		expect((await world().substrate.failurePreflightReply(OMP, { tool: "bun" })).body).toMatchObject({ risk: "none", considered: 0 });
	});

	test("under repository scope records of a graph the caller is not granted are left out of the library and of preflight", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const { substrate } = world(scope, { "ut-a": "owner/a", "ut-b": "owner/b" });
		expect((await fail(substrate, "only b can see this failure", { graph_id: "ut-b", tool: "bun" })).status).toBe(403);
		await substrate.failureRecordReply({ surface: "muse" }, { class: "infra", message: "only b can see this failure", graph_id: "ut-b", tool: "bun" });
		await substrate.failureRecordReply(OMP, { class: "infra", message: "shared failure everyone sees", graph_id: "ut-a", tool: "bun" });
		expect((await substrate.failureLibraryReply(OMP, {})).body).toMatchObject({ total: 1 });
		expect((await substrate.failureLibraryReply({ surface: "muse" }, {})).body).toMatchObject({ total: 2 });
		expect(JSON.stringify((await substrate.failurePreflightReply(OMP, { tool: "bun" })).body)).not.toContain("only b");
	});
});
