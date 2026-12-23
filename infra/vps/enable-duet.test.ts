import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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

interface Harness {
	dir: string;
	envFile: string;
	tokenFile: string;
	log: string;
	run: (...args: string[]) => { status: number | null; stdout: string; stderr: string };
}

function writeExec(path: string, body: string): void {
	writeFileSync(path, body);
	chmodSync(path, 0o755);
}

function harness(options: { env?: string; releaseHasDuet?: boolean; healthy?: string; tagSha?: string; originHasDuet?: boolean; healthDeadline?: string; tagFails?: boolean } = {}): Harness {
	const dir = mkdtempSync(join(tmpdir(), "enable-duet-"));
	const bin = join(dir, "bin");
	const home = join(dir, "home");
	const types = join(dir, "opt", "current", "packages", "mcp-server", "src");
	const log = join(dir, "log");
	mkdirSync(bin);
	mkdirSync(home);
	mkdirSync(types, { recursive: true });
	writeFileSync(join(types, "types.ts"), options.releaseHasDuet === false ? '\t"zcode",\n' : '\t"duet",\n');
	const envFile = join(dir, "substrate.env");
	writeFileSync(envFile, options.env ?? BASE_ENV, { mode: 0o600 });

	// The connector's account. `id` is stubbed so the script acts as it directly, also when the test runs as root.
	writeExec(join(bin, "id"), "#!/bin/sh\necho 1000\n");
	writeExec(join(bin, "getent"), `#!/bin/sh\nprintf '%s:x:1000:1000::%s:/bin/bash\\n' "$2" "${home}"\n`);
	writeExec(join(bin, "systemctl"), `#!/bin/sh\necho "systemctl $*" >>"${log}"\n`);
	// `healthy` is a shell test: the health endpoint answers only while it holds.
	writeExec(join(bin, "curl"), `#!/bin/sh\n${options.healthy ?? "true"}\n`);
	// Order matters: refs/tags before tag. Absent tagSha means the tag does not
	// exist (rev-parse refs/tags exits 1); matching the fallback sha 111...
	// exercises the existing-tag paths.
	const refsTags = options.tagSha === undefined ? "exit 1" : `echo '${options.tagSha}'`;
	const tagExit = options.tagFails ? "exit 1" : "exit 0";
	writeExec(join(bin, "git"), `#!/bin/sh\necho "git $*" >>"${log}"\ncase "$*" in "clone "*) exit 0 ;; *refs/tags*) ${refsTags} ;; *" tag "*) ${tagExit} ;; *show*) echo '${options.originHasDuet ? '\\t"duet",' : '\\t"zcode",'}' ;; *) echo 1111111111111111111111111111111111111111 ;; esac\n`);
	writeExec(join(bin, "deploy-stub"), `#!/bin/sh\necho "deploy $*" >>"${log}"\n`);

	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		SUDO_USER: "connector",
		SUBSTRATE_ENV_FILE: envFile,
		SUBSTRATE_RELEASE_ROOT: join(dir, "opt"),
		SUBSTRATE_UNIT_FILE: join(dir, "missing.service"),
		SUBSTRATE_HEALTH_DEADLINE: options.healthDeadline ?? "1",
		// Never the real deploy script: a test must not build or swap releases.
		SUBSTRATE_DEPLOY_SCRIPT: join(bin, "deploy-stub"),
	};
	return {
		dir,
		envFile,
		log,
		tokenFile: join(home, ".config", "substrate", "duet.token"),
		run: (...args) => {
			const done = spawnSync("bash", [script, ...args], { env, encoding: "utf8" });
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
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS")).toBe("muse,duet");
		expect(value(h, "SUBSTRATE_STEERING_MESSAGING")).toBe("on");
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_PRINCIPALS")).toBeUndefined();
		expect(done.stdout + done.stderr).not.toContain(token);
	});

	test("--operator adds the operator grant, keeps the token on a rerun, and the default takes it back", () => {
		const h = harness();
		expect(h.run().status).toBe(0);
		const token = value(h, "SUBSTRATE_TOKEN_DUET") ?? "";
		expect(h.run("--operator").status).toBe(0);
		expect(value(h, "SUBSTRATE_TOKEN_DUET")).toBe(token);
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe(`operator-token-0000000000,${token}`);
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

	test("a configured repository scope gives Duet what claude-code has", () => {
		const h = harness({ env: `${BASE_ENV}SUBSTRATE_REPO_SCOPES='{"claude-code":["o/r"]}'\n` });
		expect(h.run().status).toBe(0);
		expect(value(h, "SUBSTRATE_REPO_SCOPES")).toBe(`'{"claude-code":["o/r"],"duet":["o/r"]}'`);
	});

	test("an unhealthy restart puts the previous env file back and writes no token file", () => {
		const h = harness({ healthy: `! grep -q '^SUBSTRATE_TOKEN_DUET=' "$SUBSTRATE_ENV_FILE"` });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("previous env file and token file are restored");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(existsSync(h.tokenFile)).toBe(false);
	});

	test("an unhealthy --remove restores the token file it already removed", () => {
		const env = `${BASE_ENV}SUBSTRATE_TOKEN_DUET=existing-token\n`;
		const h = harness({ env, healthy: "false" });
		mkdirSync(join(h.dir, "home", ".config", "substrate"), { recursive: true });
		writeFileSync(h.tokenFile, "existing-token\n", { mode: 0o600 });
		expect(h.run("--remove").status).toBe(1);
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
		expect(readFileSync(h.tokenFile, "utf8")).toBe("existing-token\n");
	});

	test("refuses a token systemd would expand, leaving the env file unchanged", () => {
		const env = `${BASE_ENV}SUBSTRATE_TOKEN_DUET='bad$token'\n`;
		const h = harness({ env });
		const done = h.run("--operator");
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("expand or misparse");
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
	});

	test("refuses an operator entry with whitespace instead of splitting it", () => {
		const env = BASE_ENV.replace("SUBSTRATE_OPERATOR_TOKENS=operator-token-0000000000", "SUBSTRATE_OPERATOR_TOKENS='op token'");
		const h = harness({ env });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("entry with whitespace");
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
	});

	test("--remove refuses a symlinked token dir before any change", () => {
		const env = `${BASE_ENV}SUBSTRATE_TOKEN_DUET=existing-token\n`;
		const h = harness({ env });
		const target = join(h.dir, "elsewhere");
		mkdirSync(join(h.dir, "home", ".config"), { recursive: true });
		mkdirSync(target);
		writeFileSync(join(target, "duet.token"), "existing-token\n");
		symlinkSync(target, join(h.dir, "home", ".config", "substrate"));
		const done = h.run("--remove");
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("is a symlink");
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
		expect(existsSync(join(target, "duet.token"))).toBe(true);
	});

	test("refuses a non-positive-integer health deadline before any change", () => {
		for (const healthDeadline of ["soon", "0"]) {
			const h = harness({ healthDeadline });
			const done = h.run();
			expect(done.status).toBe(1);
			expect(done.stderr).toContain("SUBSTRATE_HEALTH_DEADLINE must be a positive integer");
			expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
			expect(existsSync(h.log)).toBe(false);
		}
	});

	test("refuses to deploy when the release tag already exists at another commit", () => {
		const h = harness({ releaseHasDuet: false, originHasDuet: true, tagSha: "2222222222222222222222222222222222222222" });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("already exists at 2222222222222222222222222222222222222222");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(existsSync(h.log) && readFileSync(h.log, "utf8")).not.toContain("deploy ");
	});

	test("deploys when the release tag already exists at origin/main", () => {
		const h = harness({ releaseHasDuet: false, originHasDuet: true, tagSha: "1111111111111111111111111111111111111111" });
		const done = h.run();
		// The deploy stub does not refresh the release, so the recheck refuses after deploying.
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("still lacks the duet surface");
		expect(readFileSync(h.log, "utf8")).toContain("deploy ");
		expect(readFileSync(h.log, "utf8")).not.toContain(" tag release-");
	});

	test("acts as the connector's account through runuser when run as another user", () => {
		const h = harness();
		writeExec(join(h.dir, "bin", "id"), `#!/bin/sh\ncase "$*" in "-u connector") echo 1000 ;; *) echo 0 ;; esac\n`);
		// util-linux runuser refuses --user together with a login shell.
		writeExec(
			join(h.dir, "bin", "runuser"),
			`#!/bin/sh\n[ "$1" = -u ] && [ "$3" = -- ] || { echo "runuser: options --login and --user are mutually exclusive" >&2; exit 1; }\necho "runuser $2" >>"${h.log}"\nshift 3\nexec "$@"\n`,
		);
		const done = h.run();
		expect(done.stderr).toBe("");
		expect(done.status).toBe(0);
		expect(readFileSync(h.log, "utf8")).toContain("runuser connector");
		expect(statSync(h.tokenFile).mode & 0o777).toBe(0o600);
	});

	test("refuses a symlinked token file, so no root-readable file is copied out", () => {
		const h = harness();
		mkdirSync(join(h.dir, "home", ".config", "substrate"), { recursive: true });
		symlinkSync(h.envFile, h.tokenFile);
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("is a symlink");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
	});

	test("deploys from a fresh clone of main, never from a checkout", () => {
		const h = harness({ releaseHasDuet: false, originHasDuet: true });
		h.run();
		const log = readFileSync(h.log, "utf8");
		expect(log).toContain("git clone -q https://github.com/swcstudiospace/substrate.git");
		expect(log).toContain("deploy release-");
	});

	test("a tag that cannot be created stops before the deploy", () => {
		const h = harness({ releaseHasDuet: false, originHasDuet: true, tagFails: true });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("could not tag");
		expect(readFileSync(h.log, "utf8")).not.toContain("deploy release-");
	});

	test("refuses before any change when the steering audit table is off", () => {
		const env = BASE_ENV.replace("AUDIT_TABLE=on", "AUDIT_TABLE=off");
		const h = harness({ env });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(readFileSync(h.envFile, "utf8")).toBe(env);
		expect(existsSync(h.log)).toBe(false);
	});

	test("an old release is not given a token it would refuse to boot with", () => {
		const h = harness({ releaseHasDuet: false });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("merge it first");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
	});

	test("refuses root as the token owner", () => {
		const done = harness().run("--user", "root");
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("--user");
	});
});
