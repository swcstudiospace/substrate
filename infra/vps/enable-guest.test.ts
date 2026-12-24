import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These tests run bash synchronously with spawnSync, so bun's 5 s default can fire on a loaded host with every assertion still true.
setDefaultTimeout(30_000);

const script = join(import.meta.dir, "enable-guest.sh");
const BASE_ENV = [
	"SUBSTRATE_PUBLIC_ORIGIN=https://substrate.example.test",
	"SUBSTRATE_DELTA_ROOMS=on",
	"SUBSTRATE_DELTA_SURFACES=omp",
	`SUBSTRATE_REPO_SCOPES='{"omp":["acme/app"]}'`,
	"",
].join("\n");

function writeExec(path: string, body: string): void {
	writeFileSync(path, body);
	chmodSync(path, 0o755);
}

/** The script against a stub release, `systemctl` and `curl`. `healthy` is the shell test the health endpoint answers under. */
function harness(healthy = "true") {
	const dir = mkdtempSync(join(tmpdir(), "enable-guest-"));
	const bin = join(dir, "bin");
	const release = join(dir, "opt", "current", "packages", "mcp-server", "src");
	for (const path of [bin, release]) mkdirSync(path, { recursive: true });
	writeFileSync(join(release, "types.ts"), '\t"guest-01",\n');
	const envFile = join(dir, "substrate.env");
	writeFileSync(envFile, BASE_ENV, { mode: 0o600 });
	// `<env file>.norestart` and `.nostop` make that verb fail; `.stopped` records a stop.
	writeExec(
		join(bin, "systemctl"),
		'#!/bin/sh\nf="$SUBSTRATE_ENV_FILE"\n[ "$1" = restart ] && [ -e "$f.norestart" ] && exit 1\nif [ "$1" = stop ]; then [ -e "$f.nostop" ] && exit 1; : >"$f.stopped"; fi\nexit 0\n',
	);
	writeExec(join(bin, "curl"), `#!/bin/sh\n${healthy}\n`);
	const guestDir = join(dir, "guests");
	const env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		SUBSTRATE_ENV_FILE: envFile,
		SUBSTRATE_RELEASE_ROOT: join(dir, "opt"),
		SUBSTRATE_GUEST_DIR: guestDir,
		SUBSTRATE_HEALTH_DEADLINE: "1",
	};
	return {
		envFile,
		tokens: (tenant: string) => join(guestDir, `${tenant}.tokens`),
		value: (name: string) =>
			readFileSync(envFile, "utf8")
				.split("\n")
				.findLast((line) => line.startsWith(`${name}=`))
				?.slice(name.length + 1),
		run: (...args: string[]) => {
			// spawnSync blocks the event loop, so bun's test timeout cannot end a script that hangs.
			const done = spawnSync("bash", [script, ...args], { env, encoding: "utf8", timeout: 20_000 });
			return { status: done.status, output: `${done.stdout}${done.stderr}` };
		},
	};
}

describe("enable-guest.sh", () => {
	test("adds a tenant on free seats without printing a token, then revokes it alone", () => {
		const h = harness();
		expect(h.run("friend", "2").status).toBe(0);
		const added = h.run("acme", "1");
		expect(added.status).toBe(0);
		expect(existsSync(`${h.envFile}.bak-guest`)).toBe(false);
		expect(JSON.parse((h.value("SUBSTRATE_REPO_SCOPES") ?? "").slice(1, -1))).toMatchObject({ omp: ["acme/app"], "guest-03": ["guest/acme"] });
		expect(added.output).toContain("https://substrate.example.test/mcp");
		expect(h.value("SUBSTRATE_GUEST_TENANTS")).toBe("'friend:guest-01,guest-02;acme:guest-03'");
		expect(h.value("SUBSTRATE_DELTA_SURFACES")).toBe("omp,guest-01,guest-02,guest-03");
		expect(statSync(h.tokens("acme")).mode & 0o777).toBe(0o600);
		const token = h.value("SUBSTRATE_TOKEN_GUEST_03") ?? "";
		expect(token).toMatch(/^[0-9a-f]{64}$/);
		expect(readFileSync(h.tokens("acme"), "utf8")).toBe(`guest-03 ${token}\n`);
		expect(added.output).not.toContain(token);
		expect(h.value("SUBSTRATE_REPO_SCOPES")).toContain('"guest-03":["guest/acme"]');

		expect(h.run("--remove", "friend").status).toBe(0);
		expect(h.value("SUBSTRATE_TOKEN_GUEST_01")).toBeUndefined();
		expect(h.value("SUBSTRATE_TOKEN_GUEST_03")).toBe(token);
		expect(h.value("SUBSTRATE_GUEST_TENANTS")).toBe("acme:guest-03");
		expect(h.value("SUBSTRATE_GUEST_RETIRED_SEATS")).toBe("guest-01,guest-02");
		expect(h.value("SUBSTRATE_DELTA_SURFACES")).toBe("omp,guest-03");
		expect(h.value("SUBSTRATE_REPO_SCOPES")).not.toContain("guest-01");
		expect(existsSync(h.tokens("friend"))).toBe(false);
	});

	test("an unhealthy restart during --remove never restores the tokens, and --remove runs again", () => {
		const h = harness('[ ! -e "$SUBSTRATE_ENV_FILE.down" ]');
		expect(h.run("friend", "1").status).toBe(0);
		writeFileSync(`${h.envFile}.down`, "");
		const failed = h.run("--remove", "friend");
		expect(failed.status).not.toBe(0);
		expect(failed.output).toContain("the old process is gone");
		expect(failed.output).toContain("systemctl restart substrate-mcp.service");
		expect(existsSync(`${h.envFile}.stopped`)).toBe(false);
		expect(h.value("SUBSTRATE_TOKEN_GUEST_01")).toBeUndefined();
		expect(h.value("SUBSTRATE_GUEST_TENANTS")).toBeUndefined();
		expect(existsSync(h.tokens("friend"))).toBe(false);
		expect(existsSync(`${h.envFile}.bak-guest`)).toBe(false);

		rmSync(`${h.envFile}.down`);
		expect(h.run("--remove", "friend").status).toBe(0);
		expect(h.value("SUBSTRATE_TOKEN_GUEST_01")).toBeUndefined();
		expect(h.run("--remove", "nobody").status).not.toBe(0);
	});

	test("a service that will not restart is stopped during --remove, and says so when it cannot be", () => {
		const h = harness();
		expect(h.run("friend", "1").status).toBe(0);
		writeFileSync(`${h.envFile}.norestart`, "");
		const stopped = h.run("--remove", "friend");
		expect(stopped.status).not.toBe(0);
		expect(stopped.output).toContain("SERVICE STOPPED");
		expect(existsSync(`${h.envFile}.stopped`)).toBe(true);
		writeFileSync(`${h.envFile}.nostop`, "");
		const stuck = h.run("--remove", "friend");
		expect(stuck.status).not.toBe(0);
		expect(stuck.output).toContain("may still accept");
	});

	test("a seat is never given out twice", () => {
		const h = harness();
		expect(h.run("friend", "2").status).toBe(0);
		expect(h.run("--remove", "friend").status).toBe(0);
		expect(h.run("acme", "1").status).toBe(0);
		expect(h.value("SUBSTRATE_GUEST_TENANTS")).toBe("acme:guest-03");
		expect(h.run("zed", "14").status).not.toBe(0);
	});

	test("--dry-run changes nothing", () => {
		const h = harness();
		expect(h.run("--dry-run", "friend", "2").status).toBe(0);
		expect(readFileSync(h.envFile, "utf8")).toBe(BASE_ENV);
		expect(existsSync(h.tokens("friend"))).toBe(false);
	});

	test("an unhealthy restart puts the env file back, leaves no token file and never reissues the seat", () => {
		// The first health check fails, the one after the restore passes.
		const h = harness('grep -q "friend:" "$SUBSTRATE_ENV_FILE" && exit 1; exit 0');
		expect(h.run("friend", "1").status).not.toBe(0);
		// The server was restarted with guest-01's token, so only the burn survives the restore.
		expect(readFileSync(h.envFile, "utf8")).toBe(`${BASE_ENV}SUBSTRATE_GUEST_USED_SEATS=guest-01\n`);
		expect(existsSync(h.tokens("friend"))).toBe(false);
		expect(h.run("acme", "1").status).toBe(0);
		expect(h.value("SUBSTRATE_GUEST_TENANTS")).toBe("acme:guest-02");
	});

	test("refuses a second add of a tenant and more agents than there are seats", () => {
		const h = harness();
		expect(h.run("friend", "16").status).toBe(0);
		expect(h.run("friend", "1").status).not.toBe(0);
		expect(h.run("acme", "1").status).not.toBe(0);
		expect(h.run("acme", "17").status).not.toBe(0);
	});
});
