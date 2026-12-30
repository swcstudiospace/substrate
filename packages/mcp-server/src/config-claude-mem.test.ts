/**
 * The claude-mem plane's place in `loadConfig`: the mode flag
 * `SUBSTRATE_CLAUDE_MEM` and the connection settings resolve to a
 * `claudeMem` section that is NOT_CONFIGURED (null connection) unless an
 * engaged mode meets a credential — fail-closed, mirroring Hindsight's
 * null-config pattern. Env NAMES only are exercised here; no credential
 * value is ever asserted on or printed.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";

describe("loadConfig claudeMem", () => {
	test("unset is off and NOT_CONFIGURED", () => {
		const config = loadConfig({});
		expect(config.claudeMem.mode).toBe("off");
		expect(config.claudeMem.config).toBeNull();
	});

	test("an engaged mode without a credential stays NOT_CONFIGURED", () => {
		const config = loadConfig({ SUBSTRATE_CLAUDE_MEM: "shadow" });
		expect(config.claudeMem.mode).toBe("shadow");
		expect(config.claudeMem.config).toBeNull();
	});

	test("an engaged mode with a credential configures the hosted endpoint by default", () => {
		const config = loadConfig({ SUBSTRATE_CLAUDE_MEM: "enforce", CLAUDE_MEM_ACCESS_TOKEN: "t" });
		expect(config.claudeMem.mode).toBe("enforce");
		expect(config.claudeMem.config?.url).toBe("https://cmem.ai/api/mcp");
		expect(config.claudeMem.config?.mode).toBe("enforce");
	});

	test("a garbage mode parses to off, exactly like SUBSTRATE_LESSONS", () => {
		const config = loadConfig({ SUBSTRATE_CLAUDE_MEM: "banana", CLAUDE_MEM_ACCESS_TOKEN: "t" });
		expect(config.claudeMem.mode).toBe("off");
		expect(config.claudeMem.config).toBeNull();
	});
});

describe("loadConfig claudeMem withheld mapping (W4.4)", () => {
	test("unset parses to an empty mapping", () => {
		const config = loadConfig({});
		expect(config.claudeMem.withheld.ok).toBe(true);
		if (config.claudeMem.withheld.ok) expect(config.claudeMem.withheld.value.size).toBe(0);
	});

	test("a JSON array of provider ids is carried as the withholding set", () => {
		const config = loadConfig({ CLAUDE_MEM_WITHHELD_IDS: '["obs-1", "obs-2"]' });
		expect(config.claudeMem.withheld.ok).toBe(true);
		if (config.claudeMem.withheld.ok) expect([...config.claudeMem.withheld.value].sort()).toEqual(["obs-1", "obs-2"]);
	});

	test("a malformed mapping is a carried failure, not a silent empty set", () => {
		const config = loadConfig({ CLAUDE_MEM_WITHHELD_IDS: "obs-1, obs-2" });
		expect(config.claudeMem.withheld.ok).toBe(false);
	});
});
