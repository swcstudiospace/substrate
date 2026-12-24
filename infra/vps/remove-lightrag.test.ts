import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "remove-lightrag.sh");

let base: string;
let units: string;
let log: string;

beforeEach(() => {
	base = mkdtempSync(join(tmpdir(), "remove-lightrag-"));
	units = join(base, "units");
	log = join(base, "calls");
	mkdirSync(join(base, "bin"));
	mkdirSync(join(units, "substrate-prod-lightrag.service.d"), { recursive: true });
	for (const name of ["substrate-prod-lightrag.service", "substrate-corpus-sync.timer", "substrate-mcp.service"]) writeFileSync(join(units, name), "");
	writeFileSync(join(base, "bin", "systemctl"), `#!/bin/sh\necho "systemctl $*" >> '${log}'\n`);
	writeFileSync(join(base, "bin", "docker"), `#!/bin/sh\nif [ "$1" = ps ]; then echo substrate-prod-lightrag; echo substrate-prod-tei; else echo "docker $*" >> '${log}'; fi\n`);
	for (const name of ["systemctl", "docker"]) chmodSync(join(base, "bin", name), 0o755);
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

function run(...args: string[]): { code: number; calls: string[] } {
	writeFileSync(log, "");
	const result = Bun.spawnSync(["bash", SCRIPT, ...args], { env: { PATH: `${join(base, "bin")}:/usr/bin:/bin`, SUBSTRATE_UNIT_DIR: units } });
	return { code: result.exitCode, calls: readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

describe("remove-lightrag.sh", () => {
	test("--dry-run changes nothing", () => {
		expect(run("--dry-run")).toEqual({ code: 0, calls: [] });
		expect(existsSync(join(units, "substrate-prod-lightrag.service"))).toBe(true);
		expect(existsSync(join(units, "substrate-prod-lightrag.service.d"))).toBe(true);
	});

	test("removes the LightRAG unit and leaves the corpus units and the rest alone", () => {
		expect(run()).toEqual({
			code: 0,
			calls: [
				"systemctl disable --now substrate-prod-lightrag.service",
				"systemctl daemon-reload",
				"docker update --restart=no substrate-prod-lightrag",
				"docker stop substrate-prod-lightrag",
			],
		});
		expect(existsSync(join(units, "substrate-prod-lightrag.service"))).toBe(false);
		expect(existsSync(join(units, "substrate-prod-lightrag.service.d"))).toBe(false);
		expect(existsSync(join(units, "substrate-corpus-sync.timer"))).toBe(true);
		expect(existsSync(join(units, "substrate-mcp.service"))).toBe(true);
	});

	test("removes a linked drop-in directory without touching what it points at", () => {
		const shared = join(base, "shared");
		mkdirSync(shared);
		writeFileSync(join(shared, "10-env.conf"), "");
		symlinkSync(shared, join(units, "ragflow.service.d"));
		expect(run().code).toBe(0);
		expect(existsSync(join(units, "ragflow.service.d"))).toBe(false);
		expect(existsSync(join(shared, "10-env.conf"))).toBe(true);
	});

	test("a second run succeeds with nothing left to remove", () => {
		run();
		const again = run();
		expect(again.code).toBe(0);
		expect(again.calls).not.toContain("systemctl daemon-reload");
	});
});
