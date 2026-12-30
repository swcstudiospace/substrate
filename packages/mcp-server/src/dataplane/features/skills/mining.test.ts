import { describe, expect, test } from "bun:test";
import { CLAIM_LEASE_MS, MINING } from "./mining.ts";
import { hermes, ok, sha64, World } from "./testkit.ts";

describe("CF-SKILLS-12", () => {
	test("Given 150 unmined transcripts, when successive runs claim work, then every one is eventually offered exactly once.", async () => {
		const world = new World();
		const harness = world.harness();
		const offered: string[] = [];
		for (let run = 0; run < 2; run += 1) {
			let claimed = 0;
			for (let i = 0; i < 150; i += 1) {
				const made = ok(await harness.create(hermes, MINING, { transcriptId: `t${i}`, contentSha256: sha64(i) }));
				if (made.record.state !== "available" || claimed === 100) continue;
				ok(await harness.act(hermes, MINING, made.record.key, "claim", { session: `run${run}` }));
				ok(await harness.act(hermes, MINING, made.record.key, "skip", { reason: "nothing_reusable" }));
				offered.push(`t${i}`);
				claimed += 1;
			}
			world.time += CLAIM_LEASE_MS + 1;
			await harness.sweep();
		}
		expect(offered).toHaveLength(150);
		expect(new Set(offered).size).toBe(150);
	});

	test("Given two miner runs claim the same transcript, when both call, then one is refused.", async () => {
		const harness = new World().harness();
		const { record } = ok(await harness.create(hermes, MINING, { transcriptId: "t", contentSha256: sha64(1) }));
		const claims = await Promise.all(["a", "b"].map((session) => harness.act(hermes, MINING, record.key, "claim", { session })));
		expect(claims.filter((claim) => claim.ok)).toHaveLength(1);
	});
});
