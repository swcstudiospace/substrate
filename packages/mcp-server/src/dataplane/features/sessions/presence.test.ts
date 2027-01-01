import { describe, expect, test } from "bun:test";
import { MemoryFeatureStore } from "../../engine/memory-store.ts";
import { contentionLines, focusHolders, publishFocus, retractFocus } from "./presence.ts";
import { clock, codex, harness, omp, registry, REPO, server } from "./testkit.ts";

const publication = { repo: REPO, sessionId: "shared", files: ["src/a.ts"], intent: "refactor", ttlS: 900 };

describe("focus board", () => {
	test("Given a published focus, when the server restarts inside its TTL, then presence_who still names the holder and the files.", async () => {
		const time = clock();
		const store = new MemoryFeatureStore();
		expect(await publishFocus(server(store, {}, time.now).serverContext(), "omp", publication)).toEqual({ degraded: false });
		time.advance(60);
		const { holders } = await focusHolders(server(store, {}, time.now).serverContext(), { repo: REPO, repos: null });
		expect(holders).toMatchObject([{ surface: "omp", files: ["src/a.ts"] }]);
	});

	test("work items are stored with the focus, and a later publish without them drops them", async () => {
		const time = clock();
		const context = server(new MemoryFeatureStore(), {}, time.now).serverContext();
		const items = [{ id: "t1", text: "port the parser", status: "in_progress" as const, since: time.at(0) }];
		const stored = async () => (await focusHolders(context, { repo: REPO, repos: null })).holders[0]?.items;
		await publishFocus(context, "omp", { ...publication, items });
		expect(await stored()).toEqual(items);
		await publishFocus(context, "omp", publication);
		expect(await stored()).toEqual([]);
	});

	test("a direct feature write is untrusted; a server publishFocus is trusted and surface-scoped reads see only that surface", async () => {
		const h = harness({ now: clock().now });
		const made = await h.create(omp, "CF-SESSIONS-04", { session_id: "direct", repo: REPO, files: ["src/a.ts"], intent: "" });
		if (!made.ok) throw new Error(made.error);
		expect((made.record as { data?: { trusted?: boolean } }).data?.trusted).toBeUndefined();
		const context = server(new MemoryFeatureStore(), {}, clock().now).serverContext();
		await publishFocus(context, "omp", publication);
		const scoped = await focusHolders(context, { repo: REPO, repos: null, surface: "omp" });
		expect(scoped.holders.map((holder) => holder.trusted)).toEqual([true]);
		expect((await focusHolders(context, { repo: REPO, repos: null, surface: "codex" })).holders).toEqual([]);
	});
	test("Given surface B uses surface A's session id, when B clears, then A's focus is unchanged.", async () => {
		const h = harness({ now: clock().now });
		const made = await h.create(omp, "CF-SESSIONS-04", { session_id: "shared", repo: REPO, files: ["src/a.ts"], intent: "" });
		if (!made.ok) throw new Error(made.error);
		expect((await h.act(codex, "CF-SESSIONS-04", made.record.key, "retract")).ok).toBe(false);
		expect((await h.features.get("CF-SESSIONS-04", made.record.key))?.state).toBe("live");
	});
});

describe("file contention", () => {
	const both = () => registry(["a", "b"].map((id) => ({ session_id: id, surface: id === "a" ? ("omp" as const) : ("codex" as const), worktree_path: "/work/app", files: ["src/a.ts"] })));

	test("Given two live sessions report the same changed file in one worktree, when the sweep runs, then one episode opens and both see it in session context.", async () => {
		const live = both();
		const h = harness({ now: clock().now, substrate: { sessionRegistrySnapshot: live.sessionRegistrySnapshot } });
		await h.sweep();
		await h.sweep();
		expect((await h.features.list("CF-SESSIONS-05")).map((record) => record.state)).toEqual(["open"]);
		const context = { features: h.features, lock: h.lock, deps: { now: clock().now } } as never;
		expect(await contentionLines(context, "omp", "a")).toEqual(["src/a.ts in /work/app is also held by b."]);
		expect(await contentionLines(context, "codex", "b")).toEqual(["src/a.ts in /work/app is also held by a."]);
		// Naming another surface's session id shows nothing of it.
		expect(await contentionLines(context, "codex", "a")).toEqual([]);
	});

	test("Given the registry read fails after an episode opened, when swept, then the episode stays open rather than clearing.", async () => {
		const live = both();
		const h = harness({ now: clock().now, substrate: { sessionRegistrySnapshot: live.sessionRegistrySnapshot } });
		await h.sweep();
		live.state.degraded = true;
		live.state.entries = [];
		await h.sweep();
		expect((await h.features.list("CF-SESSIONS-05")).map((record) => record.state)).toEqual(["open"]);
		live.state.degraded = false;
		await h.sweep();
		expect((await h.features.list("CF-SESSIONS-05")).map((record) => record.state)).toEqual(["cleared"]);
	});
});

describe("focus across repositories", () => {
	test("a session that moves to another repository holds only the new focus, and clearing clears it", async () => {
		const context = server(new MemoryFeatureStore(), {}, clock().now).serverContext();
		await publishFocus(context, "omp", publication);
		expect(await publishFocus(context, "omp", { ...publication, repo: "acme/other" })).toEqual({ degraded: false });
		expect((await focusHolders(context, { repo: null, repos: null })).holders.map((holder) => holder.repo)).toEqual(["acme/other"]);
		expect(await retractFocus(context, "omp", "shared")).toEqual({ cleared: true, degraded: false });
		expect((await focusHolders(context, { repo: null, repos: null })).holders).toEqual([]);
	});
});

describe("shared checkouts and machines", () => {
	const entry = (id: string, host: string) => ({ session_id: id, surface: id === "a" ? ("omp" as const) : ("codex" as const), host, worktree_path: "/work/app", files: ["src/a.ts"] });

	test("the same path on two machines is not contended", async () => {
		const live = registry([entry("a", "h1"), entry("b", "h2")]);
		const h = harness({ now: clock().now, substrate: { sessionRegistrySnapshot: live.sessionRegistrySnapshot } });
		await h.sweep();
		expect(await h.features.list("CF-SESSIONS-05")).toEqual([]);
	});

	test("a yielded episode reopens from the per-session reports of the checkout", async () => {
		const time = clock();
		const rows: { session_id: string; last_seen_at: string; files: string }[] = [];
		const sql = (strings: TemplateStringsArray) => Promise.resolve(strings.join("").includes("worktree_sessions") ? rows : []);
		const live = registry([entry("a", "h1"), entry("b", "h1")]);
		const h = harness({ now: time.now, sql: sql as never, substrate: { sessionRegistrySnapshot: live.sessionRegistrySnapshot } });
		await h.sweep();
		const [opened] = await h.features.list("CF-SESSIONS-05");
		expect((await h.act(omp, "CF-SESSIONS-05", opened?.key ?? "", "yield", { session_id: "a" })).ok).toBe(true);
		time.advance(60);
		rows.push({ session_id: "b", last_seen_at: time.at(30), files: JSON.stringify(["src/a.ts"]) }, { session_id: "a", last_seen_at: time.at(50), files: JSON.stringify(["src/a.ts"]) });
		await h.sweep();
		expect((await h.features.list("CF-SESSIONS-05"))[0]?.state).toBe("open");
	});
});
