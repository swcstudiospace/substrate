import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { MIGRATION_MODULE, releaseModule } from "./release.ts";
import type { BootIdentity } from "./release.ts";
import { clock, fakeSql, named, OPERATOR } from "./testkit.ts";

const MIGRATION = "CF-SUBSTRATE-09";
const RELEASE = "CF-SUBSTRATE-10";
const COMMIT = "abc1234def";
const LOCK = "b".repeat(64);
const boot: BootIdentity = { host: "host-a", bootId: "boot-1", commit: COMMIT, lockfileSha256: LOCK, dirty: false };
const release = { kind: "release", commit: COMMIT, lockfileSha256: LOCK, version: "1.4.0" };

function migrations() {
	const schema = new Map<string, Set<string>>([["memory_entries", new Set(["id", "body"])]]);
	const sql = fakeSql((text, values) => {
		if (text.includes("information_schema.columns")) return [...(schema.get(String(values[0])) ?? [])].map((name) => ({ name }));
		return [{ left: 0 }];
	});
	const h = testHarness([MIGRATION_MODULE, releaseModule({ identity: () => boot })], { sql });
	const declare = () =>
		h.create(OPERATOR, MIGRATION, {
			id: "m1",
			minReaderRelease: "2.0.0",
			added: [{ table: "memory_entries", column: "body_v2" }],
			old: [{ table: "memory_entries", column: "body" }],
			convert: { table: "memory_entries", from: "body", to: "body_v2" },
		});
	const add = () => schema.get("memory_entries")?.add("body_v2");
	return { h, schema, declare, add };
}

describe(MIGRATION, () => {
	test("Given an old release still running, when contract is attempted, then it is refused", async () => {
		const { h, declare, add } = migrations();
		await h.features.create(RELEASE, release);
		await h.sweep();
		await declare();
		add();
		await h.act(OPERATOR, MIGRATION, "m1", "expand", { host: "host-a" });
		await h.act(OPERATOR, MIGRATION, "m1", "backfill");
		const outcome = await h.act(OPERATOR, MIGRATION, "m1", "contract");
		expect(outcome.ok).toBe(false);
		if (!outcome.ok) expect(outcome.error).toContain("host-a");
		expect((await h.features.get(MIGRATION, "m1"))?.state).toBe("BACKFILLED");
	});

	test("Given a rollback after expand, when the old release boots, then it works", async () => {
		const { h, schema, declare, add } = migrations();
		await declare();
		add();
		await h.act(OPERATOR, MIGRATION, "m1", "expand", { host: "host-a" });
		expect((await h.act(OPERATOR, MIGRATION, "m1", "rollback")).ok).toBe(false);
		schema.get("memory_entries")?.delete("body_v2");
		expect((await h.act(OPERATOR, MIGRATION, "m1", "rollback")).ok).toBe(true);
		expect(schema.get("memory_entries")?.has("body")).toBe(true);
		expect((await h.features.get(MIGRATION, "m1"))?.state).toBe("PENDING");
	});

	test("Given two hosts migrating at once, when both start, then one holds the lock", async () => {
		const { h, declare, add } = migrations();
		await declare();
		add();
		const outcomes = await Promise.all([
			h.act(OPERATOR, MIGRATION, "m1", "expand", { host: "host-a" }),
			h.act(OPERATOR, MIGRATION, "m1", "expand", { host: "host-b" }),
		]);
		expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
		expect(named(h.emitted, "substrate.migration.stage")).toHaveLength(1);
	});
});

describe(RELEASE, () => {
	test("Given a released build, when it boots, then its commit is attested", async () => {
		const h = testHarness([releaseModule({ identity: () => boot })]);
		await h.create(OPERATOR, RELEASE, release);
		await h.sweep();
		const record = await h.features.get<{ commit: string; version: string }>(RELEASE, "host-a|boot-1");
		expect(record?.state).toBe("ATTESTED");
		expect(record?.data).toMatchObject({ commit: COMMIT, version: "1.4.0" });
	});

	test("Given a hand-edited tree, when it boots, then it is MISMATCHED", async () => {
		const h = testHarness([releaseModule({ identity: () => ({ ...boot, dirty: true }) })]);
		await h.create(OPERATOR, RELEASE, release);
		await h.sweep();
		expect((await h.features.get(RELEASE, "host-a|boot-1"))?.state).toBe("MISMATCHED");
		expect(named(h.emitted, "substrate.release.mismatched")).toHaveLength(1);
	});

	test("Given the ledger down at boot, when it returns, then the record is delivered once", async () => {
		const time = clock();
		let up = false;
		const h = testHarness([releaseModule({ identity: () => boot, ledgerProbe: async () => up })], { now: time.now });
		await h.create(OPERATOR, RELEASE, release);
		await h.sweep();
		expect((await h.features.get(RELEASE, "host-a|boot-1"))?.state).toBe("DEPLOYED");
		expect(named(h.emitted, "substrate.release.attested")).toHaveLength(0);
		up = true;
		await h.sweep();
		await h.sweep();
		expect(named(h.emitted, "substrate.release.attested")).toHaveLength(1);
	});
});
