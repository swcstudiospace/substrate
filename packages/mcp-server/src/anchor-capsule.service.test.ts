/** The anchor job's post-anchor capsule export. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

describe("exportMemoryCapsule", () => {
	test("an empty memory exports no capsule and writes no ledger note", async () => {
		const ledger = new FakeLedger();
		const index = { memoryEntriesForCapsule: async () => ({ entries: [], truncated: false }) } as unknown as IndexStore;
		const substrate = new Substrate(loadConfig({}), { index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect(await substrate.exportMemoryCapsule()).toBeNull();
		expect(ledger.events).toHaveLength(0);
	});
});
