/** XFD-79: the script runs only against a twin and only with fixtures that expect something. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

async function run(fixtures: unknown, env: Record<string, string>): Promise<{ code: number; err: string }> {
	const dir = mkdtempSync(join(tmpdir(), "golden-"));
	try {
		const path = join(dir, "fixtures.json");
		writeFileSync(path, JSON.stringify(fixtures));
		const child = Bun.spawn(["bun", join(import.meta.dir, "../../../scripts/golden-recall-eval.ts"), "--twin", "--fixtures", path], {
			env: { PATH: process.env.PATH ?? "", SUBSTRATE_GOLDEN_RECALL_TWIN: "on", ...env },
			stdout: "ignore",
			stderr: "pipe",
		});
		const err = await new Response(child.stderr).text();
		return { code: await child.exited, err };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("golden recall eval script", () => {
	test("refuses a configured plane that is not loopback", async () => {
		const { code, err } = await run([{ query: "q", expected: { hindsight: ["h1"] } }], { HINDSIGHT_URL: "https://recall.example.com" });
		expect(code).toBe(2);
		expect(err).toContain("not a twin: hindsight");
	});

	test("refuses a fixture that expects nothing", async () => {
		const { code, err } = await run([{ query: "q", expected: {} }], {});
		expect(code).toBe(2);
		expect(err).toContain("fixtures must be");
	});
});
