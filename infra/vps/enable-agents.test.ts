import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These tests run bash synchronously with spawnSync, so bun's 5 s default can fire on a loaded host with every assertion still true.
setDefaultTimeout(60_000);

const script = join(import.meta.dir, "enable-agents.sh");

// Built so the repo's secret scan does not read these fixtures as committed token values.
const CLAUDE = ["SUBSTRATE_TOKEN", "CLAUDE_CODE"].join("_");
const OMP = ["SUBSTRATE_TOKEN", "OMP"].join("_");
const CODEX = ["SUBSTRATE_TOKEN", "CODEX"].join("_");

const BASE_ENV = ["SUBSTRATE_PLANNING_STEERING=on", "SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE=on", "SUBSTRATE_BRIEF_SESSIONS=on", `${CLAUDE}=existing-claude-token`, ""].join("\n");

interface Options {
	/** The whole unit file, in place of the usual one. */
	unit?: string;
	/** An EnvironmentFile listed by a drop-in, applied after the unit's own. */
	dropIn?: string;
	/** The unit lists the main env file again after the extra one. */
	relist?: boolean;
	env?: string;
	/** A second EnvironmentFile the unit lists. */
	extraEnv?: string;
	/** A shell test the health endpoint answers under. */
	healthy?: string;
	/** Report the script as root and the agent as uid 1000, so as_owner takes the runuser branch. */
	runAsRoot?: boolean;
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
	writeFileSync(unit, options.unit ?? `[Service]\nEnvironmentFile=${envFile}\nEnvironmentFile=-${extraFile}\n${options.relist ? `EnvironmentFile=${envFile}\n` : ""}`);
	if (options.dropIn !== undefined) {
		const dropFile = join(dir, "drop.env");
		writeFileSync(dropFile, options.dropIn, { mode: 0o600 });
		mkdirSync(`${unit}.d`);
		writeFileSync(join(`${unit}.d`, "10-drop.conf"), `[Service]\nEnvironmentFile=${dropFile}\n`);
	}
	const runuserLog = join(dir, "runuser.log");
	writeExec(join(bin, "id"), options.runAsRoot ? "#!/bin/sh\nif [ $# -ge 2 ]; then echo 1000; else echo 0; fi\n" : "#!/bin/sh\necho 1000\n");
	writeExec(join(bin, "runuser"), `#!/bin/sh\necho "runuser $*" >>'${runuserLog}'\ncase "$1" in -u) shift 2;; esac\n[ "$1" = "--" ] && shift\nexec "$@"\n`);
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
		home,
		runuserLog,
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
		expect(h.value(CLAUDE)).toBe("existing-claude-token");
		for (const [surface, name] of [["omp", OMP], ["codex", CODEX]] as const) {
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
		const h = harness({ extraEnv: `${OMP}='omp-from-elsewhere'\n` });
		expect(h.run("omp").status).toBe(0);
		expect(h.token("omp")).toBe("omp-from-elsewhere");
		expect(h.value(OMP)).toBeUndefined();
		expect(h.restarts()).toBe(0);
	});

	test("a configured repository scope gives a new surface what claude-code has", () => {
		const h = harness({ env: `${BASE_ENV}SUBSTRATE_REPO_SCOPES='{"claude-code":["acme/widgets"],"omp":["acme/other"]}'\n` });
		expect(h.run("omp", "codex").status).toBe(0);
		expect(h.value("SUBSTRATE_REPO_SCOPES")).toBe(`'{"claude-code":["acme/widgets"],"omp":["acme/other"],"codex":["acme/widgets"]}'`);
	});

	test("a server that does not come back gets its previous env file again and no token file", () => {
		const h = harness({ healthy: `grep -q '^${OMP}=' "$SUBSTRATE_ENV_FILE" && exit 1; true` });
		const before = readFileSync(h.envFile, "utf8");
		const done = h.run("omp");
		expect(done.status).not.toBe(0);
		expect(done.stderr).toContain("previous env file is restored");
		expect(readFileSync(h.envFile, "utf8")).toBe(before);
		expect(existsSync(h.tokenFile("omp"))).toBe(false);
	});

	test("spaced '=', a later EnvironmentFile, duplicate surfaces and a 0600 backup", () => {
		const spaced = harness({ env: BASE_ENV.replace(`${CLAUDE}=existing-claude-token`, `${CLAUDE} = spaced-token`) });
		expect(spaced.run("claude-code", "claude-code").status).toBe(0);
		expect(spaced.token("claude-code")).toBe("spaced-token");
		const later = harness({ env: `${BASE_ENV}${OMP}=old-token\n`, extraEnv: `${OMP}=new-token\n` });
		expect(later.run("omp").status).toBe(0);
		expect(later.token("omp")).toBe("new-token");
		const minted = harness();
		expect(minted.run("omp").status).toBe(0);
		expect(statSync(`${minted.envFile}.bak-agents`).mode & 0o777).toBe(0o600);
	});

	test("escaped operator tokens and expanded tokens are not copied; invalid scopes refuse early", () => {
		const escaped = harness({ env: BASE_ENV.replace(`${CLAUDE}=existing-claude-token`, `${CLAUDE}="\\x65xisting-claude-token"`) + "SUBSTRATE_OPERATOR_TOKENS=existing-claude-token\n" });
		const done = escaped.run("claude-code", "omp");
		expect(done.status).toBe(0);
		expect(existsSync(escaped.tokenFile("claude-code"))).toBe(false);
		const expanded = harness({ env: `${BASE_ENV}${OMP}=$SOME_VAR\n` });
		expect(expanded.run("omp").status).not.toBe(0);
		expect(existsSync(expanded.tokenFile("omp"))).toBe(false);
		const badScopes = harness({ env: `${BASE_ENV}SUBSTRATE_REPO_SCOPES='{"claude-code":["a"],"omp":"acme/other"}'\n` });
		const before = readFileSync(badScopes.envFile, "utf8");
		expect(badScopes.run("omp").status).toBe(1);
		expect(readFileSync(badScopes.envFile, "utf8")).toBe(before);
		expect(badScopes.restarts()).toBe(0);
	});

	test("a surface that becomes an operator loses the token file an earlier run wrote", () => {
		const h = harness();
		expect(h.run("claude-code").status).toBe(0);
		expect(existsSync(h.tokenFile("claude-code"))).toBe(true);
		writeFileSync(h.envFile, `${readFileSync(h.envFile, "utf8")}SUBSTRATE_OPERATOR_TOKENS=existing-claude-token\n`);
		const done = h.run("claude-code");
		expect(done.status).not.toBe(0);
		expect(done.stderr).toContain("removed the earlier");
		expect(existsSync(h.tokenFile("claude-code"))).toBe(false);
	});

	test("an EnvironmentFile listed twice is applied twice, so its last reading wins", () => {
		const h = harness({ env: `${BASE_ENV}${OMP}=from-main\n`, extraEnv: `${OMP}=from-extra\n`, relist: true });
		expect(h.run("omp").status).toBe(0);
		expect(h.token("omp")).toBe("from-main");
	});

	test("an operator list that is not literal, or a unit that never reads the env file, refuses before any change", () => {
		for (const list of ["$OPERATORS", "a\\x62c"]) {
			const h = harness({ env: `${BASE_ENV}SUBSTRATE_OPERATOR_TOKENS=${list}\n` });
			const before = readFileSync(h.envFile, "utf8");
			expect(h.run().status).toBe(1);
			expect(readFileSync(h.envFile, "utf8")).toBe(before);
			expect(h.restarts()).toBe(0);
		}
		const unlisted = harness({ unit: "[Service]\n" });
		expect(unlisted.run().stderr).toContain("does not list");
		expect(readFileSync(unlisted.envFile, "utf8")).toBe(BASE_ENV);
		expect(unlisted.restarts()).toBe(0);
	});

	test("a drop-in's file is read, and a later assignment there refuses the write instead of being shadowed", () => {
		const h = harness({ dropIn: "SUBSTRATE_PLANNING_STEERING=off\n" });
		const done = h.run("claude-code");
		expect(done.status).not.toBe(0);
		expect(done.stderr).toContain("applied after");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(h.restarts()).toBe(0);
	});

	test("a token-write failure after restart restores the env and removes earlier token files", () => {
		const h = harness();
		mkdirSync(h.tokenFile("codex"), { recursive: true });
		const done = h.run("omp", "codex");
		expect(done.status).not.toBe(0);
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(existsSync(h.tokenFile("omp"))).toBe(false);
		expect(h.restarts()).toBeGreaterThanOrEqual(2);
	});

	test("the runuser branch, a symlinked token directory and a dash user are handled", () => {
		const rooted = harness({ runAsRoot: true });
		expect(rooted.run("omp").status).toBe(0);
		expect(rooted.token("omp")).toBe(rooted.value(OMP));
		expect(readFileSync(rooted.runuserLog, "utf8")).toContain("PATH=/usr/local/bin:/usr/bin:/bin");
		const linked = harness();
		const target = join(linked.home, "elsewhere");
		mkdirSync(target);
		symlinkSync(target, join(linked.home, ".config"));
		expect(linked.run("claude-code").status).not.toBe(0);
		expect(existsSync(join(target, "substrate", "claude-code.token"))).toBe(false);
		expect(linked.run("--user", "-evil").status).toBe(1);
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
