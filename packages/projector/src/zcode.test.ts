/**
 * zcode user-scope projector. Spawned so importing the script never writes ~/.zcode.
 *
 * The bearer is always the obviously-fake `FAKE` literal below, passed as
 * `--token`. No test reads /etc/substrate/tokens/ or any live token path.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "zcode.ts");
const FAKE = "test-token-zcode-installer-fake-001";
const SECRET = "super-secret-token-xyz";

const made: string[] = [];
afterEach(() => {
	for (const dir of made) rmSync(dir, { recursive: true, force: true });
	made.length = 0;
});

function run(args: string[], env: Record<string, string> = {}): { code: number; stdout: string; stderr: string } {
	const result = Bun.spawnSync(["bun", SCRIPT, ...args], {
		stdout: "pipe",
		stderr: "pipe",
		env: { PATH: process.env.PATH ?? "", SUBSTRATE_TOKEN: SECRET, SUBSTRATE_URL: "http://127.0.0.1:7410", ...env },
	});
	return { code: result.exitCode ?? 1, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function scratch(): string {
	const dir = mkdtempSync(join(tmpdir(), "zcode-"));
	made.push(dir);
	return dir;
}

function entryOf(body: string): Record<string, unknown> {
	// Test-only read of a file the projector just wrote; the toEqual below proves the shape.
	const parsed = JSON.parse(body) as { mcp: { servers: Record<string, unknown> } };
	const entry: unknown = parsed.mcp.servers["substrate-mcp"];
	if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error("expected a substrate-mcp object");
	return entry as Record<string, unknown>;
}

describe("zcode user-scope projector", () => {
	test("--print-desired prints the exact installer block for the caller-provided token", () => {
		const result = run(["--token", FAKE, "--print-desired"]);
		expect(result.code).toBe(0);
		expect(result.stdout).toBe(
			`${JSON.stringify(
				{
					mcp: {
						servers: {
							"substrate-mcp": {
								type: "http",
								url: "http://127.0.0.1:7410/mcp",
								headers: { Authorization: `Bearer ${FAKE}` },
								enabled: true,
							},
						},
					},
				},
				null,
				2,
			)}\n`,
		);
		expect(result.stdout).not.toContain(SECRET);
	});

	test("the entry carries strict-schema keys only", () => {
		const result = run(["--token", FAKE, "--print-desired"]);
		expect(result.code).toBe(0);
		expect(entryOf(result.stdout)).toEqual({
			type: "http",
			url: "http://127.0.0.1:7410/mcp",
			headers: { Authorization: `Bearer ${FAKE}` },
			enabled: true,
		});
	});

	test("creates a missing file at 0600, preserves unknown keys, and is current the second time", () => {
		const dir = scratch();
		const path = join(dir, "config.json");
		writeFileSync(
			path,
			`${JSON.stringify({ plugins: { enabledPlugins: { "github@zcode-plugins-official": true } }, other: 1 }, null, 2)}\n`,
		);
		const check = run(["--token", FAKE, "--check", "--path", path]);
		expect(check.code).toBe(1);
		expect(check.stdout).toContain("would append");
		const applied = run(["--token", FAKE, "--path", path]);
		expect(applied.code).toBe(0);
		expect(statSync(path).mode & 0o777).toBe(0o600);
		const body = readFileSync(path, "utf8");
		expect(body).toContain(`Bearer ${FAKE}`);
		expect(body).not.toContain(SECRET);
		const parsed = JSON.parse(body) as {
			plugins: { enabledPlugins: Record<string, boolean> };
			other: number;
		};
		expect(parsed.plugins.enabledPlugins["github@zcode-plugins-official"]).toBe(true);
		expect(parsed.other).toBe(1);
		expect(entryOf(body)).toEqual({
			type: "http",
			url: "http://127.0.0.1:7410/mcp",
			headers: { Authorization: `Bearer ${FAKE}` },
			enabled: true,
		});
		expect(run(["--token", FAKE, "--check", "--path", path]).code).toBe(0);
		expect(run(["--token", FAKE, "--path", path]).stdout).toContain("already current");
	});

	test("refuses a missing --token, invalid JSON, a differing entry, and a symlink", () => {
		const dir = scratch();
		const path = join(dir, "config.json");
		writeFileSync(path, "{}\n");
		const noToken = run(["--path", path]);
		expect(noToken.code).toBe(2);
		expect(noToken.stderr).toContain("missing --token");
		expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({});

		writeFileSync(path, "{");
		const bad = run(["--token", FAKE, "--path", path]);
		expect(bad.code).toBe(2);
		expect(bad.stderr).toContain("not valid JSON");
		expect(readFileSync(path, "utf8")).toBe("{");

		writeFileSync(
			path,
			`${JSON.stringify({ mcp: { servers: { "substrate-mcp": { type: "http", url: "http://elsewhere" } } } })}\n`,
		);
		const differ = run(["--token", FAKE, "--path", path]);
		expect(differ.code).toBe(2);
		expect(differ.stderr).toContain("differs");
		expect(differ.stderr).toContain("--remove");
		expect(readFileSync(path, "utf8")).toContain("http://elsewhere");

		const target = join(dir, "real.json");
		const link = join(dir, "link.json");
		writeFileSync(target, "{}\n");
		symlinkSync(target, link);
		const linked = run(["--token", FAKE, "--path", link]);
		expect(linked.code).toBe(2);
		expect(linked.stderr).toContain("symlink");
		expect(readFileSync(target, "utf8")).toBe("{}\n");
	});

	test("refuses non-object documents and non-object mcp/mcp.servers", () => {
		const dir = scratch();
		const cases = [
			["array", "[]\n", "is not a JSON object"],
			["mcp-string", '{"mcp":"x"}\n', "has an mcp that is not an object"],
			["servers-string", '{"mcp":{"servers":[]}}\n', "has an mcp.servers that is not an object"],
		] as const;
		for (const [name, body, fragment] of cases) {
			const path = join(dir, `${name}.json`);
			writeFileSync(path, body);
			const result = run(["--token", FAKE, "--path", path]);
			expect(result.code).toBe(2);
			expect(result.stderr).toContain(fragment);
			expect(readFileSync(path, "utf8")).toBe(body);
		}
	});

	test("refuses a workspace-shaped path, which never carries a secret", () => {
		const dir = scratch();
		const workspace = join(dir, ".zcode", "config.json");
		mkdirSync(join(dir, ".zcode"), { recursive: true });
		writeFileSync(workspace, "{}\n");
		const result = run(["--token", FAKE, "--path", workspace]);
		expect(result.code).toBe(2);
		expect(result.stderr).toContain("never carries a secret");
		expect(readFileSync(workspace, "utf8")).toBe("{}\n");
	});

	test("--remove drops only the substrate key", () => {
		const dir = scratch();
		const path = join(dir, "config.json");
		expect(run(["--token", FAKE, "--path", path]).code).toBe(0);
		const parsed = JSON.parse(readFileSync(path, "utf8")) as { mcp: { servers: Record<string, unknown> } };
		parsed.mcp.servers.other = { type: "http", url: "http://example.test" };
		writeFileSync(path, `${JSON.stringify(parsed, null, 2)}\n`);
		expect(run(["--remove", "--path", path]).code).toBe(0);
		const after = JSON.parse(readFileSync(path, "utf8")) as { mcp: { servers: Record<string, unknown> } };
		expect(after.mcp.servers["substrate-mcp"]).toBeUndefined();
		expect(after.mcp.servers.other).toEqual({ type: "http", url: "http://example.test" });
		expect(run(["--remove", "--path", path]).stdout).toContain("already current");
	});

	test("the default path is ~/.zcode/cli/config.json", () => {
		const home = scratch();
		mkdirSync(join(home, ".zcode", "cli"), { recursive: true });
		const result = run(["--token", FAKE, "--check"], { HOME: home });
		expect(result.code).toBe(1);
		expect(result.stdout).toContain(join(home, ".zcode", "cli", "config.json"));
	});
});
