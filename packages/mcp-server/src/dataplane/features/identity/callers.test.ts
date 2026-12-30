import { describe, expect, test } from "bun:test";
import { ANONYMOUS } from "./anonymous.ts";
import { LOCK_AFTER, LOCKOUT, THROTTLE_AFTER, WINDOW_MS } from "./lockout.ts";
import { DAY, HOUR, MINUTE, OMP, OPERATOR, ok, world, type World } from "./testkit.ts";

/** Runs the recorder every five minutes for `ms`. */
async function record(w: World, ms: number) {
	for (let passed = 0; passed < ms; passed += 5 * MINUTE) {
		w.advance(5 * MINUTE);
		await w.identity.anonymous.flush(w.context);
	}
}
const gate = async (w: World) => (await w.h.features.list(ANONYMOUS, { keyPrefix: "gate:" }))[0];

describe("CF-IDENTITY-05 anonymous retirement gate", () => {
	test("Given an untokened POST yesterday, when a restart happens, then the gate still lists that route and claimed surface.", async () => {
		const w = world();
		w.identity.anonymous.seen("/events", "cursor", w.now());
		await w.identity.anonymous.flush(w.context);
		w.advance(DAY);
		// The buffer of a restarted process is empty; the answer comes from the stored sightings.
		const answer = await w.h.query(OMP, ANONYMOUS, "blockers");
		expect(answer.ok && (answer.result as { routes: unknown[] }).routes).toMatchObject([{ route: "/events", claimedSurface: "cursor", calls: 1 }]);
	});

	test("Given the recorder was down for an hour, when the window is evaluated, then it is not quiet.", async () => {
		const w = world();
		await w.h.sweep();
		await record(w, 3 * DAY);
		w.advance(HOUR);
		await record(w, 4 * DAY);
		const found = await gate(w);
		expect((await w.h.features.act(ANONYMOUS, found?.key ?? "", "quiet")).ok).toBe(false);
		await record(w, 4 * DAY);
		expect(ok(await w.h.features.act(ANONYMOUS, found?.key ?? "", "quiet")).state).toBe("quiet");
	}, 30_000);

	test("an untokened call after approval blocks the gate before the restart", async () => {
		const w = world();
		await w.h.sweep();
		await record(w, 7 * DAY + HOUR);
		await w.h.sweep();
		const key = (await gate(w))?.key ?? "";
		ok(await w.h.act(OPERATOR, ANONYMOUS, key, "approve"));
		w.advance(MINUTE);
		w.identity.anonymous.seen("/mcp", "none", w.now());
		await w.h.sweep();
		expect((await gate(w))?.state).toBe("blocked");
	}, 30_000);
});

const probe = (w: World, address: string) => w.identity.failures.refused(w.context, { address, reason: "unknown-bearer" });

describe("CF-IDENTITY-06 refused callers", () => {
	test("Given hundreds of unknown bearers from one source, when the threshold passes, then further unauthenticated requests get 429 and one record exists.", async () => {
		const w = world();
		for (let call = 0; call < 300; call += 1) await probe(w, "203.0.113.5");
		expect((await w.identity.failures.admit(w.context, { address: "203.0.113.5", surface: null }))?.status).toBe(429);
		expect(await w.identity.failures.admit(w.context, { address: "203.0.113.6", surface: null })).toBeNull();
		const records = await w.h.features.list(LOCKOUT);
		expect(records).toHaveLength(1);
		expect(records[0]?.state).toBe("locked");
		expect(JSON.stringify(records)).not.toContain("203.0.113.5");
	});

	test("Given a locked source behind a shared proxy, when a valid token is presented, then it is admitted.", async () => {
		const w = world();
		for (let call = 0; call <= LOCK_AFTER; call += 1) await probe(w, "198.51.100.1");
		expect(await w.identity.failures.admit(w.context, { address: "198.51.100.1", surface: "omp" })).toBeNull();
	});

	test("Given a guest repeatedly calling a forbidden tool, when the threshold passes, then its seat is throttled and the refusals are listed.", async () => {
		const w = world();
		for (let call = 0; call <= THROTTLE_AFTER; call += 1) {
			await w.identity.failures.refused(w.context, { address: "198.51.100.2", reason: "guest-refused", surface: "guest-01", tool: "graph_claim" });
		}
		expect((await w.identity.failures.admit(w.context, { address: "198.51.100.9", surface: "guest-01" }))?.status).toBe(429);
		const answer = await w.h.query(OPERATOR, LOCKOUT, "refusals");
		expect(answer.ok && (answer.result as { sources: { surface: string; refused: string[] }[] }).sources[0]?.refused).toContain("graph_claim");
	});

	test("a throttle cools after a quiet window, and a lifted lockout counts again", async () => {
		const w = world();
		for (let call = 0; call <= THROTTLE_AFTER; call += 1) await probe(w, "192.0.2.1");
		w.advance(WINDOW_MS);
		await w.h.sweep();
		expect((await w.h.features.list(LOCKOUT))[0]?.state).toBe("expired");
		for (let call = 0; call <= LOCK_AFTER; call += 1) await probe(w, "192.0.2.2");
		const locked = (await w.h.features.list(LOCKOUT, { state: "locked" }))[0];
		ok(await w.h.act(OPERATOR, LOCKOUT, locked?.key ?? "", "lift"));
		expect(await w.identity.failures.admit(w.context, { address: "192.0.2.2", surface: null })).toBeNull();
		await probe(w, "192.0.2.2");
		expect((await w.h.features.get(LOCKOUT, locked?.key ?? ""))?.state).toBe("counting");
	});
});
