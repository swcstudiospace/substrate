import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These tests run bash synchronously with spawnSync, so bun's 5 s default can fire on a loaded host with every assertion still true.
setDefaultTimeout(30_000);

const script = join(import.meta.dir, "enable-muse-agent.sh");

const BASE_ENV = [
	"SUBSTRATE_PLANNING_STEERING=on",
	"SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE=on",
	"SUBSTRATE_PLANNING_STEERING_PRINCIPALS=muse,duet",
	"SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS=muse",
	"SUBSTRATE_OPERATOR_TOKENS=operator-token-0000000000",
	"",
].join("\n");

interface Options {
	env?: string;
	releaseHasSurface?: boolean;
	/** A shell test the health endpoint answers under. */
	healthy?: string;
	healthDeadline?: string;
}

interface Harness {
	dir: string;
	clone: string;
	envFile: string;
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
 * file with `muse-agent`; `systemctl` and `curl` are stubbed. There is no
 * client token file: the surface's token lives only in the env file.
 */
function harness(options: Options = {}): Harness {
	const dir = mkdtempSync(join(tmpdir(), "enable-muse-agent-"));
	const bin = join(dir, "bin");
	const clone = join(dir, "clone");
	const log = join(dir, "log");
	const release = join(dir, "opt", "current", "packages", "mcp-server", "src");
	for (const path of [bin, release, join(clone, "infra", "vps"), join(clone, "packages", "mcp-server", "src")]) mkdirSync(path, { recursive: true });
	writeFileSync(join(release, "types.ts"), options.releaseHasSurface === false ? '\t"zcode",\n' : '\t"muse-agent",\n');
	writeFileSync(join(clone, "packages", "mcp-server", "src", "types.ts"), '\t"muse-agent",\n');
	copyFileSync(script, join(clone, "infra", "vps", "enable-muse-agent.sh"));
	// The deploy publishes a release that knows `muse-agent`, as the real one would.
	writeExec(join(clone, "infra", "vps", "deploy-release.sh"), `#!/bin/sh\necho "deploy $*" >>'${log}'\necho '\t"muse-agent",' >'${join(release, "types.ts")}'\n`);
	const git = (...args: string[]): string => {
		const done = spawnSync("git", ["-C", clone, "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args], { encoding: "utf8" });
		if (done.status !== 0) throw new Error(done.stderr);
		return done.stdout.trim();
	};
	git("init", "-q", "-b", "main");
	git("add", ".");
	git("commit", "-q", "-m", "muse-agent");

	const envFile = join(dir, "substrate.env");
	writeFileSync(envFile, options.env ?? BASE_ENV, { mode: 0o600 });
	writeExec(join(bin, "systemctl"), "#!/bin/sh\nexit 0\n");
	writeExec(join(bin, "curl"), `#!/bin/sh\n${options.healthy ?? "true"}\n`);

	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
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
		run: (...args) => {
			const done = spawnSync("bash", [join(clone, "infra", "vps", "enable-muse-agent.sh"), ...args], { env, encoding: "utf8" });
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

describe("enable-muse-agent.sh", () => {
	test("gives muse-agent its own token and the full grant, without printing the token", () => {
		const h = harness();
		const done = h.run();
		expect(done.stderr).toBe("");
		expect(done.status).toBe(0);
		const token = value(h, "SUBSTRATE_TOKEN_MUSE_AGENT") ?? "";
		expect(token).toMatch(/^[0-9a-f]{64}$/);
		expect(statSync(h.envFile).mode & 0o777).toBe(0o600);
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe(`operator-token-0000000000,${token}`);
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS")).toBe("muse,muse-agent");
		// The human list is never touched: muse stays the human principal.
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_PRINCIPALS")).toBe("muse,duet");
		expect(done.stdout + done.stderr).not.toContain(token);
	});

	test("each run mints a new token and replaces the old operator entry", () => {
		const h = harness();
		expect(h.run().status).toBe(0);
		const first = value(h, "SUBSTRATE_TOKEN_MUSE_AGENT") ?? "";
		expect(h.run().status).toBe(0);
		const second = value(h, "SUBSTRATE_TOKEN_MUSE_AGENT") ?? "";
		expect(second).not.toBe(first);
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe(`operator-token-0000000000,${second}`);
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS")).toBe("muse,muse-agent");
	});

	test("--remove revokes the token and both grants, and leaves the human list alone", () => {
		const h = harness();
		expect(h.run().status).toBe(0);
		expect(h.run("--remove").status).toBe(0);
		expect(value(h, "SUBSTRATE_TOKEN_MUSE_AGENT")).toBeUndefined();
		expect(value(h, "SUBSTRATE_OPERATOR_TOKENS")).toBe("operator-token-0000000000");
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS")).toBe("muse");
		expect(value(h, "SUBSTRATE_PLANNING_STEERING_PRINCIPALS")).toBe("muse,duet");
	});

	test("an unhealthy restart puts the previous env file back", () => {
		const h = harness({ healthy: `! grep -q '^SUBSTRATE_TOKEN_MUSE_AGENT=' "$SUBSTRATE_ENV_FILE"` });
		const done = h.run();
		expect(done.status).toBe(1);
		expect(done.stderr).toContain("previous env file is restored");
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
	});

	test("an old release is deployed from the clone's own commit", () => {
		const h = harness({ releaseHasSurface: false });
		const done = h.run();
		expect(done.stderr).toBe("");
		expect(done.status).toBe(0);
		const tag = /deploy (release-\d{8}-[0-9a-f]{8})/.exec(readFileSync(h.log, "utf8"))?.[1] ?? "";
		expect(h.git("rev-parse", `${tag}^{commit}`)).toBe(h.git("rev-parse", "HEAD"));
	});

	test("refuses before any change what it could not finish safely", () => {
		for (const [options, message] of [
			[{ env: BASE_ENV.replace("AUDIT_TABLE=on", "AUDIT_TABLE=off") }, "AUDIT_TABLE"],
			[{ healthDeadline: "soon" }, "positive integer"],
		] as const) {
			const h = harness(options);
			const before = readFileSync(h.envFile, "utf8");
			const done = h.run();
			expect(done.status).toBe(1);
			expect(done.stderr).toContain(message);
			expect(readFileSync(h.envFile, "utf8")).toBe(before);
			expect(existsSync(h.log)).toBe(false);
		}
	});

	test("repo scopes: no claude-code entry means no muse-agent entry (absent is unrestricted; an empty list would allow nothing)", () => {
		const h = harness({
			env: [
				"SUBSTRATE_PLANNING_STEERING=on",
				"SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE=on",
				"SUBSTRATE_PLANNING_STEERING_PRINCIPALS=muse,duet",
				"SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS=muse",
				"SUBSTRATE_OPERATOR_TOKENS=operator-token-0000000000",
				'SUBSTRATE_REPO_SCOPES={"codex":["swcstudiospace/agent-substrate"]}',
				"",
			].join("\n"),
		});
		expect(h.run().status).toBe(0);
		const scopes = JSON.parse((value(h, "SUBSTRATE_REPO_SCOPES") ?? "{}").replace(/^\'|\'$/g, "")) as Record<string, string[]>;
		expect(scopes["muse-agent"]).toBeUndefined();
		expect(scopes.codex).toEqual(["swcstudiospace/agent-substrate"]);
	});

	test("--remove deletes the pre-remove backup once verified (it holds the revoked token)", () => {
		const h = harness();
		expect(h.run().status).toBe(0);
		expect(existsSync(`${h.envFile}.bak-muse-agent`)).toBe(true);
		expect(h.run("--remove").status).toBe(0);
		expect(existsSync(`${h.envFile}.bak-muse-agent`)).toBe(false);
	});
});
