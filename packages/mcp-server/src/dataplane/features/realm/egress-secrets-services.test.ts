import { describe, expect, test } from "bun:test";
import { activate, create, daemon, move, refused, reviewer, rig, stateOf } from "./testkit.ts";

const ceiling = { egressCeiling: { hosts: ["api.example"], maxSeconds: 600 } };
const ask = { sessionId: "s1", host: "api.example", port: 443, purpose: "fetch", ordinal: 1 };

async function enforce(r: ReturnType<typeof rig>) {
	const out = await r.h.query(daemon, "CF-REALM-04", "enforce", { sessionId: "s1", connections: [{ host: "api.example", port: 443 }] });
	if (!out.ok) throw new Error(out.error);
	return out.result as { allows: unknown[]; cut: unknown[] };
}

describe("CF-REALM-04 egress access request tickets", () => {
	test("Given a revocation while a connection is open, When enforced, Then that connection is cut and audited.", async () => {
		const r = rig();
		await activate(r, ceiling);
		const ticket = await create(r, "CF-REALM-04", ask);
		await move(r, reviewer, "CF-REALM-04", ticket.key, "grant", { seconds: 60 });
		expect((await enforce(r)).cut).toEqual([]);
		const revoked = await move<{ by: string }>(r, reviewer, "CF-REALM-04", ticket.key, "revoke");
		expect((await enforce(r)).cut).toEqual([{ host: "api.example", port: 443 }]);
		expect(revoked.data.by).toBe("claude-code");
	});

	test("Given a daemon restart, When rules are rebuilt, Then expired tickets are not restored.", async () => {
		const r = rig();
		await activate(r, ceiling);
		const ticket = await create(r, "CF-REALM-04", ask);
		await move(r, reviewer, "CF-REALM-04", ticket.key, "grant", { seconds: 60 });
		r.tick(61);
		expect((await enforce(r)).allows).toEqual([]);
		await r.h.sweep();
		expect(await stateOf(r, "CF-REALM-04", ticket.key)).toBe("expired");
	});

	test("an approver reads the request it decides on", async () => {
		const r = rig();
		await create(r, "CF-REALM-04", ask);
		const seen = await create<{ host: string; purpose: string }>(r, "CF-REALM-04", ask, reviewer);
		expect(seen.data).toMatchObject({ host: "api.example", purpose: "fetch" });
	});

	test("a grant never exceeds the ceiling, and the requester cannot approve", async () => {
		const r = rig();
		const ticket = await create(r, "CF-REALM-04", ask);
		refused(await r.h.act(reviewer, "CF-REALM-04", ticket.key, "grant", { seconds: 60 }), /ceiling/);
		await activate(r, ceiling);
		refused(await r.h.act(reviewer, "CF-REALM-04", ticket.key, "grant", { seconds: 601 }), /at most 600/);
		refused(await r.h.act(daemon, "CF-REALM-04", ticket.key, "grant", { seconds: 60 }));
	});
});

const secrets = { secrets: [{ name: "npm", audiences: ["registry"], maxTtlSeconds: 300, maxUses: 2 }] };
const lease = { sessionId: "s1", secretName: "npm", audience: "registry", ordinal: 1 };

describe("CF-REALM-05 scoped secret leases", () => {
	test("Given a sandbox is snapshotted during a lease, When restored, Then no secret value is present.", async () => {
		const r = rig();
		await activate(r, secrets);
		refused(await r.h.create(daemon, "CF-REALM-05", { ...lease, value: "hunter2" }));
		const made = await create(r, "CF-REALM-05", lease);
		await move(r, daemon, "CF-REALM-05", made.key, "issue");
		// The restored session asks again and gets the lease back: names and limits, never a value.
		const restored = await create<Record<string, unknown>>(r, "CF-REALM-05", lease);
		expect(restored.state).toBe("issued");
		expect(Object.keys(restored.data).sort()).toEqual(["audience", "expiresAt", "maxUses", "secretName", "sessionId", "ttlSeconds", "why"]);
		expect(JSON.stringify([restored, r.h.emitted])).not.toContain("hunter2");
	});

	test("Given concurrent uses of the last permit, When served, Then one succeeds.", async () => {
		const r = rig();
		await activate(r, secrets);
		const made = await create(r, "CF-REALM-05", { ...lease, maxUses: 2 });
		await move(r, daemon, "CF-REALM-05", made.key, "issue");
		refused(await r.h.act(daemon, "CF-REALM-05", made.key, "redeem", { useId: "u1" }), /uses remain/);
		await r.note("s1", "realm.secret.used", { lease: made.key, useId: "u1" });
		const both = await Promise.all([
			r.h.act(daemon, "CF-REALM-05", made.key, "redeem", { useId: "u2" }),
			r.h.act(daemon, "CF-REALM-05", made.key, "redeem", { useId: "u3" }),
		]);
		expect(both.filter((o) => o.ok)).toHaveLength(1);
		expect(await stateOf(r, "CF-REALM-05", made.key)).toBe("exhausted");
	});

	test("an undeclared audience is refused and a stopped session revokes", async () => {
		const r = rig();
		await activate(r, secrets);
		const bad = await create(r, "CF-REALM-05", { ...lease, audience: "elsewhere" });
		refused(await r.h.act(daemon, "CF-REALM-05", bad.key, "issue", {}), /audience/);
		await move(r, daemon, "CF-REALM-05", bad.key, "refuse");
		const good = await create(r, "CF-REALM-05", { ...lease, ordinal: 2 });
		await move(r, daemon, "CF-REALM-05", good.key, "issue");
		await r.event("session.end", "s1", "claude-code");
		expect(await stateOf(r, "CF-REALM-05", good.key)).toBe("issued");
		await r.event("session.end", "s1");
		expect(await stateOf(r, "CF-REALM-05", good.key)).toBe("revoked");
	});
});

const unit = { sessionId: "s1", serviceName: "web", argv: ["serve"], port: 3000 };

async function started() {
	const r = rig();
	const made = await create(r, "CF-REALM-06", unit);
	refused(await r.h.act(daemon, "CF-REALM-06", made.key, "start", {}), /not active/);
	await r.note("s1", "realm.session.state", { to: "active" });
	await move(r, daemon, "CF-REALM-06", made.key, "start");
	return { r, key: made.key };
}

describe("CF-REALM-06 supervised sandbox services", () => {
	test("a failed service starts again as the next generation", async () => {
		const { r, key } = await started();
		await move(r, daemon, "CF-REALM-06", key, "exitedEarly", { code: 1 });
		await r.note("s1", "realm.service.stop", { unit: key });
		await move(r, daemon, "CF-REALM-06", key, "giveUp");
		const next = await create(r, "CF-REALM-06", { ...unit, generation: 1 });
		expect(next.key).not.toBe(key);
		expect(next.state).toBe("declared");
	});

	test("Given a daemon restart, When reconciling, Then a live service is adopted and not started twice.", async () => {
		const { r, key } = await started();
		const ready = await move(r, daemon, "CF-REALM-06", key, "probe", { port: 3000 });
		const again = await create(r, "CF-REALM-06", unit);
		expect(again.state).toBe("ready");
		expect(again.version).toBe(ready.version);
		const restart = await r.h.act(daemon, "CF-REALM-06", key, "start", {});
		expect(!restart.ok || restart.replayed).toBe(true);
		expect(await stateOf(r, "CF-REALM-06", key)).toBe("ready");
	});

	test("Given an explicit stop during backoff, When the timer fires, Then nothing starts.", async () => {
		const { r, key } = await started();
		await move(r, daemon, "CF-REALM-06", key, "exitedEarly", { code: 1 });
		await r.note("s1", "realm.service.stop", { unit: key });
		r.tick(600);
		refused(await r.h.act(daemon, "CF-REALM-06", key, "retry", { attempt: 1 }), /stopped/);
		await move(r, daemon, "CF-REALM-06", key, "giveUp");
		expect(await stateOf(r, "CF-REALM-06", key)).toBe("failed");
	});
});
