/** `substrate-verify.sh` refuses a selection it would check nothing for; it exits before any container or endpoint is probed. */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "substrate-verify.sh");

function verify(args: string[], services = ""): { status: number | null; stdout: string; stderr: string } {
	return spawnSync("bash", [SCRIPT, ...args], { env: { ...process.env, SUBSTRATE_SERVICES: services }, encoding: "utf8" });
}

describe("substrate-verify.sh service selection", () => {
	test.each([
		["--only=lightrag", ""],
		["--only=tei,lightrag", ""],
		["--only=", ""],
		["", "timescale lightrag"],
		["", "timescale,lightrag"],
	])("exits 2 and checks nothing for %p with SUBSTRATE_SERVICES=%p", (flag, services) => {
		const result = verify(flag === "" ? [] : [flag], services);
		expect(result.status).toBe(2);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain("want one of:");
	});

	test("reads a comma-separated SUBSTRATE_SERVICES as separate names", () => {
		expect(verify([], "tei,lightrag").stderr).toContain("unknown service: lightrag ");
	});
});
