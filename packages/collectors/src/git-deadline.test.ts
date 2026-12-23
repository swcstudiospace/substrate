/** Every git call on an agent hook path is bounded: a hung git answers nothing instead of holding the agent. */
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bin = mkdtempSync(join(tmpdir(), "ut-slow-git-"));
// `exec` so the kill on timeout reaches the sleeper and closes its pipe.
writeFileSync(join(bin, "git"), "#!/bin/sh\nexec sleep 20\n");
chmodSync(join(bin, "git"), 0o755);
afterAll(() => rmSync(bin, { recursive: true, force: true }));

describe("git deadlines", () => {
	test("a hung git yields no slug and no branch within the deadline", () => {
		const module = join(import.meta.dir, "git-context.ts");
		const started = performance.now();
		const child = Bun.spawnSync([process.execPath, "-e", `import { branchFor, repoSlug } from ${JSON.stringify(module)}; console.log(String(repoSlug(".")), String(branchFor(".")));`], {
			env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` },
		});
		expect(child.stdout.toString().trim()).toBe("undefined undefined");
		expect(performance.now() - started).toBeLessThan(15_000);
	}, 30_000);
});
