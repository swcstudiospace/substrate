/**
 * Repo and branch attribution shared by every collector (D19-04).
 *
 * The same origin regex the CLI's `repoSlug` and grok's `repoFor` use:
 * `owner/name` from the origin remote, whatever the URL shape. The slug is
 * cached per directory; the branch is never cached, because a collector that
 * holds a stale branch attributes every later event to the wrong one.
 */
import { spawnSync } from "node:child_process";

/** The longest a git call on an agent hook path may run on its first attempt. */
export const GIT_DEADLINE_MS = 2_000;

/** What one bounded git call came back as: the exit status, its stdout on success, and whether both attempts timed out. */
export interface BoundedGitResult {
	status: number | null;
	stdout: string | undefined;
	timedOut: boolean;
}

/**
 * Run git bounded: `SIGKILL` on timeout (a TERM-ignoring child cannot hang
 * the caller), and a timed-out attempt is retried once at twice the
 * deadline before giving up.
 *
 * A timeout is not the same answer as a missing origin or branch: on a
 * loaded system a working git can miss the first deadline, and treating
 * that as no-repo/no-branch silently misattributes the event. The retry
 * is still bounded, and a timeout after it is not cached by `repoSlug`,
 * so the next caller tries again. Every git call on an agent hook path
 * goes through here so no call site reads a slow git as no answer.
 */
export function boundedGit(args: string[], options: { cwd?: string } = {}): BoundedGitResult {
	for (const timeout of [GIT_DEADLINE_MS, GIT_DEADLINE_MS * 2]) {
		const result = spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout, killSignal: "SIGKILL" });
		const timedOut = (result.error as { code?: string } | undefined)?.code === "ETIMEDOUT";
		if (!timedOut) return { status: result.status, stdout: result.status === 0 ? result.stdout : undefined, timedOut: false };
	}
	return { status: null, stdout: undefined, timedOut: true };
}

/** Run git and return its stdout, or undefined when it answers nothing. */
function gitStdout(args: string[]): string | undefined {
	return boundedGit(args).stdout;
}

const slugCache = new Map<string, string | undefined>();

/** `owner/name` for a working directory, or undefined when it has no origin. */
export function repoSlug(cwd: string): string | undefined {
	if (slugCache.has(cwd)) return slugCache.get(cwd);
	const stdout = gitStdout(["-C", cwd, "remote", "get-url", "origin"]);
	const slug = stdout?.trim().match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/)?.[1];
	// A missing origin is never cached: adding one later must recover delivery.
	if (slug !== undefined) slugCache.set(cwd, slug);
	return slug;
}

/** Current branch for a working directory, or undefined on an unborn HEAD. */
export function branchFor(cwd: string): string | undefined {
	const stdout = gitStdout(["-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"]);
	if (stdout === undefined) return undefined;
	const branch = stdout.trim();
	// An unborn branch answers either with a non-zero exit or with HEAD itself.
	return branch && branch !== "HEAD" ? branch : undefined;
}
