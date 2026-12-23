/**
 * G2's lock: the event ledger has one write choke point. Every stored event passes `Substrate` (the single append, the buffer's delivery, the batch) so that it is announced, hashed
 * into its chain and counted; a new call to the ledger's row writers anywhere else would be a path that bypasses all of that. The one other caller is the operator's cross-layer
 * repair, which re-inserts a recorded event by its own plan. A new writer fails this test until it is reviewed and added here.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ALLOWED = new Set(["packages/mcp-server/src/service.ts", "packages/mcp-server/src/greptime.ts", "packages/mcp-server/src/cross-layer-reconcile-repair-run.ts"]);

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (name === "node_modules" || name === ".git" || name.startsWith(".wt")) return [];
		if (statSync(path).isDirectory()) return sources(path);
		return /\.ts$/.test(name) && !/\.(test|testkit)\.ts$/.test(name) && !/-testkit\.ts$/.test(name) ? [path] : [];
	});
}

describe("the ledger's write choke point", () => {
	test("only the reviewed files call the row writers", () => {
		const root = join(import.meta.dir, "..", "..", "..");
		const callers = sources(join(root, "packages")).filter((file) => /\.(insertEvent|insertEvents)\(/.test(readFileSync(file, "utf8"))).map((file) => relative(root, file));
		expect(callers.filter((file) => !ALLOWED.has(file))).toEqual([]);
		expect(callers).toContain("packages/mcp-server/src/service.ts");
	});
});
