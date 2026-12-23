import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

// These tests run bash synchronously with spawnSync, so bun's 5 s default can fire on a loaded host with every assertion still true.
setDefaultTimeout(30_000);

const script = join(import.meta.dir, "enable-duet.sh");
// The script refuses root as the token owner, so a root test run has nobody to act as.
const me = userInfo().username;
const run = me === "root" ? describe.skip : describe;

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

function harness(options: { env?: string; releaseHasDuet?: boolean; healthy?: string } = {}): Harness {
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

	writeExec(join(bin, "getent"), `#!/bin/sh\nprintf '%s:x:1000:1000::%s:/bin/bash\\n' "$2" "${home}"\n`);
	writeExec(join(bin, "systemctl"), `#!/bin/sh\necho "systemctl $*" >>"${log}"\n`);
	// `healthy` is a shell test: the health endpoint answers only while it holds.
	writeExec(join(bin, "curl"), `#!/bin/sh\n${options.healthy ?? "true"}\n`);
	writeExec(join(bin, "git"), `#!/bin/sh\necho "git $*" >>"${log}"\ncase "$*" in *show*) echo '\t"zcode",' ;; *) echo 1111111111111111111111111111111111111111 ;; esac\n`);

	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		SUDO_USER: me,
		SUBSTRATE_ENV_FILE: envFile,
		SUBSTRATE_RELEASE_ROOT: join(dir, "opt"),
		SUBSTRATE_UNIT_FILE: join(dir, "missing.service"),
		SUBSTRATE_HEALTH_DEADLINE: "1",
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

run("enable-duet.sh", () => {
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
		expect(done.stderr).toContain("previous env file is restored");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(existsSync(h.tokenFile)).toBe(false);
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
