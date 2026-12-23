/** Every git call on an agent hook path is bounded: a hung git answers nothing instead of holding the agent. */
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bin = mkdtempSync(join(tmpdir(), "ut-slow-git-"));
// `exec` so the kill on timeout reaches the sleeper and closes its pipe.
writeFileSync(join(bin, "git"), "#!/bin/sh\nexec sleep 20\n");
chmodSync(join(bin, "git"), 0o755);
afterAll(() => rmSync(bin, { recursive: true, force: true }));

describe("git deadlines", () => {
	test("a hung git yields no slug within the deadline", () => {
		const module = join(import.meta.dir, "git-context.ts");
		const started = performance.now();
		// One lookup only: repoSlug and branchFor share gitStdout/boundedGit, and each lookup costs the full 2 s + 4 s of attempts against a hung git.
		const child = Bun.spawnSync([process.execPath, "-e", `import { repoSlug } from ${JSON.stringify(module)}; console.log(String(repoSlug(".")));`], {
			env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` },
		});
		expect(child.stdout.toString().trim()).toBe("undefined");
		// Two bounded attempts (2 s, then 4 s) still answer well inside this.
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

	test("boundedGit retries a slow first attempt and does not retry a real failure", () => {
		const slowBin = mkdtempSync(join(tmpdir(), "ut-bounded-git-"));
		try {
			writeFileSync(
				join(slowBin, "git"),
				`#!/bin/sh\nc="${slowBin}/count"\nn=$(cat "$c" 2>/dev/null || echo 0)\nn=$((n + 1))\necho "$n" > "$c"\nif [ "$n" -le 1 ]; then sleep 3; fi\necho "https://github.com/acme/widgets.git"\n`,
			);
			chmodSync(join(slowBin, "git"), 0o755);
			const module = join(import.meta.dir, "git-context.ts");
			const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["remote", "get-url", "origin"], { timeoutMs: 300 }); console.log(r.status, r.stdout?.trim(), r.timedOut);`], {
				env: { ...process.env, PATH: `${slowBin}:${process.env.PATH ?? ""}` },
			});
			expect(child.stdout.toString().trim()).toBe("0 https://github.com/acme/widgets.git false");
		} finally {
			rmSync(slowBin, { recursive: true, force: true });
		}
		const failBin = mkdtempSync(join(tmpdir(), "ut-bounded-git-fail-"));
		try {
			writeFileSync(join(failBin, "git"), `#!/bin/sh\necho x >> "${failBin}/count"\nexit 1\n`);
			chmodSync(join(failBin, "git"), 0o755);
			const module = join(import.meta.dir, "git-context.ts");
			const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["check-ignore", "-q", ".substrate"]); console.log(r.status, r.stdout, r.timedOut);`], {
				env: { ...process.env, PATH: `${failBin}:${process.env.PATH ?? ""}` },
			});
			expect(child.stdout.toString().trim()).toBe("1 undefined false");
			expect(readFileSync(join(failBin, "count"), "utf8")).toBe("x\n");
		} finally {
			rmSync(failBin, { recursive: true, force: true });
		}
	}, 30_000);

	test("boundedGit reports a missing git as a spawn error, not a completed exit", () => {
		const emptyBin = mkdtempSync(join(tmpdir(), "ut-no-git-"));
		try {
			const module = join(import.meta.dir, "git-context.ts");
			const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["remote", "get-url", "origin"]); console.log(r.status, r.stdout, r.timedOut, r.error !== undefined);`], {
				env: { ...process.env, PATH: emptyBin },
			});
			expect(child.stdout.toString().trim()).toBe("null undefined false true");
		} finally {
			rmSync(emptyBin, { recursive: true, force: true });
		}
	});

	test("a git killed early by SIGKILL is a distinct killed failure, not a timeout, and is not retried", () => {
		const killBin = mkdtempSync(join(tmpdir(), "ut-killed-git-"));
		try {
			writeFileSync(join(killBin, "git"), `#!/bin/sh\necho x >> "${killBin}/count"\nkill -9 $$\n`);
			chmodSync(join(killBin, "git"), 0o755);
			const module = join(import.meta.dir, "git-context.ts");
			const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["remote", "get-url", "origin"]); console.log(r.timedOut, r.status, r.error, r.signal);`], {
				env: { ...process.env, PATH: `${killBin}:${process.env.PATH ?? ""}` },
			});
			expect(child.stdout.toString().trim()).toBe("false null killed:SIGKILL SIGKILL");
			expect(readFileSync(join(killBin, "count"), "utf8")).toBe("x\n");
		} finally {
			rmSync(killBin, { recursive: true, force: true });
		}
	});

	test("a git killed by SIGKILL just before the deadline is a distinct killed failure, not a timeout, and is not retried", () => {
		const killBin = mkdtempSync(join(tmpdir(), "ut-killed-late-git-"));
		try {
			// Killed at 1.8 s of a 2 s attempt: near the deadline (inside the old elapsed-slack window that mislabelled this timedOut and retried it), so this pins that an external SIGKILL is told apart from our timeout by signal, not by elapsed time, however close to the deadline it lands. The 200 ms margin is only scheduling room for shell/sleep startup under CI load before our own timeout fires.
			writeFileSync(join(killBin, "git"), `#!/bin/sh\necho x >> "${killBin}/count"\nsleep 1.8\nkill -9 $$\n`);
			chmodSync(join(killBin, "git"), 0o755);
			const module = join(import.meta.dir, "git-context.ts");
			const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["remote", "get-url", "origin"], { timeoutMs: 2_000 }); console.log(r.timedOut, r.status, r.error, r.signal);`], {
				env: { ...process.env, PATH: `${killBin}:${process.env.PATH ?? ""}` },
			});
			expect(child.stdout.toString().trim()).toBe("false null killed:SIGKILL SIGKILL");
			expect(readFileSync(join(killBin, "count"), "utf8")).toBe("x\n");
		} finally {
			rmSync(killBin, { recursive: true, force: true });
		}
	}, 30_000);

	test("boundedGit attempts is typed 1|2 and out-of-contract runtime values clamp into that range", () => {
		for (const [attempts, expected] of [[0, "x\n"], [1, "x\n"], [3, "x\nx\n"]] as const) {
			const attemptBin = mkdtempSync(join(tmpdir(), "ut-attempts-git-"));
			try {
				writeFileSync(join(attemptBin, "git"), `#!/bin/sh\necho x >> "${attemptBin}/count"\nexec sleep 2\n`);
				chmodSync(join(attemptBin, "git"), 0o755);
				const module = join(import.meta.dir, "git-context.ts");
				const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["remote", "get-url", "origin"], { timeoutMs: 100, attempts: ${attempts} }); console.log(r.timedOut);`], {
					env: { ...process.env, PATH: `${attemptBin}:${process.env.PATH ?? ""}` },
				});
				expect(child.stdout.toString().trim()).toBe("true");
				expect(readFileSync(join(attemptBin, "count"), "utf8")).toBe(expected);
			} finally {
				rmSync(attemptBin, { recursive: true, force: true });
			}
		}
	}, 30_000);

	test("boundedGit kills a TERM-ignoring git instead of hanging on it", () => {
		const hangBin = mkdtempSync(join(tmpdir(), "ut-hang-git-"));
		try {
			// No `exec`: the trap must stay in the shell that spawnSync signals, or the test proves nothing about SIGTERM.
			writeFileSync(join(hangBin, "git"), "#!/bin/sh\ntrap '' TERM\nwhile :; do sleep 1; done\n");
			chmodSync(join(hangBin, "git"), 0o755);
			const module = join(import.meta.dir, "git-context.ts");
			const started = performance.now();
			const child = Bun.spawnSync([process.execPath, "-e", `import { boundedGit } from ${JSON.stringify(module)}; const r = boundedGit(["remote", "get-url", "origin"], { timeoutMs: 100 }); console.log(r.timedOut, r.status, r.stdout);`], {
				env: { ...process.env, PATH: `${hangBin}:${process.env.PATH ?? ""}` },
			});
			expect(child.stdout.toString().trim()).toBe("true null undefined");
			expect(performance.now() - started).toBeLessThan(20_000);
		} finally {
			rmSync(hangBin, { recursive: true, force: true });
		}
	}, 30_000);
});
