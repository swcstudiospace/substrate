import { loadConfig } from "./config.ts";
import { createObservability } from "./observe.ts";
import { Substrate } from "./service.ts";
import { describe, expect, test } from "bun:test";

const REGISTRY = {
	"agent:claude-code": { kind: "agent", owner: "claude-code", bank: "sub-claude-code" },
	"repo:agent-substrate": { kind: "repo", owner: "claude-code", bank: "sub-claude-code" },
};

async function substrateWith(grants?: unknown): Promise<{ substrate: Substrate; stop: () => void }> {
	const env: Record<string, string | undefined> = { SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify(REGISTRY) };
	if (grants !== undefined) env.SUBSTRATE_MEMORY_SCOPE_GRANTS = JSON.stringify(grants);
	const config = loadConfig(env);
	const observability = createObservability(config, {});
	await observability.start();
	return { substrate: new Substrate(config, { index: null, greptime: null }, observability.observer), stop: () => observability.stop() };
}

describe("memoryScopeStatus gating", () => {
	test("non-operator: refused 403 operator-required, nothing described", async () => {
		const { substrate, stop } = await substrateWith();
		try {
			const refused = substrate.memoryScopeStatus("omp", false);
			expect(refused.status).toBe(403);
			expect(refused.body).toMatchObject({ ok: false, reason: "operator-required" });
			expect(JSON.stringify(refused.body)).not.toContain("agent-substrate");
			const allowed = substrate.memoryScopeStatus("omp", true);
			expect(allowed.status).toBe(200);
			expect(allowed.body).toMatchObject({ ok: true, enforced: true });
		} finally {
			stop();
		}
	});
});

describe("memoryScopeGrant", () => {
	test("non-operator: typed refusal and no grant is written", async () => {
		const { substrate, stop } = await substrateWith();
		try {
			const refused = await substrate.memoryScopeGrant("muse", false, { scope: "repo:agent-substrate", grantee: "muse", access: "read" });
			expect(refused.status).toBe(403);
			expect(refused.body).toMatchObject({ ok: false, reason: "operator-required" });
			const status = substrate.memoryScopeStatus("claude-code", true);
			const grants = (status.body.grants as Array<{ surface: string; scopes: unknown[] }>).find((g) => g.surface === "muse");
			expect(grants?.scopes).toEqual([]);
		} finally {
			stop();
		}
	});

	test("a grant for an unregistered scope is refused and writes nothing", async () => {
		const { substrate, stop } = await substrateWith();
		try {
			const refused = await substrate.memoryScopeGrant("claude-code", true, { scope: "repo:openflow-smoke/e2e", grantee: "muse", access: "read" });
			expect(refused.status).toBe(403);
			expect(refused.body).toMatchObject({ ok: false, error: "memory-scope-not-registered" });
			const status = substrate.memoryScopeStatus("claude-code", true);
			const grants = (status.body.grants as Array<{ surface: string; scopes: unknown[] }>).find((g) => g.surface === "muse");
			expect(grants?.scopes).toEqual([]);
		} finally {
			stop();
		}
	});

	test("operator grant: full record, and it opens exactly the access it names", async () => {
		const { substrate, stop } = await substrateWith();
		try {
			const granted = await substrate.memoryScopeGrant("claude-code", true, { scope: "repo:agent-substrate", grantee: "muse", access: "read" });
			expect(granted.status).toBe(200);
			const grant = (granted.body as { grant: { scope: string; grantee: string; access: string; granted_by: string; granted_at: string } }).grant;
			expect(grant).toMatchObject({ scope: "repo:agent-substrate", grantee: "muse", access: "read", granted_by: "claude-code" });
			expect(Number.isFinite(Date.parse(grant.granted_at))).toBe(true);

			// Read opens: the paged search no longer refuses muse. Write stays closed.
			const page = await substrate.searchMemoryPage({ scope: "repo:agent-substrate", subject_prefix: "f" }, "muse");
			expect(page.reason).toBeUndefined();
			const write = await substrate.writeMemory({ scope: "repo:agent-substrate", kind: "fact", text: "probe", writer: "muse" }, "muse");
			expect(write.outcome).toBe("denied");
			expect(write.reason).toBe("memory-scope-not-granted");
		} finally {
			stop();
		}
	});
});

describe("memory scope enforcement", () => {
	test("write: a stranger is refused memory-scope-not-granted; the owner and a legacy scope pass the gate", async () => {
		const { substrate, stop } = await substrateWith();
		try {
			const stranger = await substrate.writeMemory({ scope: "repo:agent-substrate", kind: "fact", text: "probe", writer: "omp" }, "omp");
			expect(stranger.outcome).toBe("denied");
			expect(stranger.reason).toBe("memory-scope-not-granted");
			// The index is down in this harness, so a write that passes the gate answers store.unavailable.
			const owner = await substrate.writeMemory({ scope: "repo:agent-substrate", kind: "fact", text: "probe", writer: "claude-code" }, "claude-code");
			expect(owner.reason).toBe("store.unavailable");
			// A request writer naming the owner never satisfies the gate: the authenticated caller does.
			const forged = await substrate.writeMemory({ scope: "repo:agent-substrate", kind: "fact", text: "probe", writer: "claude-code" }, "omp");
			expect(forged.outcome).toBe("denied");
			expect(forged.reason).toBe("memory-scope-not-granted");
			const legacy = await substrate.writeMemory({ scope: "repo:openflow-smoke/e2e", kind: "fact", text: "probe", writer: "omp" }, "omp");
			expect(legacy.reason).toBe("store.unavailable");
		} finally {
			stop();
		}
	});

	test("search: a named registered scope refuses a stranger and answers its owner", async () => {
		const { substrate, stop } = await substrateWith();
		try {
			const refused = await substrate.searchMemory("probe", "repo:agent-substrate", undefined, undefined, "omp");
			expect(refused.degraded).toBe(true);
			expect(refused.reason).toBe("memory-scope-not-granted");
			expect(refused.entries).toEqual([]);
			const page = await substrate.searchMemoryPage({ scope: "repo:agent-substrate", subject_prefix: "f" }, "omp");
			expect(page.degraded).toBe(true);
			expect(page.reason).toBe("memory-scope-not-granted");
			const ownerPage = await substrate.searchMemoryPage({ scope: "repo:agent-substrate", subject_prefix: "f" }, "claude-code");
			expect(ownerPage.reason).toBeUndefined();
		} finally {
			stop();
		}
	});
});
