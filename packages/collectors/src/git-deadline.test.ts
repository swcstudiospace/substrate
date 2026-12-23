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
		// Two bounded attempts per lookup (2 s, then 4 s) still answer well inside this.
		expect(performance.now() - started).toBeLessThan(20_000);
	}, 30_000);

	test("a git that only misses the first deadline is retried, not read as no-repo/no-branch", () => {
		const slowBin = mkdtempSync(join(tmpdir(), "ut-slow-first-git-"));
		try {
			writeFileSync(
				join(slowBin, "git"),
				`#!/bin/sh\nc="${slowBin}/count"\nn=$(cat "$c" 2>/dev/null || echo 0)\nn=$((n + 1))\necho "$n" > "$c"\nif [ "$n" -le 2 ]; then sleep 3; fi\ncase "$*" in\n*remote*) echo "https://github.com/acme/widgets.git" ;;\n*rev-parse*) echo "feature/x" ;;\nesac\n`,
			);
			chmodSync(join(slowBin, "git"), 0o755);
			const module = join(import.meta.dir, "git-context.ts");
			const child = Bun.spawnSync([process.execPath, "-e", `import { branchFor, repoSlug } from ${JSON.stringify(module)}; console.log(String(repoSlug(".")), String(branchFor(".")));`], {
				env: { ...process.env, PATH: `${slowBin}:${process.env.PATH ?? ""}` },
			});
			expect(child.stdout.toString().trim()).toBe("acme/widgets feature/x");
		} finally {
			rmSync(slowBin, { recursive: true, force: true });
		}
	}, 30_000);
});
