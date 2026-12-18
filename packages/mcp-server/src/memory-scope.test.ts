import { describe, expect, test } from "bun:test";
import {
	authorizeMemoryScope,
	describeMemoryScope,
	MEMORY_SCOPE_GRANTS_ENV,
	MEMORY_SCOPE_REGISTRY_ENV,
	memoryScopeFromEnv,
	type MemoryScopeConfig,
} from "./memory-scope.ts";
import { SURFACES } from "./types.ts";

const REGISTRY = {
	"agent:claude-code": { kind: "agent", owner: "claude-code", bank: "sub-claude-code" },
	"repo:agent-substrate": { kind: "repo", owner: "claude-code", bank: "sub-claude-code" },
};

function configWith(grants?: unknown): MemoryScopeConfig {
	const env: Record<string, string | undefined> = { [MEMORY_SCOPE_REGISTRY_ENV]: JSON.stringify(REGISTRY) };
	if (grants !== undefined) env[MEMORY_SCOPE_GRANTS_ENV] = JSON.stringify(grants);
	const parsed = memoryScopeFromEnv(env);
	if (!parsed.ok) throw new Error(parsed.problem);
	return parsed.value;
}

describe("memory scope registry parsing", () => {
	test("the inventoried scopes parse with their bank mapping", () => {
		const config = configWith();
		expect(config.registry.get("agent:claude-code")).toEqual({ scope: "agent:claude-code", kind: "agent", owner: "claude-code", bank: "sub-claude-code" });
		expect(config.registry.get("repo:agent-substrate")).toEqual({ scope: "repo:agent-substrate", kind: "repo", owner: "claude-code", bank: "sub-claude-code" });
		expect(config.grants).toEqual([]);
	});

	test("unset variables govern nothing", () => {
		const parsed = memoryScopeFromEnv({});
		if (!parsed.ok) throw new Error(parsed.problem);
		expect(parsed.value.registry.size).toBe(0);
		expect(parsed.value.grants).toEqual([]);
	});

	test("a non-canonical key, a bad kind, a non-surface owner and a non-sub bank are each a problem", () => {
		const bad: Array<Record<string, unknown>> = [
			{ "Agent:Claude-Code": { kind: "agent", owner: "claude-code" } },
			{ "agent:claude-code": { kind: "tenant", owner: "claude-code" } },
			{ "agent:claude-code": { kind: "agent", owner: "nobody" } },
			{ "agent:claude-code": { kind: "agent", owner: "claude-code", bank: "pd-other" } },
			{ "repo:agent-substrate": { kind: "agent", owner: "claude-code" } },
		];
		for (const registry of bad) {
			const parsed = memoryScopeFromEnv({ [MEMORY_SCOPE_REGISTRY_ENV]: JSON.stringify(registry) });
			expect(parsed.ok).toBe(false);
		}
	});

	test("grant records parse; a bad access or a non-surface grantee is a problem", () => {
		const config = configWith([{ scope: "repo:agent-substrate", grantee: "muse", access: "read", granted_by: "operator", granted_at: "2026-12-18T00:00:00.000Z" }]);
		expect(config.grants).toHaveLength(1);
		const badGrants: unknown[] = [
			[{ scope: "repo:agent-substrate", grantee: "muse", access: "owner", granted_by: "operator", granted_at: "2026-12-18T00:00:00.000Z" }],
			[{ scope: "repo:agent-substrate", grantee: "nobody", access: "read", granted_by: "operator", granted_at: "2026-12-18T00:00:00.000Z" }],
			[{ scope: "repo:agent-substrate", grantee: "muse", access: "read", granted_by: "operator", granted_at: "not-a-date" }],
		];
		for (const grants of badGrants) {
			const parsed = memoryScopeFromEnv({ [MEMORY_SCOPE_REGISTRY_ENV]: JSON.stringify(REGISTRY), [MEMORY_SCOPE_GRANTS_ENV]: JSON.stringify(grants) });
			expect(parsed.ok).toBe(false);
		}
	});
});

describe("authorizeMemoryScope", () => {
	test("an unregistered legacy scope keeps today's behaviour for everyone", () => {
		const config = configWith();
		expect(authorizeMemoryScope(config, "omp", "repo:openflow-smoke/e2e", "write")).toEqual({ ok: true, governed: false });
		expect(authorizeMemoryScope(config, null, "agent:grok-bot", "read")).toEqual({ ok: true, governed: false });
	});

	test("the owner needs no grant; everyone else is refused until granted", () => {
		const config = configWith();
		expect(authorizeMemoryScope(config, "claude-code", "repo:agent-substrate", "write")).toEqual({ ok: true, governed: true });
		expect(authorizeMemoryScope(config, "omp", "repo:agent-substrate", "read")).toEqual({ ok: false, reason: "memory-scope-not-granted" });
		expect(authorizeMemoryScope(config, null, "repo:agent-substrate", "read")).toEqual({ ok: false, reason: "memory-scope-not-granted" });
	});

	test("a read grant covers read only; a read-write grant covers both", () => {
		const config = configWith([
			{ scope: "repo:agent-substrate", grantee: "muse", access: "read", granted_by: "operator", granted_at: "2026-12-18T00:00:00.000Z" },
			{ scope: "agent:claude-code", grantee: "muse", access: "read-write", granted_by: "operator", granted_at: "2026-12-18T00:00:00.000Z" },
		]);
		expect(authorizeMemoryScope(config, "muse", "repo:agent-substrate", "read").ok).toBe(true);
		expect(authorizeMemoryScope(config, "muse", "repo:agent-substrate", "write").ok).toBe(false);
		expect(authorizeMemoryScope(config, "muse", "agent:claude-code", "write").ok).toBe(true);
	});
});

describe("describeMemoryScope", () => {
	test("enforced, registry with banks, per-surface grants including ungranted surfaces, refusals", () => {
		const config = configWith([{ scope: "repo:agent-substrate", grantee: "muse", access: "read", granted_by: "operator", granted_at: "2026-12-18T00:00:00.000Z" }]);
		const described = describeMemoryScope(config, { byReason: { "memory-scope-not-granted": 3 }, byRoute: { memory_write: 3 } });
		expect(described.enforced).toBe(true);
		expect(described.registry).toEqual([
			{ scope: "agent:claude-code", kind: "agent", owner: "claude-code", bank: "sub-claude-code" },
			{ scope: "repo:agent-substrate", kind: "repo", owner: "claude-code", bank: "sub-claude-code" },
		]);
		expect(described.grants).toHaveLength(SURFACES.length);
		expect(described.grants.find((g) => g.surface === "muse")?.scopes).toHaveLength(1);
		expect(described.grants.find((g) => g.surface === "omp")?.scopes).toEqual([]);
		expect(described.refusals).toEqual({ byReason: { "memory-scope-not-granted": 3 }, byRoute: { memory_write: 3 } });
	});

	test("empty registry: enforced is false", () => {
		const described = describeMemoryScope({ registry: new Map(), grants: [] });
		expect(described.enforced).toBe(false);
		expect(described.registry).toEqual([]);
	});
});

