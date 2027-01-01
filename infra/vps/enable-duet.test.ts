import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These tests run bash synchronously with spawnSync, so bun's 5 s default can fire on a loaded host with every assertion still true.
setDefaultTimeout(30_000);

const script = join(import.meta.dir, "enable-duet.sh");

const BASE_ENV = [
	"SUBSTRATE_PLANNING_STEERING=on",
	"SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE=on",
	"SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS=muse",
	"SUBSTRATE_OPERATOR_TOKENS=operator-token-0000000000",
	"",
].join("\n");

interface Options {
	env?: string;
	releaseHasDuet?: boolean;
	/** A shell test the health endpoint answers under. */
	healthy?: string;
	healthDeadline?: string;
}

interface Harness {
	dir: string;
	clone: string;
	envFile: string;
	tokenFile: string;
	log: string;
	git: (...args: string[]) => string;
	run: (...args: string[]) => { status: number | null; stdout: string; stderr: string };
}

function writeExec(path: string, body: string): void {
	writeFileSync(path, body);
	chmodSync(path, 0o755);
}

/**
 * A real clone holding the script, a recording deploy-release.sh and a types
 * file with `duet`; `id`, `getent`, `systemctl` and `curl` are stubbed, and
 * `id` reports the script and the connector as one account.
 */
function harness(options: Options = {}): Harness {
	const dir = mkdtempSync(join(tmpdir(), "enable-duet-"));
	const bin = join(dir, "bin");
	const home = join(dir, "home");
	const clone = join(dir, "clone");
	const log = join(dir, "log");
	const release = join(dir, "opt", "current", "packages", "mcp-server", "src");
	for (const path of [bin, home, release, join(clone, "infra", "vps"), join(clone, "packages", "mcp-server", "src")]) mkdirSync(path, { recursive: true });
	writeFileSync(join(release, "types.ts"), options.releaseHasDuet === false ? '\t"zcode",\n' : '\t"duet",\n');
	writeFileSync(join(clone, "packages", "mcp-server", "src", "types.ts"), '\t"duet",\n');
	copyFileSync(script, join(clone, "infra", "vps", "enable-duet.sh"));
	// The deploy publishes a release that knows `duet`, as the real one would.
	writeExec(join(clone, "infra", "vps", "deploy-release.sh"), `#!/bin/sh\necho "deploy $*" >>'${log}'\necho '\t"duet",' >'${join(release, "types.ts")}'\n`);
	const git = (...args: string[]): string => {
		const done = spawnSync("git", ["-C", clone, "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args], { encoding: "utf8" });
		if (done.status !== 0) throw new Error(done.stderr);
		return done.stdout.trim();
	};
	git("init", "-q", "-b", "main");
	git("add", ".");
	git("commit", "-q", "-m", "duet");

	const envFile = join(dir, "substrate.env");
	writeFileSync(envFile, options.env ?? BASE_ENV, { mode: 0o600 });
	writeExec(join(bin, "id"), "#!/bin/sh\necho 1000\n");
	writeExec(join(bin, "getent"), `#!/bin/sh\nprintf '%s:x:1000:1000::%s:/bin/bash\\n' "$2" '${home}'\n`);
	writeExec(join(bin, "systemctl"), "#!/bin/sh\nexit 0\n");
	writeExec(join(bin, "curl"), `#!/bin/sh\n${options.healthy ?? "true"}\n`);

	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		SUDO_USER: "connector",
		SUBSTRATE_ENV_FILE: envFile,
		SUBSTRATE_RELEASE_ROOT: join(dir, "opt"),
		SUBSTRATE_UNIT_FILE: join(dir, "missing.service"),
		SUBSTRATE_HEALTH_DEADLINE: options.healthDeadline ?? "1",
	};
	return {
		dir,
		clone,
		envFile,
		log,
		git,
		tokenFile: join(home, ".config", "substrate", "duet.token"),
		run: (...args) => {
			const done = spawnSync("bash", [join(clone, "infra", "vps", "enable-duet.sh"), ...args], { env, encoding: "utf8" });
			return { status: done.status, stdout: done.stdout, stderr: done.stderr };
		},
	};
}

function value(h: Harness, name: string): string | undefined {
	const line = readFileSync(h.envFile, "utf8")
		.split("\n")
		.findLast((entry) => entry.startsWith(`${name}=`));
	return line?.slice(name.length + 1);
}

describe("enable-duet.sh", () => {
	test("gives Duet its own token and an agent grant, without printing the token", () => {
		const h = harness();
		const done = h.run();
		expect(done.stderr).toBe("");
		expect(done.status).toBe(0);
		const token = value(h, "SUBSTRATE_TOKEN_DUET") ?? "";
		expect(token).toMatch(/^[0-9a-f]{64}$/);
		expect(readFileSync(h.tokenFile, "utf8")).toBe(`${token}\n`);
		expect(statSync(h.tokenFile).mode & 0o777).toBe(0o600);
		expect(statSync(h.envFile).mode & 0o777).toBe(0o600);
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS")).toBe("muse,duet");
		expect(value(h, "SUBSTRATE_STEERING_MESSAGING")).toBe("on");
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_PRINCIPALS")).toBeUndefined();
		expect(done.stdout + done.stderr).not.toContain(token);
	});

	test("each run mints a new token and sets exactly the grant asked for", () => {
		const h = harness();
		expect(h.run().status).toBe(0);
		const first = value(h, "SUBSTRATE_TOKEN_DUET") ?? "";
		expect(h.run("--operator").status).toBe(0);
		const second = value(h, "SUBSTRATE_TOKEN_DUET") ?? "";
		expect(second).not.toBe(first);
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe(`operator-token-0000000000,${second}`);
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_PRINCIPALS")).toBe("duet");
		expect(h.run().status).toBe(0);
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_PRINCIPALS")).toBeUndefined();
	});

	test("--remove revokes the token, the grants and the token file", () => {
		const h = harness();
		expect(h.run("--operator").status).toBe(0);
		expect(h.run("--remove").status).toBe(0);
		expect(value(h, "SUBSTRATE_TOKEN_DUET")).toBeUndefined();
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS")).toBe("muse");
		expect(existsSync(h.tokenFile)).toBe(false);
	});

	test("--remove revokes an operator entry even after the server token line was deleted by hand", () => {
		const h = harness();
		expect(h.run("--operator").status).toBe(0);
		writeFileSync(h.envFile, readFileSync(h.envFile, "utf8").replace(/^SUBSTRATE_TOKEN_DUET=.*\n/m, ""));
		expect(h.run("--remove").status).toBe(0);
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
	});

	test("a revocation the server accepted stands even if the client file cannot be deleted", () => {
		const h = harness();
		expect(h.run("--operator").status).toBe(0);
		writeExec(join(h.dir, "bin", "id"), `#!/bin/sh\ncase "$*" in "-u connector") echo 1000 ;; *) echo 0 ;; esac\n`);
		writeExec(join(h.dir, "bin", "runuser"), '#!/bin/sh\nshift 3\ncase "$*" in *" rm -f"*) exit 1 ;; esac\nexec "$@"\n');
		const done = h.run("--remove");
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("delete it by hand");
		expect(value(h, "SUBSTRATE_TOKEN_DUET")).toBeUndefined();
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
	});

	test("invalid repository scopes stop the run before a deploy", () => {
		const h = harness({ releaseHasDuet: false, env: `${BASE_ENV}SUBSTRATE_REPO_SCOPES=not-json\n` });
		expect(h.run().status).toBe(1);
		expect(existsSync(h.log)).toBe(false);
	});

	test("a configured repository scope gives Duet what claude-code has", () => {
		const h = harness({ env: `${BASE_ENV}SUBSTRATE_REPO_SCOPES='{"claude-code":["o/r"]}'\n` });
		expect(h.run().status).toBe(0);
		expect(value(h, "SUBSTRATE_REPO_SCOPES")).toBe(`'{"claude-code":["o/r"],"duet":["o/r"]}'`);
	});

	test("an unhealthy restart puts the previous env file back and leaves no token file", () => {
		const h = harness({ healthy: `! grep -q '^SUBSTRATE_TOKEN_DUET=' "$SUBSTRATE_ENV_FILE"` });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("previous env file is restored");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(existsSync(h.tokenFile)).toBe(false);
	});

	test("an unhealthy --remove keeps the grant and the token file", () => {
		const h = harness({ healthy: `grep -q '^SUBSTRATE_TOKEN_DUET=' "$SUBSTRATE_ENV_FILE"` });
		expect(h.run().status).toBe(0);
		const env = readFileSync(h.envFile, "utf8");
		const token = readFileSync(h.tokenFile, "utf8");
		expect(h.run("--remove").status).toBe(1);
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
		expect(readFileSync(h.tokenFile, "utf8")).toBe(token);
	});

	test("a token file that cannot be written rolls the server back", () => {
		const h = harness();
		mkdirSync(join(h.dir, "home", ".config"), { recursive: true });
		writeFileSync(join(h.dir, "home", ".config", "substrate"), "a file where the directory should be");
		const done = h.run();
		expect(done.status).toBe(1);
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
	});

	test("a symlinked token file is replaced, never read into or written through", () => {
		const h = harness();
		const target = join(h.dir, "secret");
		writeFileSync(target, "not-a-token\n");
		mkdirSync(join(h.dir, "home", ".config", "substrate"), { recursive: true });
		symlinkSync(target, h.tokenFile);
		expect(h.run().status).toBe(0);
		expect(lstatSync(h.tokenFile).isSymbolicLink()).toBe(false);
		expect(readFileSync(target, "utf8")).toBe("not-a-token\n");
	});

	test("an old release is deployed from the clone's own commit", () => {
		const h = harness({ releaseHasDuet: false });
		const done = h.run();
		expect(done.stderr).toBe("");
		expect(done.status).toBe(0);
		const tag = /deploy (release-\d{8}-[0-9a-f]{8})/.exec(readFileSync(h.log, "utf8"))?.[1] ?? "";
		expect(h.git("rev-parse", `${tag}^{commit}`)).toBe(h.git("rev-parse", "HEAD"));
	});

	test("a release tag already naming another commit stops before the deploy", () => {
		const h = harness({ releaseHasDuet: false });
		const sha = h.git("rev-parse", "HEAD");
		h.git("commit", "-q", "--allow-empty", "-m", "other");
		const other = h.git("rev-parse", "HEAD");
		h.git("reset", "-q", "--hard", sha);
		const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
		h.git("tag", `release-${day}-${sha.slice(0, 8)}`, other);
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("already names");
		expect(existsSync(h.log)).toBe(false);
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
	});

	test("refuses before any change what it could not finish safely", () => {
		for (const [options, args, message] of [
			[{ env: BASE_ENV.replace("AUDIT_TABLE=on", "AUDIT_TABLE=off") }, [], "AUDIT_TABLE"],
			[{ healthDeadline: "soon" }, [], "positive integer"],
			[{}, ["--user", "root"], "--user"],
		] as const) {
			const h = harness(options);
			const before = readFileSync(h.envFile, "utf8");
			const done = h.run(...args);
			expect(done.status).toBe(1);
			expect(done.stderr).toContain(message);
			expect(readFileSync(h.envFile, "utf8")).toBe(before);
		}
	});

	test("refuses an operator entry with whitespace instead of splitting it", () => {
		const env = BASE_ENV.replace("SUBSTRATE_OPERATOR_TOKENS=operator-token-0000000000", "SUBSTRATE_OPERATOR_TOKENS='op token'");
		const h = harness({ env });
		const done = h.run("--operator");
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("spaced entry");
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
	});
});
