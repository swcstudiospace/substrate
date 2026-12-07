/**
 * Wave B service wiring at the service seam (docs/anda-roadmap.md): `memory_search` composes through
 * the nexus behind `SUBSTRATE_ANDA_RECALL` — shadow records and serves nothing extra, enforce serves
 * the composed nexus hits as derived hits — against the recording {@link AndaFake}. No index, no
 * ledger: the composition's evidence row has nowhere to persist here, so what is asserted is the
 * served reply and the wiring's own stats.
 */
import { describe, expect, test } from "bun:test";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import { Substrate } from "./service.ts";

function substrateOver(fake: AndaFake, mode: string): Substrate {
	return new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: mode }), {
		index: null,
		greptime: null,
		andaFetch: fake.fetch,
	});
}

describe("memory_search Anda composition (Wave B)", () => {
	test("shadow composes and records the run, and the served reply gains nothing", async () => {
		const fake = new AndaFake();
		fake.texts.set("sub-unattributed", ["Deploys happen on Fridays."]);
		const substrate = substrateOver(fake, "shadow");
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(reply.derived).toEqual([]);
		expect(reply.entries).toEqual([]);
		const stats = substrate.andaStats();
		expect(stats).not.toBeNull();
		expect(stats?.recallMode).toBe("shadow");
		expect(stats?.lastRun).not.toBeNull();
		expect(fake.requests.some((request) => request.path === "/kip")).toBe(true);
	});

	test("enforce serves the composed nexus hits as derived hits", async () => {
		const fake = new AndaFake();
		fake.texts.set("sub-unattributed", ["Deploys happen on Fridays."]);
		const substrate = substrateOver(fake, "enforce");
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		const andaHits = reply.derived.filter((hit) => hit.bank === "anda");
		expect(andaHits.length).toBeGreaterThan(0);
		expect(andaHits[0]?.text).toContain("Deploys happen on Fridays.");
		expect(andaHits[0]?.derived).toBe(true);
	});

	test("the feature off constructs no wiring and the reply is the plain one", async () => {
		const fake = new AndaFake();
		const substrate = substrateOver(fake, "off");
		expect(substrate.andaStats()).toBeNull();
		const reply = await substrate.searchMemory("deploys happen", undefined, 10, false, "unattributed");
		expect(reply.derived).toEqual([]);
		expect(fake.requests).toEqual([]);
	});
});
