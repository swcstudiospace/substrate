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

/** What one bounded git call came back as: the exit status, its stdout on success, whether every attempt timed out, and the spawn error code when git could not start at all. */
export interface BoundedGitResult {
	status: number | null;
	stdout: string | undefined;
	timedOut: boolean;
	/** Spawn failure (e.g. `ENOENT` when git is missing) or `killed:<signal>` when git was killed externally; null status here is not a completed non-zero exit. Absent otherwise. */
	error?: string;
	/** Signal that ended git when it did not exit normally (our timeout `SIGKILL` or an external kill); absent otherwise. */
	signal?: string;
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
export function boundedGit(args: string[], options: { cwd?: string; timeoutMs?: number; attempts?: 1 | 2 } = {}): BoundedGitResult {
	const base = Number.isFinite(options.timeoutMs) && (options.timeoutMs as number) > 0 ? (options.timeoutMs as number) : GIT_DEADLINE_MS;
	// Only 1 or 2 are meaningful (typed above); clamp any out-of-contract runtime value into that range explicitly instead of silently remapping it.
	const requested = options.attempts === undefined ? 2 : Math.trunc(options.attempts);
	const attempts = Number.isFinite(requested) ? Math.min(2, Math.max(1, requested)) : 2;
	for (let attempt = 0; attempt < attempts; attempt++) {
		const timeout = base * 2 ** attempt;
		const started = performance.now();
		const result = spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout, killSignal: "SIGKILL" });
		const elapsed = performance.now() - started;
		const code = (result.error as { code?: string } | undefined)?.code;
		// ETIMEDOUT is spawnSync's own timeout report, so it needs no elapsed gate (a timer firing slightly early on a loaded host must still count as a timeout); but it only counts when git produced no exit status, so a success that finished just before the deadline and is reported with ETIMEDOUT keeps its output. Bun can instead surface only a bare SIGKILL, or status/signal both null with no error; those ambiguous shapes count as ours only within timer/clock granularity of the deadline (1% of the window, capped), so an external/OOM SIGKILL materially before it stays the distinct killed failure below. A null/null result well before the deadline stays a spawn failure.
		const slackMs = Math.min(25, Math.max(5, timeout * 0.01));
		const atDeadline = elapsed >= timeout - slackMs;
		const timedOut =
			result.status === null &&
			(code === "ETIMEDOUT" || (atDeadline && (result.signal === "SIGKILL" || (result.signal === null && code === undefined))));
		if (timedOut) continue;
		if (result.signal !== null) {
			return { status: null, stdout: undefined, timedOut: false, error: `killed:${result.signal}`, signal: result.signal };
		}
		// A spawn failure is not a completed non-zero exit: surface it distinctly instead of masking e.g. a missing git as no-repo. A non-null status is a completed exit even if an ETIMEDOUT code rode along (see above).
		if (result.status === null) {
			return { status: null, stdout: undefined, timedOut: false, error: code ?? "spawn-failed" };
		}
		return { status: result.status, stdout: result.status === 0 ? result.stdout : undefined, timedOut: false };
	}
	return { status: null, stdout: undefined, timedOut: true, signal: "SIGKILL" };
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
