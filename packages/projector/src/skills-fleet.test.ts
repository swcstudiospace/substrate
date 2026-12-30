/** The projector's withdrawal receipts, over its own HTTP client into CF-SKILLS-10. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { WITHDRAWAL, type WithdrawalData } from "../../mcp-server/src/dataplane/features/skills/fleet.ts";
import { ok, operator, row, World } from "../../mcp-server/src/dataplane/features/skills/testkit.ts";
import { parseObject } from "./dataplane/client.ts";
import { type Entry, ROOTS } from "./skills.ts";
import { type FleetOptions, reportFleet } from "./skills-fleet.ts";

test("A receipt is sent when what a root did changes, and the withdrawal follows it.", async () => {
	const dir = mkdtempSync(join(tmpdir(), "fleet-receipts-"));
	try {
		const world = new World();
		world.rows.push(row({ name: "bad", pr_number: 2, state: "retired", decided_at: "2026-01-01T00:00:00.000Z" }));
		const harness = world.harness();
		await harness.sweep();
		const key = "swcstudiospace/agent-skills|bad|2026-01-01T00:00:00.000Z";
		ok(await harness.act(operator, WITHDRAWAL, key, "order", { roots: [{ host: "h1", root: "claude" }] }));
		const sent: unknown[] = [];
		const fleet: FleetOptions = {
			host: "h1",
			link: {
				surface: "substrate",
				env: { SUBSTRATE_TOKEN: "test-token" },
				fetchImpl: async (_url, init) => {
					const { payload } = parseObject(String(init.body)) as { payload: Record<string, unknown> };
					const { action, ...rest } = payload;
					sent.push(action);
					await harness.observe(world.event("substrate", String(action), rest));
					return new Response("{}", { status: 202 });
				},
			},
		};
		const tick = (entries: [string, Entry][]) =>
			reportFleet(fleet, ROOTS.filter((root) => root.id === "claude").map((root) => ({ root, exists: true, entries: new Map(entries) })), [], [{ key, name: "bad", state: "ordered" }], dir, join(dir, "receipts"), null);
		const record = () => harness.features.get<WithdrawalData>(WITHDRAWAL, key);

		await tick([["bad", { type: "dir" }]]);
		await tick([["bad", { type: "dir" }]]);
		expect((await record())?.state).toBe("partial");
		expect(sent).toEqual(["skills.root.receipt"]);

		await tick([]);
		expect((await record())?.state).toBe("complete");
		expect((await record())?.data.receipts).toMatchObject([{ host: "h1", root: "claude", action: "unlinked" }]);
		expect(sent.length).toBe(2);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
