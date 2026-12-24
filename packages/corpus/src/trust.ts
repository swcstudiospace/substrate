/**
 * Read checkouts another user owns, without handing their repository config the reader's account.
 *
 * Git refuses such a checkout ("dubious ownership"). These wrappers name it in `safe.directory` for one call at a time,
 * only when the call runs inside a registered root, and never as `*`. The repository config is written by its owner, so the
 * same call also switches off what it could make git execute: the fsmonitor, hooks, content filters and signature display.
 * A call outside the roots (a mirror) is passed through unchanged, and git's own refusal stands.
 */
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import { defaultGitRunner, type GitRunner } from "./discover.ts";
import { defaultGitBytesRunner, type GitBytesRunner, outputText } from "./gitio.ts";

const NO_EXEC = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "log.showSignature=false"];

function realDir(path: string): string | null {
	try {
		return realpathSync(path);
	} catch {
		// A root or checkout that does not resolve is not trusted; git reports the path itself.
		return null;
	}
}

/** The `-c` arguments of one call in `cwd`; none when `cwd` is outside every root. `run` reads the filter names. */
function trustArgs(cwd: string, roots: readonly string[], run: GitRunner): string[] {
	const dir = realDir(cwd);
	if (dir === null) return [];
	const inside = roots.some((root) => {
		const real = realDir(root);
		return real !== null && (dir === real || dir.startsWith(real.endsWith(sep) ? real : `${real}${sep}`));
	});
	if (!inside) return [];
	const args = ["-c", `safe.directory=${dir}`, ...NO_EXEC];
	const listed = run([...args, "config", "--name-only", "-z", "--get-regexp", "^filter\\."], cwd);
	// 1 is "no such key". Anything else leaves the filters unknown, so the checkout is not trusted.
	if (listed.code === 1) return args;
	if (listed.code !== 0) return [];
	const drivers = new Set<string>();
	for (const key of listed.stdout.split("\0")) {
		if (key === "") continue;
		const driver = key.slice(0, key.lastIndexOf("."));
		// `-c` splits at the first `=`, so such a driver cannot be switched off: fail closed.
		if (driver.includes("=")) return [];
		drivers.add(driver);
	}
	for (const driver of drivers) args.push("-c", `${driver}.clean=`, "-c", `${driver}.smudge=`, "-c", `${driver}.process=`, "-c", `${driver}.required=false`);
	return args;
}

export function trustedGitRunner(roots: readonly string[], base: GitRunner = defaultGitRunner): GitRunner {
	return (args, cwd) => base([...trustArgs(cwd, roots, base), ...args], cwd);
}

export function trustedGitBytesRunner(roots: readonly string[], base: GitBytesRunner = defaultGitBytesRunner): GitBytesRunner {
	return (call) => {
		const text: GitRunner = (args, cwd) => {
			const output = base({ args, cwd, timeoutMs: call.timeoutMs });
			return { code: output.code, stdout: outputText(output) };
		};
		return base({ ...call, args: [...trustArgs(call.cwd, roots, text), ...call.args] });
	};
}
