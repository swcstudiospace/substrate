import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const run = (script: string, args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, script), ...args], { stdout: "pipe", stderr: "pipe", timeout: 30_000 });

describe("space/drift CLIs: empty CSV values plan/report against empty instead of usage", () => {
	test("anda-space-plan accepts --existing= and --existing ''", () => {
		for (const args of [["--existing="], ["--existing", ""], ["--existing=sub-omp,"]]) {
			const result = run("anda-space-plan.ts", args);
			expect(result.exitCode).not.toBe(2);
			expect(result.stderr.toString()).not.toContain("usage:");
		}
	});

	test("memory-space-drift accepts --banks=, --banks '' and a trailing comma", () => {
		for (const args of [["--banks="], ["--banks", ""], ["--spaces="], ["--banks=sub-omp,"]]) {
			const result = run("memory-space-drift.ts", args);
			expect(result.exitCode).not.toBe(2);
			expect(result.stderr.toString()).not.toContain("usage:");
		}
	});
});
