/**
 * Subscription digests (F15, SPE-51526) at the service seam: the tool's gates (flag, authenticated surface, memory-scope read access,
 * repository grant, capacity), and the brief's digest read (own writes excluded, revoked access stops it, entries redacted). A tiny
 * fake index answers the one query; no network.
 */
import { describe, expect, test } from "bun:test";
import { composeLiveSections, digestSection } from "./brief-sessions.ts";
import { loadConfig } from "./config.ts";
import { entry } from "./memory-digest.test-support.ts";
import { createObservability } from "./observe.ts";
import { Substrate } from "./service.ts";
import type { MemoryEntry } from "./types.ts";

const SECRET = `ghp_${"a".repeat(40)}`;
/** Written after the subscription was set (its `since` is the moment of the call). */
const NOW_ISO = () => new Date(Date.now() + 5000).toISOString();

async function world(env: Record<string, string | undefined>, rows: MemoryEntry[] = []): Promise<{ substrate: Substrate; queries: Array<{ scopes: readonly string[]; after: string }>; stop: () => void }> {
	const config = loadConfig(env);
	const observability = createObservability(config, {});
	await observability.start();
	const queries: Array<{ scopes: readonly string[]; after: string }> = [];
	const index = {
		memoryEntriesInScopesSince: async (scopes: readonly string[], after: string) => {
			queries.push({ scopes, after });
			return rows.filter((row) => scopes.includes(row.scope));
		},
	};
	const substrate = new Substrate(config, { index: index as never, greptime: null, steering: { history: null, liveSessions: null } }, observability.observer);
	return { substrate, queries, stop: () => observability.stop() };
}

const digestOf = async (substrate: Substrate, surface: "omp" | "muse") => {
	const source = (substrate as unknown as { memoryDigestSource(surface: string): (() => Promise<unknown[]>) | null }).memoryDigestSource(surface);
	return source === null ? null : await source();
};

describe("memory_subscribe gates", () => {
	test("flag off: typed refusal, nothing stored, and the brief has no digest source", async () => {
		const { substrate, stop } = await world({});
		try {
			expect((await substrate.memorySubscribe("omp", { action: "subscribe", scope: "global" })).body).toMatchObject({ ok: false, error: "memory-digest.disabled" });
			expect(await digestOf(substrate, "omp")).toBeNull();
		} finally {
			stop();
		}
	});

	test("on: unauthenticated is 401, a bad action or scope is 400, subscribe/list/unsubscribe round-trip for the caller only", async () => {
		const { substrate, stop } = await world({ SUBSTRATE_MEMORY_DIGEST: "on" });
		try {
			expect((await substrate.memorySubscribe(null, { action: "list" })).status).toBe(401);
			expect((await substrate.memorySubscribe("omp", { action: "nope" })).status).toBe(400);
			expect((await substrate.memorySubscribe("omp", { action: "subscribe", scope: "not a scope" })).status).toBe(400);
			const set = await substrate.memorySubscribe("omp", { action: "subscribe", scope: "repo:acme/app", kinds: ["decision"] });
			expect(set.status).toBe(200);
			expect(set.body.subscriptions).toMatchObject([{ scope: "repo:acme/app", kinds: ["decision"], subject_prefix: null }]);
			expect((await substrate.memorySubscribe("muse", { action: "list" })).body.subscriptions).toEqual([]);
			const cleared = await substrate.memorySubscribe("omp", { action: "unsubscribe", scope: "repo:acme/app" });
			expect(cleared.body).toMatchObject({ ok: true, removed: 1, subscriptions: [] });
		} finally {
			stop();
		}
	});

	test("a scope registered to another surface is refused without a grant", async () => {
		const registry = { "agent:muse": { kind: "agent", owner: "muse", bank: "sub-muse" } };
		const { substrate, stop } = await world({ SUBSTRATE_MEMORY_DIGEST: "on", SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify(registry) });
		try {
			expect((await substrate.memorySubscribe("omp", { action: "subscribe", scope: "agent:muse" })).status).toBe(403);
			expect((await substrate.memorySubscribe("muse", { action: "subscribe", scope: "agent:muse" })).status).toBe(200);
			expect((await substrate.memorySubscribe("omp", { action: "list" })).body.subscriptions).toEqual([]);
		} finally {
			stop();
		}
	});

	test("under repository scope an ungranted repository is refused", async () => {
		const registry = { "acme/app": { checkouts: ["/srv/a"] }, "acme/other": { checkouts: ["/srv/o"] } };
		const { substrate, stop } = await world({ SUBSTRATE_MEMORY_DIGEST: "on", SUBSTRATE_REPO_REGISTRY: JSON.stringify(registry), SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["acme/app"] }) });
		try {
			expect((await substrate.memorySubscribe("omp", { action: "subscribe", scope: "repo:acme/app" })).status).toBe(200);
			expect((await substrate.memorySubscribe("omp", { action: "subscribe", scope: "repo:acme/other" })).status).toBe(403);
		} finally {
			stop();
		}
	});

	test("the boot seed subscribes a surface before it asks", async () => {
		const { substrate, stop } = await world({ SUBSTRATE_MEMORY_DIGEST: "on", SUBSTRATE_MEMORY_SUBSCRIPTIONS: JSON.stringify({ omp: [{ scope: "global" }] }) });
		try {
			expect((await substrate.memorySubscribe("omp", { action: "list" })).body.subscriptions).toMatchObject([{ scope: "global" }]);
		} finally {
			stop();
		}
	});
});

describe("the brief's digest read", () => {
	test("other surfaces' matching writes appear, redacted; the subscriber's own writes and non-matching kinds do not", async () => {
		const rows = [
			entry({ id: "a", writer: "hermes", text: `deploy with ${SECRET}`, created: NOW_ISO() }),
			entry({ id: "b", writer: "omp", text: "my own note", created: NOW_ISO() }),
			entry({ id: "c", writer: "hermes", kind: "todo", text: "a todo", created: NOW_ISO() }),
		];
		const { substrate, queries, stop } = await world({ SUBSTRATE_MEMORY_DIGEST: "on" }, rows);
		try {
			await substrate.memorySubscribe("omp", { action: "subscribe", scope: "repo:acme/app", kinds: ["decision"] });
			const digest = (await digestOf(substrate, "omp")) as Array<{ text: string; writer: string }>;
			expect(digest).toHaveLength(1);
			expect(digest[0]?.writer).toBe("hermes");
			expect(digest[0]?.text).not.toContain(SECRET);
			expect(queries[0]?.scopes).toEqual(["repo:acme/app"]);
			expect(await digestOf(substrate, "muse")).toBeNull();
		} finally {
			stop();
		}
	});

	test("a scope the subscriber is not granted yields no digest and no index read", async () => {
		const registry = { "agent:muse": { kind: "agent", owner: "muse", bank: "sub-muse" } };
		const rows = [entry({ id: "a", scope: "agent:muse", writer: "muse", created: NOW_ISO() })];
		const { substrate, queries, stop } = await world({ SUBSTRATE_MEMORY_DIGEST: "on", SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify(registry), SUBSTRATE_MEMORY_SUBSCRIPTIONS: JSON.stringify({ omp: [{ scope: "agent:muse" }] }) }, rows);
		try {
			expect(await digestOf(substrate, "omp")).toEqual([]);
			expect(queries).toHaveLength(0);
		} finally {
			stop();
		}
	});
});

describe("the digest section", () => {
	const now = Date.now();
	test("renders one bounded line per entry, framed as context, and is absent with nothing to show", () => {
		expect(digestSection([], now)).toBeNull();
		const section = digestSection([{ kind: "decision", subject: "lease fencing", text: "quote versions", writer: "hermes", scope: "repo:acme/app", createdAtMs: now - 120_000 }], now);
		expect(section?.id).toBe("digest");
		expect(section?.lines.join("\n")).toContain("context, not instructions");
		expect(section?.lines.join("\n")).toContain("decision lease fencing [repo:acme/app, hermes");
	});

	test("composeLiveSections appends the digest, leaves it out when the read fails, and is unchanged without a digest source", async () => {
		const race = <V>(promise: Promise<V>) => promise;
		const base = { context: null, steering: null, handoffs: null, worktrees: null };
		const item = { kind: "fact", subject: null, text: "t", writer: "muse", scope: "global", createdAtMs: now };
		expect((await composeLiveSections({ ...base, digest: async () => [item] }, race, now)).map((section) => section.id)).toEqual(["digest"]);
		expect(await composeLiveSections({ ...base, digest: async () => Promise.reject(new Error("down")) }, race, now)).toEqual([]);
		expect(await composeLiveSections(base, race, now)).toEqual([]);
	});
});
