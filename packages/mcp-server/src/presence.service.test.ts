import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { createObservability } from "./observe.ts";
import { Substrate } from "./service.ts";

async function substrateWith(env: Record<string, string | undefined>): Promise<{ substrate: Substrate; stop: () => void }> {
	const config = loadConfig(env);
	const observability = createObservability(config, {});
	await observability.start();
	return { substrate: new Substrate(config, { index: null, greptime: null }, observability.observer), stop: () => observability.stop() };
}

const publish = { repo: "swcstudio/agent-substrate", session_id: "s1", files: ["packages/a.ts"], intent: "refactor a" };

describe("presence flag off", () => {
	test("both tools answer presence.disabled and store nothing", async () => {
		const { substrate, stop } = await substrateWith({});
		try {
			expect((await substrate.presencePublish("omp", publish)).body).toMatchObject({ ok: false, error: "presence.disabled" });
			expect((await substrate.presenceWho("omp", {})).status).toBe(503);
		} finally {
			stop();
		}
	});
});

describe("presence on", () => {
	test("an unauthenticated caller is refused before anything is stored", async () => {
		const { substrate, stop } = await substrateWith({ SUBSTRATE_PRESENCE: "on" });
		try {
			expect((await substrate.presencePublish(null, publish)).status).toBe(401);
			expect((await substrate.presenceWho(null, {})).status).toBe(401);
		} finally {
			stop();
		}
	});

	test("publish then who: the focus is visible with overlap, tagged focus, and a restart-fresh board is degraded", async () => {
		const { substrate, stop } = await substrateWith({ SUBSTRATE_PRESENCE: "on" });
		try {
			const published = await substrate.presencePublish("omp", publish);
			expect(published.status).toBe(200);
			const who = await substrate.presenceWho("muse", { repo: "swcstudio/agent-substrate", files: ["packages/a.ts"] });
			expect(who.status).toBe(200);
			const holders = who.body.holders as Array<Record<string, unknown>>;
			expect(holders).toHaveLength(1);
			expect(holders[0]).toMatchObject({ surface: "omp", session_id: "s1", source: "focus", overlap: ["packages/a.ts"], intent: "refactor a" });
			expect(who.body.degraded).toBe(true);
			const none = await substrate.presenceWho("muse", { files: ["docs/x.md"] });
			expect(none.body.holders).toEqual([]);
		} finally {
			stop();
		}
	});

	test("intent and paths are redacted before they are stored", async () => {
		const { substrate, stop } = await substrateWith({ SUBSTRATE_PRESENCE: "on" });
		try {
			await substrate.presencePublish("omp", { ...publish, intent: "use token ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD to push" });
			const who = await substrate.presenceWho("muse", {});
			expect(JSON.stringify(who.body)).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD");
		} finally {
			stop();
		}
	});

	test("clear retracts only the caller's own entry", async () => {
		const { substrate, stop } = await substrateWith({ SUBSTRATE_PRESENCE: "on" });
		try {
			await substrate.presencePublish("omp", publish);
			expect((await substrate.presencePublish("muse", { ...publish, clear: true })).body).toMatchObject({ ok: true, cleared: false });
			expect(((await substrate.presenceWho("muse", {})).body.holders as unknown[]).length).toBe(1);
			expect((await substrate.presencePublish("omp", { ...publish, clear: true })).body).toMatchObject({ ok: true, cleared: true });
			expect(((await substrate.presenceWho("muse", {})).body.holders as unknown[]).length).toBe(0);
		} finally {
			stop();
		}
	});

	test("bad input is a typed 400 and writes nothing", async () => {
		const { substrate, stop } = await substrateWith({ SUBSTRATE_PRESENCE: "on" });
		try {
			expect((await substrate.presencePublish("omp", { ...publish, repo: "" })).body).toMatchObject({ error: "presence.invalid" });
			expect((await substrate.presencePublish("omp", { ...publish, session_id: " " })).status).toBe(400);
			expect((await substrate.presencePublish("omp", { ...publish, files: Array.from({ length: 51 }, (_, i) => `f${i}`) })).status).toBe(400);
			expect((await substrate.presencePublish("omp", { ...publish, intent: "x".repeat(281) })).status).toBe(400);
			expect(((await substrate.presenceWho("omp", {})).body.holders as unknown[]).length).toBe(0);
		} finally {
			stop();
		}
	});

	test("under repository scope an ungranted repository is refused on publish and on who", async () => {
		const registry = { "swcstudio/agent-substrate": { checkouts: ["/srv/a"] }, "swcstudio/other": { checkouts: ["/srv/o"] } };
		const { substrate, stop } = await substrateWith({ SUBSTRATE_PRESENCE: "on", SUBSTRATE_REPO_REGISTRY: JSON.stringify(registry), SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["swcstudio/agent-substrate"], muse: [] }) });
		try {
			expect((await substrate.presencePublish("omp", publish)).status).toBe(200);
			expect((await substrate.presencePublish("omp", { ...publish, repo: "swcstudio/other" })).status).toBe(403);
			expect((await substrate.presenceWho("omp", { repo: "swcstudio/other" })).status).toBe(403);
			expect((await substrate.presenceWho("muse", {})).body.holders).toEqual([]);
		} finally {
			stop();
		}
	});
});

describe("live board mirror", () => {
	test("a failing SpacetimeDB never fails the publish, and only redacted text reaches it", async () => {
		const sent: string[] = [];
		const config = loadConfig({ SUBSTRATE_PRESENCE: "on", SUBSTRATE_SPACETIME: "on", SUBSTRATE_SPACETIME_DB: "board", SUBSTRATE_SPACETIME_TOKEN: "t" });
		const spacetimeFetch = async (_url: string, init: RequestInit): Promise<Response> => {
			sent.push(String(init.body));
			throw new Error("down");
		};
		const substrate = new Substrate(config, { index: null, greptime: null, spacetimeFetch });
		const published = await substrate.presencePublish("omp", { ...publish, intent: "use token ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD to push" });
		expect(published.status).toBe(200);
		expect((await substrate.presencePublish("omp", { ...publish, clear: true })).body).toMatchObject({ ok: true, cleared: true });
		await substrate.spacetime?.drain();
		expect(sent).toHaveLength(2);
		expect(sent.join("")).not.toContain("ghp_");
	});
});

describe("live board mirror under a memory scope", () => {
	test("a registered scope keeps presence intent and file paths on the host", async () => {
		const sent: string[] = [];
		const config = loadConfig({ SUBSTRATE_PRESENCE: "on", SUBSTRATE_SPACETIME: "on", SUBSTRATE_SPACETIME_DB: "board", SUBSTRATE_SPACETIME_TOKEN: "t", SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ "graph:restricted": { kind: "programme", owner: "omp" } }) });
		const spacetimeFetch = async (_url: string, init: RequestInit): Promise<Response> => {
			sent.push(String(init.body));
			return new Response(null, { status: 200 });
		};
		const substrate = new Substrate(config, { index: null, greptime: null, spacetimeFetch });
		expect((await substrate.presencePublish("omp", publish)).status).toBe(200);
		await substrate.spacetime?.drain();
		expect(sent.map((body) => JSON.parse(body))).toEqual([["omp", "s1", publish.repo, [], "", config.presence.ttlS]]);
	});
});
