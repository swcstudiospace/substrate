import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GitRunner } from "./discover.ts";
import { trustedGitRunner } from "./trust.ts";

// Git's own test switch makes every checkout look owned by another user; the empty global config keeps the host's
// `safe.directory` entries out.
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" };

const foreign: GitRunner = (args, cwd) => {
	const result = spawnSync("git", args, { cwd, env: ENV, encoding: "utf8" });
	return { code: result.status ?? 1, stdout: result.stdout ?? "" };
};

let base: string;
let repo: string;
let marker: string;

function git(...args: string[]): void {
	const result = spawnSync("git", args, { cwd: repo, env: { ...ENV, GIT_TEST_ASSUME_DIFFERENT_OWNER: "0" } });
	expect(result.status).toBe(0);
}

beforeAll(() => {
	base = mkdtempSync(join(tmpdir(), "corpus-trust-"));
	repo = join(base, "root", "repo");
	marker = join(base, "executed");
	mkdirSync(repo, { recursive: true });
	mkdirSync(join(base, "other"));
	git("init", "-q");
	writeFileSync(join(repo, ".gitattributes"), "*.md filter=hostile diff=hostile\n");
	writeFileSync(join(repo, "a.md"), "one\n");
	git("add", ".");
	git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "seed");
	git("config", "filter.hostile.clean", `touch '${marker}'; cat`);
	git("config", "filter.hostile.required", "true");
	git("config", "core.fsmonitor", `touch '${marker}'`);
	writeFileSync(join(repo, "a.md"), "two two\n");
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("trusted git runner", () => {
	test("reads a foreign-owned checkout under a root without running its filter or fsmonitor", () => {
		expect(foreign(["ls-files", "-z"], repo).code).not.toBe(0);
		const run = trustedGitRunner([join(base, "root")], foreign);
		expect(run(["ls-files", "-z"], repo)).toEqual({ code: 0, stdout: ".gitattributes\0a.md\0" });
		expect(run(["diff", "--name-status", "HEAD", "--"], repo)).toEqual({ code: 0, stdout: "M\ta.md\n" });
		expect(existsSync(marker)).toBe(false);
	});

	test("runs neither the external diff nor a textconv driver the checkout names", () => {
		git("config", "diff.external", `touch '${marker}'; true`);
		git("config", "diff.hostile.textconv", `touch '${marker}'; cat`);
		const run = trustedGitRunner([join(base, "root")], foreign);
		run(["diff", "HEAD", "--"], repo);
		run(["log", "-1", "-p", "--textconv"], repo);
		expect(existsSync(marker)).toBe(false);
	});

	test("does not lazy-fetch a missing object through the checkout's transport command", () => {
		git("config", "remote.origin.url", join(base, "other"));
		git("config", "remote.origin.promisor", "true");
		git("config", "remote.origin.uploadpack", `touch '${marker}'; false`);
		git("config", "protocol.file.allow", "always");
		const run = trustedGitRunner([join(base, "root")], foreign);
		expect(run(["cat-file", "blob", "1".repeat(40)], repo).code).not.toBe(0);
		expect(existsSync(marker)).toBe(false);
	});

	test("runs no driver the checkout names only after the wrapper's own first reads", () => {
		let added = false;
		const racing: GitRunner = (args, cwd) => {
			// The owner rewrites the config right before the call that does the work.
			if (!added && args.includes("diff")) {
				added = true;
				writeFileSync(join(repo, ".git", "info", "attributes"), "*.md filter=late\n");
				git("config", "filter.late.clean", `touch '${marker}'; cat`);
			}
			return foreign(args, cwd);
		};
		const run = trustedGitRunner([join(base, "root")], racing);
		expect(run(["diff", "--name-status", "HEAD", "--"], repo)).toEqual({ code: 0, stdout: "M\ta.md\n" });
		expect(added).toBe(true);
		expect(existsSync(marker)).toBe(false);
	});

	test("leaves a command it does not know to git's own refusal", () => {
		const run = trustedGitRunner([join(base, "root")], foreign);
		expect(run(["status", "--porcelain"], repo).code).not.toBe(0);
		expect(run(["remote", "update"], repo).code).not.toBe(0);
		expect(existsSync(marker)).toBe(false);
	});

	test("leaves git's refusal in place outside the registered roots", () => {
		const run = trustedGitRunner([join(base, "other"), join(base, "roo")], foreign);
		expect(run(["ls-files", "-z"], repo).code).not.toBe(0);
	});
});
