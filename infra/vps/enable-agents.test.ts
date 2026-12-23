import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These tests run bash synchronously with spawnSync, so bun's 5 s default can fire on a loaded host with every assertion still true.
setDefaultTimeout(60_000);

const script = join(import.meta.dir, "enable-agents.sh");

const BASE_ENV = ["SUBSTRATE_PLANNING_STEERING=on", "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE=on", "SUBSTRATE_BRIEF_SESSIONS=on", "SUBSTRATE_TOKEN_CLAUDE_CODE=existing-claude-token", ""].join("\n");

interface Options {
	env?: string;
	/** A second EnvironmentFile the unit lists. */
	extraEnv?: string;
	/** A shell test the health endpoint answers under. */
	healthy?: string;
}

function writeExec(path: string, body: string): void {
	writeFileSync(path, body);
	chmodSync(path, 0o755);
}

/** `id`, `getent`, `systemctl` and `curl` are stubbed; `id` reports the script and the agents as one account. */
function harness(options: Options = {}) {
	const dir = mkdtempSync(join(tmpdir(), "enable-agents-"));
	const bin = join(dir, "bin");
	const home = join(dir, "home");
	const log = join(dir, "log");
	for (const path of [bin, home]) mkdirSync(path, { recursive: true });
	const envFile = join(dir, "substrate.env");
	writeFileSync(envFile, options.env ?? BASE_ENV, { mode: 0o600 });
	const extraFile = join(dir, "extra.env");
	writeFileSync(extraFile, options.extraEnv ?? "", { mode: 0o600 });
	const unit = join(dir, "substrate-mcp.service");
	writeFileSync(unit, `[Service]\nEnvironmentFile=${envFile}\nEnvironmentFile=-${extraFile}\n`);
	writeExec(join(bin, "id"), "#!/bin/sh\necho 1000\n");
	writeExec(join(bin, "getent"), `#!/bin/sh\nprintf '%s:x:1000:1000::%s:/bin/bash\\n' "$2" '${home}'\n`);
	writeExec(join(bin, "systemctl"), `#!/bin/sh\necho "systemctl $*" >>'${log}'\nexit 0\n`);
	writeExec(join(bin, "curl"), `#!/bin/sh\n${options.healthy ?? "true"}\n`);
	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		SUDO_USER: "agents",
		SUBSTRATE_ENV_FILE: envFile,
		SUBSTRATE_UNIT_FILE: unit,
		SUBSTRATE_HEALTH_DEADLINE: "1",
	};
	const tokenFile = (surface: string) => join(home, ".config", "substrate", `${surface}.token`);
	return {
		envFile,
		tokenFile,
		restarts: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("systemctl restart")).length : 0),
		token: (surface: string) => readFileSync(tokenFile(surface), "utf8").trim(),
		value: (name: string) =>
			readFileSync(envFile, "utf8")
				.split("\n")
				.findLast((entry) => entry.startsWith(`${name}=`))
				?.slice(name.length + 1),
		run: (...args: string[]) => spawnSync("bash", [script, ...args], { env, encoding: "utf8" }),
	};
}

describe("enable-agents.sh", () => {
	test("reuses a server token, mints the missing ones and never prints a value", () => {
		const h = harness();
		const done = h.run();
		expect(done.status).toBe(0);
		expect(h.token("claude-code")).toBe("existing-claude-token");
		expect(h.value("SUBSTRATE_TOKEN_CLAUDE_CODE")).toBe("existing-claude-token");
		for (const [surface, name] of [["omp", "SUBSTRATE_TOKEN_OMP"], ["codex", "SUBSTRATE_TOKEN_CODEX"]] as const) {
			expect(h.token(surface)).toMatch(/^[0-9a-f]{64}$/);
			expect(h.value(name)).toBe(h.token(surface));
			expect(statSync(h.tokenFile(surface)).mode & 0o777).toBe(0o600);
			expect(done.stdout + done.stderr).not.toContain(h.token(surface));
		}
		expect(done.stdout + done.stderr).not.toContain("existing-claude-token");
		expect(statSync(h.envFile).mode & 0o777).toBe(0o600);
		expect(h.restarts()).toBe(1);
	});

	test("a second run changes nothing on the server and does not restart it", () => {
		const h = harness();
		expect(h.run().status).toBe(0);
		const before = readFileSync(h.envFile, "utf8");
		const done = h.run();
		expect(done.status).toBe(0);
		expect(done.stdout).toContain("no server setting changed");
		expect(readFileSync(h.envFile, "utf8")).toBe(before);
		expect(h.restarts()).toBe(1);
	});

	test("a token with operator powers is never copied to the agent account", () => {
		const h = harness({ env: `${BASE_ENV}SUBSTRATE_OPERATOR_TOKENS=other-operator, existing-claude-token\n` });
		const done = h.run("claude-code", "omp");
		expect(done.status).toBe(0);
		expect(done.stderr).toContain("skipping claude-code");
		expect(existsSync(h.tokenFile("claude-code"))).toBe(false);
		expect(existsSync(h.tokenFile("omp"))).toBe(true);
		expect(existsSync(h.tokenFile("codex"))).toBe(false);
	});

	test("a token set in another EnvironmentFile of the unit is reused, not shadowed by a new one", () => {
		const h = harness({ extraEnv: "SUBSTRATE_TOKEN_OMP='omp-from-elsewhere'\n" });
		expect(h.run("omp").status).toBe(0);
		expect(h.token("omp")).toBe("omp-from-elsewhere");
		expect(h.value("SUBSTRATE_TOKEN_OMP")).toBeUndefined();
		expect(h.restarts()).toBe(0);
	});

	test("a configured repository scope gives a new surface what claude-code has", () => {
		const h = harness({ env: `${BASE_ENV}SUBSTRATE_REPO_SCOPES='{"claude-code":["acme/widgets"],"omp":["acme/other"]}'\n` });
		expect(h.run("omp", "codex").status).toBe(0);
		expect(h.value("SUBSTRATE_REPO_SCOPES")).toBe(`'{"claude-code":["acme/widgets"],"omp":["acme/other"],"codex":["acme/widgets"]}'`);
	});

	test("a server that does not come back gets its previous env file again and no token file", () => {
		const h = harness({ healthy: `grep -q '^SUBSTRATE_TOKEN_OMP=' "$SUBSTRATE_ENV_FILE" && exit 1; true` });
		const before = readFileSync(h.envFile, "utf8");
		const done = h.run("omp");
		expect(done.status).not.toBe(0);
		expect(done.stderr).toContain("previous env file is restored");
		expect(readFileSync(h.envFile, "utf8")).toBe(before);
		expect(existsSync(h.tokenFile("omp"))).toBe(false);
	});

	test("refuses before changing anything without the audit table, a known surface or an agent account", () => {
		const off = harness({ env: "SUBSTRATE_PLANNING_STEERING=on\n" });
		expect(off.run().status).toBe(1);
		expect(off.run("muse").status).toBe(2);
		expect(off.run("--user", "root").status).toBe(1);
		expect(readFileSync(off.envFile, "utf8")).toBe("SUBSTRATE_PLANNING_STEERING=on\n");
		expect(off.restarts()).toBe(0);
	});
});
