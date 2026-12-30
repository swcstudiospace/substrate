import { describe, expect, test } from "bun:test";
import { hostSession } from "./budgets.ts";
import { activate, create, daemon, digest, move, operator, refused, rig, scanner, stateOf } from "./testkit.ts";

const raise = (sessionId: string) => ({ sessionId, host: "h1", resource: "disk", limitEpoch: 0, used: 100, currentLimit: 100, requested: 60 });

describe("CF-REALM-10 mid-run budget extension", () => {
	test("Given two grants race for the last host capacity, When admitted, Then one is denied.", async () => {
		const r = rig();
		await r.note(hostSession("h1"), "realm.host.capacity", { resource: "disk", available: 100 });
		const a = await create(r, "CF-REALM-10", raise("s1"));
		const b = await create(r, "CF-REALM-10", raise("s2"));
		const both = await Promise.all([r.h.act(operator, "CF-REALM-10", a.key, "grant", {}), r.h.act(operator, "CF-REALM-10", b.key, "grant", {})]);
		expect(both.filter((o) => o.ok)).toHaveLength(1);
		await r.h.sweep();
		const states = [await stateOf(r, "CF-REALM-10", a.key), await stateOf(r, "CF-REALM-10", b.key)];
		expect(states.sort()).toEqual(["denied", "granted"]);
	});

	test("Given a daemon restart after grant, When reconciled, Then the extension applies once.", async () => {
		const r = rig();
		await r.note(hostSession("h1"), "realm.host.capacity", { resource: "disk", available: 100 });
		const a = await create(r, "CF-REALM-10", raise("s1"));
		await move(r, operator, "CF-REALM-10", a.key, "grant");
		const first = await move<{ newLimit: number }>(r, daemon, "CF-REALM-10", a.key, "apply", { enforcedLimit: 160 });
		const again = await r.h.act(daemon, "CF-REALM-10", a.key, "apply", { enforcedLimit: 160 });
		expect(again.ok && again.replayed).toBe(true);
		expect(first.data.newLimit).toBe(160);
	});

	test("a grant the session never used expires when the session ends", async () => {
		const r = rig();
		await r.note(hostSession("h1"), "realm.host.capacity", { resource: "disk", available: 100 });
		const a = await create(r, "CF-REALM-10", raise("s1"));
		await move(r, operator, "CF-REALM-10", a.key, "grant");
		await r.event("session.end", "s1");
		expect(await stateOf(r, "CF-REALM-10", a.key)).toBe("expired");
	});
});

const race = {
	originSession: "origin",
	originCheckpoint: "cp1",
	raceKey: "r1",
	originDigest: digest("a"),
	forks: [
		{ sessionId: "f1", worker: "omp" },
		{ sessionId: "f2", worker: "omp" },
	],
	judge: "claude-code",
};
const judge = { surface: "claude-code", isOperator: false, isServer: false } as const;

async function judging() {
	const r = rig();
	const made = await create(r, "CF-REALM-11", race);
	await r.note("f1", "realm.fork.bound", { race: made.key });
	await r.note("f2", "realm.fork.bound", { race: made.key });
	await r.note("f1", "realm.fork.finished", { race: made.key, passed: true });
	await r.note("f2", "realm.fork.finished", { race: made.key, passed: false });
	await r.note("origin", "realm.fork.origin", { race: made.key, digest: digest("a") });
	expect(await stateOf(r, "CF-REALM-11", made.key)).toBe("judging");
	return { r, key: made.key };
}

describe("CF-REALM-11 checkpoint fork race", () => {
	test("Given the origin is written during the race, When adopting, Then adoption is refused.", async () => {
		const { r, key } = await judging();
		await r.event("file.edit", "origin");
		refused(await r.h.act(judge, "CF-REALM-11", key, "adopt", { winner: "f1" }), /origin was written/);
		await move(r, judge, "CF-REALM-11", key, "discard", { why: "origin moved" });
		expect(await stateOf(r, "CF-REALM-11", key)).toBe("discarded");
	});

	test("Given a crash after adoption, When resumed, Then losing forks are reaped once.", async () => {
		const { r, key } = await judging();
		await move(r, judge, "CF-REALM-11", key, "adopt", { winner: "f1" });
		const losers = async () => {
			const out = await r.h.query(daemon, "CF-REALM-11", "losers", { originSession: "origin" });
			return out.ok ? out.result : out.error;
		};
		expect(await losers()).toEqual([{ race: key, sessionId: "f2" }]);
		await r.note("f2", "realm.fork.reaped", { race: key });
		expect(await losers()).toEqual([]);
	});

	test("a fork worker cannot judge", async () => {
		const r = rig();
		refused(await r.h.create(daemon, "CF-REALM-11", { ...race, judge: "omp" }), /fork worker/);
	});
});

const out = { sessionId: "s1", path: "dist/app.tar", digest: digest("d"), bytes: 10, destination: "releases/app.tar" };

describe("CF-REALM-12 sandbox artefact release quarantine", () => {
	test("Given the file changes after scanning, When released, Then only the scanned bytes are copied.", async () => {
		const r = rig();
		await activate(r, { releaseDestinations: ["releases"] });
		const made = await create(r, "CF-REALM-12", out);
		await move(r, scanner, "CF-REALM-12", made.key, "claim");
		refused(await r.h.act(scanner, "CF-REALM-12", made.key, "release", { scannedDigest: digest("9"), findings: [] }), /not the quarantined/);
		const released = await move(r, scanner, "CF-REALM-12", made.key, "release", { scannedDigest: digest("d"), findings: [] });
		expect(released.data).toMatchObject({ digest: digest("d"), bytes: 10, destination: "releases/app.tar" });
	});

	test("Given a release is retried, When the destination already has the digest, Then no second copy is made.", async () => {
		const r = rig();
		await activate(r, { releaseDestinations: ["releases"] });
		const made = await create(r, "CF-REALM-12", out);
		await move(r, scanner, "CF-REALM-12", made.key, "claim");
		const scan = { scannedDigest: digest("d"), findings: [] };
		await move(r, scanner, "CF-REALM-12", made.key, "release", scan);
		const again = await r.h.act(scanner, "CF-REALM-12", made.key, "release", scan);
		expect(again.ok && again.replayed).toBe(true);
		const asked = await create(r, "CF-REALM-12", out);
		expect(asked).toMatchObject({ key: made.key, state: "released", data: { digest: digest("d"), destination: "releases/app.tar" } });
	});

	test("the agent whose file is held cannot claim it, so it cannot report it clean", async () => {
		const r = rig();
		await activate(r, { releaseDestinations: ["releases"] });
		const made = await create(r, "CF-REALM-12", out);
		refused(await r.h.act(daemon, "CF-REALM-12", made.key, "claim", {}), /SUBSTRATE_DATAPLANE_RUNNERS/);
		refused(await r.h.act(daemon, "CF-REALM-12", made.key, "release", { scannedDigest: digest("d"), findings: [] }));
		expect(await stateOf(r, "CF-REALM-12", made.key)).toBe("quarantined");
	});

	test("the producer cannot override a flag", async () => {
		const r = rig();
		const made = await create(r, "CF-REALM-12", out);
		await move(r, scanner, "CF-REALM-12", made.key, "claim");
		await move(r, scanner, "CF-REALM-12", made.key, "flag", { scannedDigest: digest("d"), findings: ["private key"] });
		refused(await r.h.act(daemon, "CF-REALM-12", made.key, "override", { reason: "fine" }));
		await move(r, operator, "CF-REALM-12", made.key, "override", { reason: "test key" });
		expect(await stateOf(r, "CF-REALM-12", made.key)).toBe("released");
	});
});
