import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLACEMENT } from "../packages/mcp-server/src/dataplane-router.ts";
import report from "../docs/spacetimedb-spike.json";
import { FixtureMirror, judgeSpike, main, mirrorConverges, productionUses } from "./spacetime-spike.ts";

describe("SpacetimeDB presence spike (XFD-26)", () => {
	test("the committed record is current, has every criterion judged, and is a no-go while anything is unmeasured", async () => {
		expect(await main(["--check"], {})).toBe(0);
		expect(report.criteria.map((row) => [row.id, row.result])).toEqual([
			["converges", "pass"],
			["latency", "unmeasured"],
			["cost", "unmeasured"],
			["independence", "pass"],
		]);
		expect(report.verdict).toBe("no-go");
	});

	test("the verdict is a go only when every criterion passes", () => {
		const met = { converges: true, productionUses: 0, cloudP50Ms: 20, monthlyUsd: 5 };
		expect(judgeSpike(met).verdict).toBe("go");
		for (const miss of [{ converges: false }, { productionUses: 1 }, { cloudP50Ms: null }, { cloudP50Ms: 51 }, { monthlyUsd: null }, { monthlyUsd: 11 }]) {
			expect(judgeSpike({ ...met, ...miss }).verdict).toBe("no-go");
		}
	});

	test("the fixture catches a mirror that lets a late heartbeat win", async () => {
		expect(await mirrorConverges(new FixtureMirror())).toBe(true);
		class LastWriteWins extends FixtureMirror {
			override async upsert(row: Parameters<FixtureMirror["upsert"]>[0]): Promise<void> {
				await this.remove(row.sessionId);
				await super.upsert(row);
			}
		}
		expect(await mirrorConverges(new LastWriteWins())).toBe(false);
	});

	test("no production path depends on it, and a use would be found", async () => {
		expect(await productionUses()).toEqual([]);
		expect(PLACEMENT.presence).toEqual({ dataClass: "presence", residency: "local-only", stores: ["dragonfly"] });
		const root = mkdtempSync(join(tmpdir(), "xfd131-spike-"));
		try {
			mkdirSync(join(root, "packages/x"), { recursive: true });
			writeFileSync(join(root, "packages/x/a.ts"), 'import { DbConnection } from "spacetimedb";\n');
			writeFileSync(join(root, "packages/x/b.ts"), 'import "spacetimedb";\n');
			writeFileSync(join(root, "packages/x/c.ts"), 'const m = await import("spacetimedb");\n');
			writeFileSync(join(root, "packages/x/d.ts"), 'const m = require("@clockworklabs/spacetime-db");\n');
			expect(await productionUses(root)).toEqual(["packages/x/a.ts", "packages/x/b.ts", "packages/x/c.ts", "packages/x/d.ts"]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("any value but off is refused, because there is no live adapter", async () => {
		for (const value of ["shadow", "enforce", "on"]) expect(await main(["--check"], { SUBSTRATE_SPACETIME: value })).toBe(2);
		expect(await main(["--check"], { SUBSTRATE_SPACETIME: " OFF " })).toBe(0);
	});
});
