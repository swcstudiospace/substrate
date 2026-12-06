import { afterAll, describe, expect, test } from "bun:test";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOT_CHECKED } from "./claims.ts";
import { classifyForPrune } from "./classify.ts";
import { type GitRunner, spawnGit } from "./git.ts";
import type { WorktreeInfo } from "./inventory.ts";
import { addWorktree, cleanupTemp, commit, git, makeRepo, tempDir } from "./testkit.ts";
import { LOOSE_REFUSAL, MAX_ROOT_LENGTH, validateWorkspaceRoot, workspaceGuard } from "./workspace-guard.ts";

afterAll(cleanupTemp);

/** A runner that records every call; used to prove invalid roots never reach git. */
function recordingRunner(): { runner: GitRunner; calls: string[][] } {
	const calls: string[][] = [];
	const runner: GitRunner = async (args, cwd) => {
		calls.push([...args, cwd]);
		return { code: 0, stdout: "", stderr: "" };
	};
	return { runner, calls };
}

describe("validateWorkspaceRoot", () => {
	test("null, undefined and non-strings are refused and never throw", () => {
		for (const root of [null, undefined, 42, {}, []] as unknown[]) {
			expect(validateWorkspaceRoot(root)).toEqual(["workspace root is not a string, so the workspace cannot be checked"]);
		}
	});

	test("empty and blank roots are refused", () => {
		expect(validateWorkspaceRoot("")).toHaveLength(1);
		expect(validateWorkspaceRoot("   ")).toHaveLength(1);
	});

	test("a NUL byte is refused", () => {
		expect(validateWorkspaceRoot(`a${String.fromCharCode(0)}b`)).toEqual([
			"workspace root contains a NUL byte, so the workspace cannot be checked",
		]);
	});

	test("an overlong root is refused by length, without echoing the input", () => {
		const root = "x".repeat(MAX_ROOT_LENGTH + 1);
		const reasons = validateWorkspaceRoot(root);
		expect(reasons).toHaveLength(1);
		expect(reasons[0]).toContain(`${MAX_ROOT_LENGTH + 1} characters`);
		expect(reasons.join("\n")).not.toContain("xxxx");
	});

	test("a root at the limit and a normal path pass", () => {
		expect(validateWorkspaceRoot("x".repeat(MAX_ROOT_LENGTH))).toEqual([]);
		expect(validateWorkspaceRoot(tempDir())).toEqual([]);
	});
});

describe("workspaceGuard validation", () => {
	test("a null root is refused before git runs", async () => {
		const { runner, calls } = recordingRunner();
		const result = await workspaceGuard(null as unknown as string, runner);
		expect(result.ok).toBe(false);
		expect(result.refusals).toHaveLength(1);
		expect(calls).toEqual([]);
	});

	test("an empty root is refused before git runs", async () => {
		const { runner, calls } = recordingRunner();
		const result = await workspaceGuard("", runner);
		expect(result.ok).toBe(false);
		expect(calls).toEqual([]);
	});

	test("an oversize root is refused before git runs", async () => {
		const { runner, calls } = recordingRunner();
		const result = await workspaceGuard("x".repeat(MAX_ROOT_LENGTH + 1), runner);
		expect(result.ok).toBe(false);
		expect(calls).toEqual([]);
	});
});

describe("workspaceGuard fail-closed probes", () => {
	test("a clean pushed worktree passes", async () => {
		const repo = makeRepo();
		const worktree = addWorktree(repo, tempDir(), "wt");
		git(worktree, ["push", "-q", "origin", "wt"]);
		const result = await workspaceGuard(worktree, spawnGit);
		expect(result).toEqual({ ok: true, refusals: [] });
	});

	test("a runner-reported timeout is a refusal, not a pass", async () => {
		const repo = makeRepo();
		const worktree = addWorktree(repo, tempDir(), "wt");
		const calls: string[][] = [];
		const runner: GitRunner = async (args, cwd) => {
			calls.push(args);
			if (args[0] === "status") return { code: 124, stdout: "", stderr: "timed out" };
			return spawnGit(args, cwd);
		};
		const result = await workspaceGuard(worktree, runner);
		expect(result.ok).toBe(false);
		expect(result.refusals.some((reason) => reason.includes("git status failed (exit 124)"))).toBe(true);
		expect(calls.length).toBeGreaterThan(0);
	});

	test("a checkout that vanishes mid-probe is refused on every failed fact", async () => {
		const root = tempDir();
		const repo = makeRepo();
		addWorktree(repo, root, "wt");
		const runner: GitRunner = async (args, cwd) => {
			if (args[0] === "worktree") return spawnGit(args, cwd);
			return { code: 128, stdout: "", stderr: "vanished" };
		};
		const result = await workspaceGuard(root, runner);
		expect(result.ok).toBe(false);
		expect(result.refusals.some((reason) => reason.includes("git status failed (exit 128)"))).toBe(true);
		expect(result.refusals.some((reason) => reason.includes("git rev-list failed (exit 128)"))).toBe(true);
	});

	test("an unreadable root is refused, never thrown", async () => {
		const absent = join(tempDir(), "absent");
		const file = join(tempDir(), "file");
		writeFileSync(file, "not a workspace\n");
		for (const root of [absent, file]) {
			const result = await workspaceGuard(root, spawnGit);
			expect(result.ok).toBe(false);
			expect(result.refusals.length).toBeGreaterThan(0);
		}
	});

	test("a symlinked root names each member once", async () => {
		const repo = makeRepo();
		const worktree = addWorktree(repo, tempDir(), "wt");
		git(worktree, ["push", "-q", "origin", "wt"]);
		const link = join(tempDir(), "link");
		symlinkSync(worktree, link);
		const direct = await workspaceGuard(worktree, spawnGit);
		const linked = await workspaceGuard(link, spawnGit);
		expect(linked).toEqual(direct);
	});
});

describe("workspaceGuard determinism", () => {
	test("loose refusals come out in name order on every run, including concurrent runs", async () => {
		const root = tempDir();
		const repo = makeRepo();
		addWorktree(repo, root, "wt");
		writeFileSync(join(root, "b.txt"), "b\n");
		writeFileSync(join(root, "a.txt"), "a\n");
		writeFileSync(join(root, "c.txt"), "c\n");
		const first = await workspaceGuard(root, spawnGit);
		expect(first.ok).toBe(false);
		expect(first.refusals).toEqual(
			["a.txt", "b.txt", "c.txt"].map((name) => `${join(root, name)}: ${LOOSE_REFUSAL}`),
		);
		const rest = await Promise.all(
			Array.from({ length: 8 }, () => workspaceGuard(root, spawnGit)),
		);
		for (const result of rest) expect(result).toEqual(first);
	});
});

describe("workspaceGuard squash-merge over-refusal", () => {
	test("a merged-PR head the classifier calls safe is still refused: unpushed until fetch proves otherwise", async () => {
		const repo = makeRepo();
		const worktree = addWorktree(repo, tempDir(), "feature", "feature");
		commit(worktree, "feat.txt", "x\n");
		git(worktree, ["push", "-q", "origin", "feature"]);
		git(repo.dir, ["merge", "-q", "--squash", "feature"]);
		commit(repo.dir, "feat.txt", "x\n", "squash merge feature");
		git(repo.dir, ["push", "-q", "origin", "main"]);
		git(repo.dir, ["push", "-q", "origin", "--delete", "feature"]);
		git(worktree, ["fetch", "-q", "--prune", "origin"]);
		const head = git(worktree, ["rev-parse", "HEAD"]);

		const guard = await workspaceGuard(worktree, spawnGit);
		expect(guard.ok).toBe(false);
		expect(guard.refusals.some((reason) => reason.includes("unpushed commit(s)"))).toBe(true);

		const ancient = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
		const info: WorktreeInfo = {
			path: worktree,
			repo: "acme/widgets",
			repo_dir: repo.dir,
			branch: "feature",
			head,
			base: null,
			dirty: false,
			ahead: null,
			behind: null,
			last_commit_at: ancient,
			last_activity_at: ancient,
			size_bytes: null,
			locked: false,
			primary: false,
			pr_state: "merged",
			detached: false,
			prunable: false,
			default_ref: "origin/main",
			pushed: false,
			merged: false,
			pr_number: 7,
			pr_head_sha: head,
			pr_merged_heads: [head],
			ignored_work: [],
			notes: [],
		};
		const pruned = classifyForPrune(info, { cwd: tempDir(), idleDays: 14, now: new Date() }, NOT_CHECKED);
		expect(pruned.class).toBe("safe");
		expect(pruned.reasons.join("; ")).toContain("merged pull request #7");
	});
});
