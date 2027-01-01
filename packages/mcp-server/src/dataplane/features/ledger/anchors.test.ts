import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOUR_MS, hourIso } from "@substrate/ledger";
import { SWEEP_SLOT_MS } from "../../engine/engine.ts";
import { SUPPLEMENT_CHECKS_PER_RUN, SUPPLEMENT_CREATES_PER_RUN } from "./supplements.ts";
import { HOUR0, OPERATOR, PERIOD, World } from "./testkit.ts";

const states = async (harness: ReturnType<World["start"]>, id: "CF-LEDGER-09" | "CF-LEDGER-10"): Promise<string[]> =>
	(await harness.features.list(id)).toSorted((a, b) => a.key.localeCompare(b.key)).map((record) => record.state);

describe("CF-LEDGER-06", () => {
	test("Given expchain without a genesis hash, then status is misconfigured and health is degraded.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-06"], { env: { SUBSTRATE_EVM_ANCHOR: "on", SUBSTRATE_EVM_ANCHOR_NETWORK: "expchain", SUBSTRATE_EVM_ANCHOR_ADDRESS: `0x${"1".repeat(40)}` } });
		world.add();
		world.anchor();
		await harness.sweep();
		const record = await harness.features.get("CF-LEDGER-06", `${PERIOD}:evm`);
		expect(record?.state).toBe("misconfigured");
		const health = await harness.query(OPERATOR, "CF-LEDGER-06", "health");
		expect(health.ok && health.result).toMatchObject({ status: "degraded", legs: [{ chain: "solana-devnet", status: "landed" }, { chain: "evm", status: "misconfigured" }] });
	});

	test("Given auto with no pinned genesis, then health reports the evm leg waiting and why, without using it.", async () => {
		const directory = mkdtempSync(join(tmpdir(), "evm-genesis-"));
		try {
			const genesisFile = join(directory, "genesis.json");
			const env = { SUBSTRATE_EVM_ANCHOR: "auto", SUBSTRATE_EVM_ANCHOR_NETWORK: "expchain", SUBSTRATE_EVM_ANCHOR_ADDRESS: `0x${"1".repeat(40)}`, SUBSTRATE_EVM_GENESIS_FILE: genesisFile };
			const world = new World();
			const harness = world.start(["CF-LEDGER-06"], { env, ports: { env } });
			world.add();
			world.anchor();
			await harness.sweep();
			expect(await harness.features.get("CF-LEDGER-06", `${PERIOD}:evm`)).toBeNull();
			const health = await harness.query(OPERATOR, "CF-LEDGER-06", "health");
			expect(health.ok && health.result).toMatchObject({
				status: "ok",
				legs: [{ chain: "solana-devnet", status: "landed" }, { chain: "evm", status: "waiting", lastError: expect.stringContaining("expchain genesis is not pinned yet") }],
			});
			writeFileSync(genesisFile, JSON.stringify({ chain_id: 18880, genesis_hash: `0x${"a".repeat(64)}` }));
			const pinned = await harness.query(OPERATOR, "CF-LEDGER-06", "health");
			expect(pinned.ok && pinned.result).toMatchObject({ legs: [{}, { chain: "evm", status: "waiting", lastError: expect.stringContaining("next start") }] });
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

	test("Given a toggle typo, then startup reports the unrecognised value.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-06"], { ports: { env: { SUBSTRATE_EVM_ANCHOR: "onn" } } });
		expect(world.logs.join("\n")).toContain("SUBSTRATE_EVM_ANCHOR is not a recognised value");
		const health = await harness.query(OPERATOR, "CF-LEDGER-06", "health");
		expect(health.ok && health.result).toMatchObject({ status: "degraded" });
	});
});

describe("CF-LEDGER-06 warnings", () => {
	test("warnings a surface appended do not make a leg fail", async () => {
		const world = new World();
		world.now = HOUR0 + HOUR_MS + 60_000;
		world.add();
		const harness = world.start(["CF-LEDGER-06"]);
		for (let i = 0; i < 3; i++) world.add({ kind: "warning", session_id: `anchor:${PERIOD.slice(0, 13)}`, payload: { period_start: PERIOD, reason: "forged" } });
		await harness.features.create("CF-LEDGER-06", { period_start: PERIOD, chain: "solana-devnet" });
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-06", `${PERIOD}:solana-devnet`))?.state).toBe("pending");
	});
});

describe("CF-LEDGER-08 sweep bounds", () => {
	test("a backlog of anchored hours is picked up and checked a bounded number per run", async () => {
		const world = new World();
		const hours = Array.from({ length: SUPPLEMENT_CHECKS_PER_RUN + 6 }, (_, at) => HOUR0 - at * HOUR_MS);
		for (const hour of hours) {
			world.add({}, hour);
			world.anchor(hour);
		}
		const harness = world.start(["CF-LEDGER-08"]);
		const records = () => harness.features.list("CF-LEDGER-08", { limit: 500 });
		await harness.sweep();
		expect(await records()).toHaveLength(SUPPLEMENT_CREATES_PER_RUN);
		await harness.sweep();
		await harness.sweep();
		expect(await records()).toHaveLength(hours.length);

		for (const hour of hours) world.add({}, hour + 1);
		const supplemented = async () => (await records()).filter((record) => record.state !== "anchored").length;
		await harness.sweep();
		const first = await supplemented();
		expect(first).toBeGreaterThan(0);
		expect(first).toBeLessThanOrEqual(SUPPLEMENT_CHECKS_PER_RUN);
		await harness.sweep();
		await harness.sweep();
		expect(await supplemented()).toBe(hours.length);
	});

	for (const [name, leafReadMs, longestRun] of [
		["a cold start with reads of many seconds ends each run within the sweep slot", 22_000, SWEEP_SLOT_MS],
		["a read longer than the slot holds a run for that one item and starves no part", 80_000, 80_000],
	] as const) {
		test(name, async () => {
			const world = new World();
			const hours = Array.from({ length: 4 }, (_, at) => HOUR0 - at * HOUR_MS);
			for (const hour of hours) {
				world.add({}, hour);
				world.anchor(hour);
			}
			const harness = world.start(["CF-LEDGER-08"]);
			world.leafReadMs = leafReadMs;
			const records = () => harness.features.list("CF-LEDGER-08", { limit: 500 });
			const run = async () => {
				const started = world.now;
				await harness.sweep();
				expect(world.now - started).toBeLessThanOrEqual(longestRun);
			};
			await run();
			expect(await records()).toHaveLength(1);
			// The oldest hour is picked up first: a late event in it is found while the others are still being picked up.
			const oldest = HOUR0 - (hours.length - 1) * HOUR_MS;
			world.add({}, oldest + 1);
			for (let at = 0; at < 4; at++) await run();
			expect((await harness.features.get("CF-LEDGER-08", hourIso(oldest)))?.state).not.toBe("anchored");
			for (let at = 0; at < 8; at++) await run();
			expect(await records()).toHaveLength(hours.length);
		});
	}

	test("an hour whose members do not fit a record is refused without reading them", async () => {
		const world = new World();
		for (let at = 0; at < 6_001; at++) world.add({}, HOUR0 + at);
		world.anchor(HOUR0);
		const harness = world.start(["CF-LEDGER-08"]);
		world.leafReadMs = 60_000;
		const started = world.now;
		await harness.sweep();
		expect(world.now).toBe(started);
		expect(await harness.features.list("CF-LEDGER-08", { limit: 10 })).toEqual([]);
	});

	test("a late event in the newest hour is detected in one run despite a large backlog", async () => {
		const world = new World();
		const hours = Array.from({ length: SUPPLEMENT_CHECKS_PER_RUN * 3 }, (_, at) => HOUR0 - (SUPPLEMENT_CHECKS_PER_RUN * 3 - 1 - at) * HOUR_MS);
		for (const hour of hours) {
			world.add({}, hour);
			world.anchor(hour);
		}
		const harness = world.start(["CF-LEDGER-08"]);
		for (let run = 0; run < hours.length / SUPPLEMENT_CREATES_PER_RUN; run++) {
			world.now += 60_000;
			await harness.sweep();
		}
		world.add({}, HOUR0 + 1);
		world.now += 60_000;
		await harness.sweep();
		expect((await harness.features.get("CF-LEDGER-08", hourIso(HOUR0)))?.state).toBe("supplemented");
	});
});

describe("CF-LEDGER-09", () => {
	const threeHours = (world: World, hours: readonly number[]): void => {
		for (const hour of hours) {
			world.add({}, HOUR0 - hour * HOUR_MS);
			world.anchor(HOUR0 - hour * HOUR_MS);
		}
	};

	test("Given a removed hour in the middle, then verification names it.", async () => {
		const world = new World();
		threeHours(world, [3, 2, 1]);
		const harness = world.start(["CF-LEDGER-08", "CF-LEDGER-09"]);
		await harness.sweep();
		expect(await states(harness, "CF-LEDGER-09")).toEqual(["verified", "verified", "verified"]);
		world.anchors.delete(HOUR0 - 2 * HOUR_MS);
		const chain = await harness.query(OPERATOR, "CF-LEDGER-09", "chain");
		expect(chain.ok && chain.result).toMatchObject({ ok: false, problem: `hour ${hourIso(HOUR0 - 2 * HOUR_MS)} is missing` });
	});

	test("hours anchored more than a day late are still checkpointed and linked", async () => {
		const world = new World();
		threeHours(world, [72]);
		const harness = world.start(["CF-LEDGER-08", "CF-LEDGER-09"]);
		await harness.sweep();
		threeHours(world, [48, 30, 1]);
		await harness.sweep();
		expect(await states(harness, "CF-LEDGER-09")).toEqual(["verified", "verified", "verified", "verified"]);
	});

	test("Given empty hours, then the link skips them without reporting a break.", async () => {
		const world = new World();
		threeHours(world, [9, 5, 1]);
		const harness = world.start(["CF-LEDGER-08", "CF-LEDGER-09"]);
		await harness.sweep();
		expect(await states(harness, "CF-LEDGER-09")).toEqual(["verified", "verified", "verified"]);
	});
});

describe("CF-LEDGER-10", () => {
	const outage = (world: World): void => {
		for (let hour = 1; hour <= 240; hour++) world.add({}, HOUR0 - hour * HOUR_MS);
	};

	test("Given a 10-day outage, then every unanchored hour is still listed and catch-up is paced to RPC limits.", async () => {
		const world = new World();
		outage(world);
		const harness = world.start(["CF-LEDGER-10"]);
		await harness.sweep();
		const report = await harness.query(OPERATOR, "CF-LEDGER-10", "backlog");
		const result = report.ok ? (report.result as { status: string; unanchored: string[]; catchUp: unknown }) : null;
		expect(result?.unanchored).toHaveLength(240);
		expect(result?.catchUp).toEqual({ hoursPerRun: 24, runs: 10 });
		expect(result?.status).toBe("breached");
		world.ledgerDown = true;
		const blind = await harness.query(OPERATOR, "CF-LEDGER-10", "backlog");
		expect(blind.ok && blind.result).toMatchObject({ status: "unknown" });
	});

	test("Given a breached period, then an operator re-anchor is required and recorded.", async () => {
		const world = new World();
		const period = hourIso(HOUR0 - 200 * HOUR_MS);
		world.add({}, Date.parse(period));
		const harness = world.start(["CF-LEDGER-10"]);
		await harness.sweep();
		expect(await states(harness, "CF-LEDGER-10")).toEqual(["breached"]);
		const entry = async () => {
			const report = await harness.query(OPERATOR, "CF-LEDGER-10", "backlog");
			return report.ok ? (report.result as { breached: unknown[] }).breached[0] : null;
		};
		expect(await entry()).toMatchObject({ periodStart: period, reanchorRequired: true, reanchorEventId: null });
		const note = world.add({ session_id: null, payload: { action: "anchor.reanchor", period_start: period } }, world.now);
		expect(await entry()).toMatchObject({ reanchorEventId: note.id });
	});
});
