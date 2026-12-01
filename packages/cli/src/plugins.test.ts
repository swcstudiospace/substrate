/** `substrate plugins`: table and --json output, presence booleans only, fake fs. */
import { describe, expect, test } from "bun:test";
import { collectPlugins, runPlugins, type PluginsDeps, type PluginsFs } from "./plugins.ts";

const SECRET = "sk-secret-never-printed-12345";

function fakeFs(files: Record<string, string>): PluginsFs & { readPaths: string[] } {
	const readPaths: string[] = [];
	return {
		readPaths,
		exists: (path) => path in files,
		read: (path) => {
			readPaths.push(path);
			return files[path] ?? null;
		},
	};
}

function deps(files: Record<string, string>, env: Record<string, string | undefined> = {}): PluginsDeps & { outText: string[]; errText: string[] } {
	const outText: string[] = [];
	const errText: string[] = [];
	return {
		outText,
		errText,
		env,
		home: "/fake/home",
		fs: fakeFs(files),
		out: (text) => outText.push(text),
		err: (text) => errText.push(text),
	};
}

describe("collectPlugins", () => {
	test("reports every registry surface with presence booleans only", () => {
		const rows = collectPlugins(deps({}, { SUBSTRATE_TOKEN: SECRET }));
		expect(rows.map((r) => r.surface)).toEqual([
			"omp",
			"grok-build",
			"grok-bot",
			"hermes",
			"codex",
			"opencode",
			"muse",
			"cursor",
			"claude-code",
			"pi",
			"zcode",
		]);
		for (const row of rows) {
			expect(row.surface_in_registry).toBe(true);
			expect(row.token_present).toBe(true);
			// Probes with a known config path read "absent" (fake fs has no files);
			// surfaces with no probed path read "unknown" rather than a guessed absence.
			const PROBED: Record<string, true> = { "claude-code": true, cursor: true, hermes: true, muse: true, "grok-build": true, "grok-bot": true, omp: true, codex: true, opencode: true, pi: true, zcode: true };
			expect(row.mcp_entry).toBe(PROBED[row.surface] === true ? "absent" : "unknown");
			expect(["present", "absent", "unknown"]).toContain(row.hook_present);
			if (row.surface === "hermes" || row.surface === "zcode") expect(row.hook_present).toBe("unknown");
			else expect(row.hook_present).toBe("absent");
		}
		expect(JSON.stringify(rows)).not.toContain(SECRET);
	});

	test("token absent when no env or file supplies one", () => {
		const rows = collectPlugins(deps({}));
		for (const row of rows) expect(row.token_present).toBe(false);
	});

	test("token present via per-surface file, value never copied into output", () => {
		const rows = collectPlugins(
			deps({ "/tokens/omp": SECRET }, { SUBSTRATE_TOKENS_DIR: "/tokens" }),
		);
		const omp = rows.find((r) => r.surface === "omp");
		expect(omp?.token_present).toBe(true);
		expect(rows.find((r) => r.surface === "pi")?.token_present).toBe(false);
		expect(JSON.stringify(rows)).not.toContain(SECRET);
	});

	test("mcp and hook presence follow file contents", () => {
		const rows = collectPlugins(
			deps({
				"/fake/home/.cursor/mcp.json": '{"mcpServers":{"substrate":{}}}',
				"/fake/home/.cursor/hooks.json": '{"hooks":{}}',
			}),
		);
		const cursor = rows.find((r) => r.surface === "cursor");
		expect(cursor?.mcp_entry).toBe("present");
		expect(cursor?.hook_present).toBe("absent");
	});
});

describe("runPlugins", () => {
	test("--json prints the status array", () => {
		const d = deps({}, { SUBSTRATE_TOKEN: SECRET });
		expect(runPlugins(["--json"], d)).toBe(0);
		const parsed: unknown = JSON.parse(d.outText.join(""));
		expect(Array.isArray(parsed)).toBe(true);
		expect(d.outText.join("")).not.toContain(SECRET);
		expect(d.errText).toEqual([]);
	});

	test("default prints a table naming every surface", () => {
		const d = deps({});
		expect(runPlugins([], d)).toBe(0);
		const text = d.outText.join("");
		for (const surface of ["omp", "grok-build", "claude-code", "pi"]) {
			expect(text).toContain(surface);
		}
		expect(text.startsWith("surface")).toBe(true);
	});

	test("unknown flag is a usage error (exit 2)", () => {
		const d = deps({});
		expect(runPlugins(["--bogus"], d)).toBe(2);
		expect(d.errText.join("")).toContain("usage: substrate plugins");
		expect(d.outText).toEqual([]);
	});
});

describe("zcode probe semantics", () => {
	const PRIMARY = "/fake/home/.zcode/cli/config.json";
	const FALLBACK = "/fake/home/.agents/mcp.json";
	const ENTRY = '{"mcp":{"servers":{"substrate-mcp":{"type":"http","url":"http://127.0.0.1:7410/mcp"}}}}';

	function zcodeRow(files: Record<string, string>): string {
		const rows = collectPlugins(deps(files));
		return rows.find((r) => r.surface === "zcode")?.mcp_entry ?? "missing-row";
	}

	test("user-scope primary: the substrate-mcp server key reads present", () => {
		expect(zcodeRow({ [PRIMARY]: ENTRY })).toBe("present");
		expect(JSON.stringify(collectPlugins(deps({ [PRIMARY]: ENTRY })))).not.toContain(SECRET);
	});

	test(".agents fallback counts only while the primary holds no servers", () => {
		const fallback = { [FALLBACK]: '{"mcpServers":{"substrate-mcp":{"type":"http"}}}' };
		expect(zcodeRow(fallback)).toBe("present");
		expect(zcodeRow({ [PRIMARY]: '{"mcp":{"servers":{}}}', ...fallback })).toBe("present");
		expect(zcodeRow({ [PRIMARY]: '{"mcp":{"servers":{"other":{"type":"http"}}}}', ...fallback })).toBe("absent");
		expect(zcodeRow({ [PRIMARY]: ENTRY, ...fallback })).toBe("present");
		expect(zcodeRow({})).toBe("absent");
	});

	test("wrong-shape mentions read honestly: absent, never present", () => {
		expect(zcodeRow({ [PRIMARY]: '{"mcpServers":{"substrate":{"url":"x"}}}' })).toBe("absent");
		expect(zcodeRow({ [PRIMARY]: '{"plugins":{"enabledPlugins":{"substrate-thing":true}}}' })).toBe("absent");
		expect(zcodeRow({ [PRIMARY]: '{"mcp":{"servers":{"substrate-mcp":null}}}' })).toBe("absent");
	});

	test("an unreadable primary reads unknown and never consults the fallback", () => {
		const fs = fakeFs({ [FALLBACK]: '{"mcpServers":{"substrate-mcp":{}}}' });
		const d = deps({});
		d.fs = { ...fs, read: () => null, exists: (path) => path === PRIMARY || fs.exists(path) };
		const rows = collectPlugins(d);
		expect(rows.find((r) => r.surface === "zcode")?.mcp_entry).toBe("unknown");
		expect(zcodeRow({ [PRIMARY]: "{not json", [FALLBACK]: '{"mcpServers":{"substrate-mcp":{}}}' })).toBe("unknown");
	});

	test("co-installed hook block alongside the projector entry still reads present", () => {
		// The operator merges the printed `hook-config zcode` block (shape pinned
		// by hook-config.test.ts) under `hooks` in the same user-scope file the
		// projector wrote. The probe must keep reading the mcp entry as present.
		const combined = JSON.stringify({
			mcp: { servers: { "substrate-mcp": { type: "http", url: "http://127.0.0.1:7410/mcp" } } },
			hooks: {
				enabled: true,
				events: {
					Stop: [{ hooks: [{ type: "command", command: "substrate session hook turn" }] }],
					SessionStart: [{ hooks: [{ type: "command", command: "substrate session hook baseline" }] }],
					UserPromptSubmit: [{ hooks: [{ type: "command", command: "substrate session hook context" }] }],
				},
			},
		});
		expect(zcodeRow({ [PRIMARY]: combined })).toBe("present");
		const parsed = JSON.parse(combined) as { mcp: unknown; hooks: { enabled: boolean; events: Record<string, unknown> } };
		expect(parsed.hooks.enabled).toBe(true);
		expect(Object.keys(parsed.hooks.events).sort()).toEqual(["SessionStart", "Stop", "UserPromptSubmit"]);
		expect(JSON.stringify(collectPlugins(deps({ [PRIMARY]: combined })))).not.toContain(SECRET);
	});
});
