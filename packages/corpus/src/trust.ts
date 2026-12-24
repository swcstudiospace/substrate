/**
 * Read checkouts another user owns, without handing their repository config the reader's account.
 *
 * Git refuses such a checkout ("dubious ownership"). These wrappers name it in `safe.directory` for one call at a time,
 * only when the call runs inside a registered root, and never as `*`. The repository config is written by its owner and
 * can change between any two reads, so nothing here depends on having read it:
 *
 * - commands that read the checkout's refs, remote URL or path list run in it, with the fsmonitor, hooks, signature
 *   display and built-in transports fixed off by `-c`, which beats the repository config;
 * - commands that read objects or file contents run on a throwaway git directory that borrows only the checkout's objects,
 *   index and HEAD, so no filter, diff driver or transport the checkout names exists for that call.
 *
 * Any other command, and any call outside the roots (a mirror), is passed through unchanged: git's own refusal stands.
 */
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { defaultGitRunner, type GitRunner } from "./discover.ts";
import { defaultGitBytesRunner, type GitBytesRunner, outputText } from "./gitio.ts";

// A `protocol.<name>.allow` in the repository config beats `protocol.allow`, so each built-in transport is named too.
const NO_EXEC = ["core.fsmonitor=false", "core.hooksPath=/dev/null", "log.showSignature=false", ...["", "ext.", "fd.", "file.", "git.", "http.", "https.", "ssh."].map((name) => `protocol.${name}allow=never`)].flatMap((setting) => ["-c", setting]);
/** The bytes runner can also set the environment, which beats every `protocol.*` key, a custom remote helper's included. */
const NO_TRANSPORT = { GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" };

const IN_PLACE = new Set(["rev-parse", "symbolic-ref", "show-ref", "remote", "ls-files"]);
const ISOLATED = new Set(["diff", "log", "cat-file", "merge-base", "ls-tree"]);

/** The resolved path, or null. Containment is judged on resolved paths only, so a link cannot lead a root elsewhere. */
function realDir(path: string): string | null {
	try {
		return realpathSync(path);
	} catch {
		// What does not resolve is not trusted; git reports the path itself.
		return null;
	}
}

/** `cwd` resolved, when it is a registered root or lies below one (whole path segments, never a name prefix). */
function insideRoot(cwd: string, roots: readonly string[]): string | null {
	const dir = realDir(cwd);
	if (dir === null) return null;
	const inside = roots.some((root) => {
		const real = realDir(root);
		return real !== null && (dir === real || dir.startsWith(real.endsWith(sep) ? real : `${real}${sep}`));
	});
	return inside ? dir : null;
}

/** The index keeps its mtime: git compares it with file mtimes to decide which entries to re-read. */
function copyIndex(from: string, to: string): void {
	const stat = lstatSync(from, { throwIfNoEntry: false });
	// Absent on an unborn branch; anything but a regular file is not read by the privileged account.
	if (stat?.isFile() !== true) return;
	copyFileSync(from, to);
	utimesSync(to, stat.atime, stat.mtime);
}

/** One call: `call` runs the arguments, `trusted` when they were hardened; `ask` reads where the checkout keeps things. */
function trustedCall<T>(cwd: string, args: string[], roots: readonly string[], ask: GitRunner, call: (args: string[], trusted: boolean) => T): T {
	let at = 0;
	while (args[at] === "-c") at += 2;
	const command = args[at] ?? "";
	const isolated = ISOLATED.has(command);
	const inPlace = IN_PLACE.has(command) && (command !== "remote" || args[at + 1] === "get-url");
	const dir = isolated || inPlace ? insideRoot(cwd, roots) : null;
	if (dir === null) return call(args, false);
	const trusted = ["-c", `safe.directory=${dir}`, ...NO_EXEC];
	if (inPlace) return call([...trusted, ...args], true);

	const found = ask([...trusted, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-path", "objects", "--git-path", "index", "--show-object-format"], cwd);
	const [top, objects, index, format] = found.stdout.split("\n");
	if (found.code !== 0 || !top || !objects || !index || !format) return call(args, false);
	const head = ask([...trusted, "rev-parse", "--verify", "-q", "HEAD"], cwd).stdout.trim();
	const shadow = mkdtempSync(join(tmpdir(), "corpus-git-"));
	try {
		writeFileSync(join(shadow, "HEAD"), `${head || "ref: refs/heads/unborn"}\n`);
		writeFileSync(join(shadow, "config"), format === "sha1" ? "[core]\n\trepositoryformatversion = 0\n" : `[core]\n\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = ${format}\n`);
		mkdirSync(join(shadow, "refs"));
		symlinkSync(objects, join(shadow, "objects"));
		copyIndex(index, join(shadow, "index"));
		// A diff that looks inside a submodule reads that submodule's own config.
		const guard = command === "diff" ? ["--ignore-submodules=all"] : [];
		return call([...trusted, `--git-dir=${shadow}`, `--work-tree=${top}`, ...args.slice(0, at + 1), ...guard, ...args.slice(at + 1)], true);
	} finally {
		rmSync(shadow, { recursive: true, force: true });
	}
}

export function trustedGitRunner(roots: readonly string[], base: GitRunner = defaultGitRunner): GitRunner {
	return (args, cwd) => trustedCall(cwd, args, roots, base, (hardened) => base(hardened, cwd));
}

export function trustedGitBytesRunner(roots: readonly string[], base: GitBytesRunner = defaultGitBytesRunner): GitBytesRunner {
	return (call) => {
		const ask: GitRunner = (args, cwd) => {
			const output = base({ args, cwd, env: NO_TRANSPORT, timeoutMs: call.timeoutMs });
			return { code: output.code, stdout: outputText(output) };
		};
		return trustedCall(call.cwd, call.args, roots, ask, (args, trusted) => base(trusted ? { ...call, args, env: { ...call.env, ...NO_TRANSPORT } } : call));
	};
}
