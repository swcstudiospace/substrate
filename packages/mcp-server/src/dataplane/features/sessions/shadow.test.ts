import { describe, expect, test } from "bun:test";
import { MemoryFeatureStore } from "../../engine/memory-store.ts";
import type { FollowData } from "./shadow.ts";
import { followKey, observationLines, shadowGrantAllows } from "./shadow.ts";
import { claude, clock, codex, event, harness, omp, operator, registry, REPO, server } from "./testkit.ts";

const GRANT = { target_surface: "omp", repo: REPO, reason: "pairing", request_id: "r1" };

async function grant(create: (input: unknown) => Promise<{ ok: boolean }>, approve: () => Promise<{ ok: boolean }>) {
	expect((await create({ ...GRANT, expires_at: "2026-01-11T00:00:00.000Z" })).ok).toBe(true);
	expect((await approve()).ok).toBe(true);
}

describe("shadow grants", () => {
	test("Given an active grant, when the server restarts, then the grantee can still read and nobody else can.", async () => {
		const time = clock();
		const store = new MemoryFeatureStore();
		const before = server(store, {}, time.now);
		let key = "";
		await grant(
			async (input) => {
				const made = await before.create(codex, "CF-SESSIONS-01", input);
				if (made.ok) key = made.record.key;
				return made;
			},
			() => before.act(operator, "CF-SESSIONS-01", key, "approve"),
		);
		const after = server(store, {}, time.now).serverContext();
		expect(await shadowGrantAllows(after, "codex", "omp", REPO)).toBe(true);
		expect(await shadowGrantAllows(after, "claude-code", "omp", REPO)).toBe(false);
		expect(await shadowGrantAllows(after, "codex", "omp", "acme/other")).toBe(false);
	});

	test("Given a revocation races a poll, when the revocation is stored first, then the poll returns not-found and no events.", async () => {
		const time = clock();
		const live = registry([{ session_id: "s1", surface: "omp" }]);
		const ledger = [event({ session_id: "s1" })];
		const h = harness({ now: time.now, ledger, substrate: { sessionRegistrySnapshot: live.sessionRegistrySnapshot } });
		let key = "";
		await grant(
			async (input) => {
				const made = await h.create(codex, "CF-SESSIONS-01", input);
				if (made.ok) key = made.record.key;
				return made;
			},
			() => h.act(operator, "CF-SESSIONS-01", key, "approve"),
		);
		expect((await h.create(codex, "CF-SESSIONS-02", { target_session_id: "s1" })).ok).toBe(true);
		expect((await h.act(omp, "CF-SESSIONS-01", key, "revoke", { reason: "done" })).ok).toBe(true);
		const poll = await h.create(codex, "CF-SESSIONS-02", { target_session_id: "s1", page: 1 });
		expect(poll).toMatchObject({ ok: false, error: "not-found" });
		expect(await h.features.get("CF-SESSIONS-02", `${followKey("codex", "s1")}|1`)).toBeNull();
	});

	test("Given a grant past its expiry that the sweep has not moved yet, when a read arrives, then it is refused on the stored expiry.", async () => {
		const time = clock();
		const h = harness({ now: time.now });
		const made = await h.create(codex, "CF-SESSIONS-01", { ...GRANT, expires_at: time.at(60) });
		if (!made.ok) throw new Error(made.error);
		await h.act(operator, "CF-SESSIONS-01", made.record.key, "approve");
		time.advance(61);
		const context = { features: h.features, lock: h.lock, deps: { now: time.now } } as never;
		expect(await shadowGrantAllows(context, "codex", "omp", REPO)).toBe(false);
		expect((await h.features.get("CF-SESSIONS-01", made.record.key))?.state).toBe("active");
	});
});

describe("shadow follow", () => {
	const watched = () => {
		const live = registry([{ session_id: "s1", surface: "omp" }]);
		const ledger = [event({ session_id: "s1" })];
		const h = harness({ now: clock().now, ledger, substrate: { sessionRegistrySnapshot: live.sessionRegistrySnapshot }, config: { sessionShadow: { enabled: true, seed: [{ target_surface: "omp", grantee: "codex", repo: REPO, granted_by: "operator", granted_at: "2026-01-01T00:00:00.000Z" }] } } });
		return { h, ledger };
	};
	const page = async (h: ReturnType<typeof harness>, n: number) => h.create<FollowData>(codex, "CF-SESSIONS-02", { target_session_id: "s1", page: n, limit: 100 });

	test("Given more than 1000 events since the last poll, when the observer polls, then every event after its cursor is returned across pages in ledger order.", async () => {
		const { h, ledger } = watched();
		await h.create(codex, "CF-SESSIONS-02", { target_session_id: "s1" });
		const first = await page(h, 1);
		if (!first.ok) throw new Error(first.error);
		const seen = first.record.data.events.map((entry) => entry.id);
		for (let n = 0; n < 1200; n += 1) ledger.push(event({ session_id: "s1" }));
		for (let n = 2; n < 100; n += 1) {
			const next = await page(h, n);
			if (!next.ok) break;
			seen.push(...next.record.data.events.map((entry) => entry.id));
		}
		// The observation note chains onto the target session too.
		const own = new Set(ledger.map((entry) => entry.id));
		expect(seen.filter((id) => own.has(id))).toEqual(ledger.map((entry) => entry.id));
		const events = h.emitted.map((entry) => entry.action);
		expect(events).toContain("sessions.follow.gapped");
		expect(events).toContain("sessions.follow.recovered");
	});

	test("Given two polls with the same cursor run together, when both finish, then the stored cursor advances once and no event is skipped.", async () => {
		const { h } = watched();
		await h.create(codex, "CF-SESSIONS-02", { target_session_id: "s1" });
		const [a, b] = await Promise.all([page(h, 1), page(h, 1)]);
		if (!a.ok || !b.ok) throw new Error("both polls answer");
		expect(b.record.data.events).toEqual(a.record.data.events);
		expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
		expect((await h.query(codex, "CF-SESSIONS-02", "next_page", { target_session_id: "s1" }))).toMatchObject({ ok: true, result: { page: 2, cursor: a.record.data.lastEventId } });
	});
});

describe("observation notices", () => {
	const observed = () => event({ session_id: "s1", surface: "codex", writer: "server", payload: { action: "session.shadow-observed", observer: "codex", target_surface: "omp", repo: REPO } });
	const context = (h: ReturnType<typeof harness>) => ({ features: h.features, lock: h.lock, deps: { now: clock().now } }) as never;

	test("Given another surface reads a session, when that session next asks for a brief with its session id, then the brief names the observer and the time.", async () => {
		const h = harness({ now: clock().now });
		const note = observed();
		await h.observe(note);
		const lines = await observationLines(context(h), "omp", "s1");
		expect(lines).toEqual([`Your session was observed by codex at ${note.ts}.`]);
		expect((await h.features.list("CF-SESSIONS-03"))[0]?.state).toBe("delivered");
		expect(await observationLines(context(h), "claude-code", "s1")).toEqual([]);
	});

	test("repeated observations by one surface are one line", async () => {
		const h = harness({ now: clock().now });
		await h.observe(observed());
		await h.observe(observed());
		const lines = await observationLines(context(h), "omp", "s1");
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("observed by codex 2 times");
	});

	test("Given the same observation event is delivered to the observer hook twice, when processed, then one notice exists.", async () => {
		const h = harness({ now: clock().now });
		const note = observed();
		await h.observe(note);
		await h.observe(note);
		expect(await h.features.list("CF-SESSIONS-03")).toHaveLength(1);
		await h.observe(event({ session_id: "s2", surface: "codex", writer: "codex", payload: { action: "session.shadow-observed", observer: "codex", target_surface: "omp" } }));
		expect(await h.features.list("CF-SESSIONS-03")).toHaveLength(1);
	});

	test("Given the session ends before reading, when swept, then the notice is lapsed and still listed for operators.", async () => {
		const h = harness({ now: clock().now });
		await h.observe(observed());
		await h.observe(event({ session_id: "s1", kind: "session.end" }));
		await h.sweep();
		const listed = await h.features.list("CF-SESSIONS-03");
		expect(listed.map((record) => record.state)).toEqual(["lapsed"]);
		expect((await h.act(claude, "CF-SESSIONS-03", listed[0]?.key ?? "", "acknowledge")).ok).toBe(false);
	});
});
