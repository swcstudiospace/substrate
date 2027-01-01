import { describe, expect, test } from "bun:test";
import { PlaneConfigError } from "./plane-kit.ts";
import { anyExtraPlane, loadExtraPlaneSettings } from "./plane-settings.ts";

describe("loadExtraPlaneSettings", () => {
	test("an empty environment is every plane off and every toggle off", () => {
		const s = loadExtraPlaneSettings({});
		expect([s.qdrant.mode, s.redpanda.mode, s.clickhouse.mode]).toEqual(["off", "off", "off"]);
		expect([s.vectorSync, s.cdcRelay, s.router]).toEqual([false, false, false]);
		expect(anyExtraPlane(s)).toBe(false);
	});
	test("a plane that is not off needs a valid URL and boot names only the variable", () => {
		expect(() => loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "shadow" })).toThrow("SUBSTRATE_QDRANT_URL");
		expect(() => loadExtraPlaneSettings({ SUBSTRATE_REDPANDA: "enforce", SUBSTRATE_REDPANDA_PROXY_URL: "http://rp.example:8082" })).toThrow(PlaneConfigError);
		expect(() => loadExtraPlaneSettings({ SUBSTRATE_CLICKHOUSE: "shadow", SUBSTRATE_CLICKHOUSE_URL: "http://ch.example:8123", SUBSTRATE_CLICKHOUSE_PASSWORD: "hunter2" })).toThrow(/SUBSTRATE_CLICKHOUSE_URL(?!.*hunter2)/);
	});
	test("a bad mode throws naming the flag; urls are ignored while off", () => {
		expect(() => loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "yes" })).toThrow("SUBSTRATE_QDRANT");
		expect(loadExtraPlaneSettings({ SUBSTRATE_QDRANT_URL: "garbage" }).qdrant.url).toBeNull();
	});
	test("valid settings parse, toggles are case-insensitive", () => {
		const s = loadExtraPlaneSettings({ SUBSTRATE_QDRANT: "shadow", SUBSTRATE_QDRANT_URL: "http://127.0.0.1:6333/", SUBSTRATE_QDRANT_API_KEY: " k ", SUBSTRATE_VECTOR_SYNC: " ON ", SUBSTRATE_CDC_RELAY: "enabled" });
		expect(s.qdrant).toEqual({ mode: "shadow", url: "http://127.0.0.1:6333", apiKey: "k" });
		expect(s.vectorSync).toBe(true);
		expect(s.cdcRelay).toBe(false);
		expect(anyExtraPlane(s)).toBe(true);
	});
});

test("the server's boot accepts a complete Iceberg setting and refuses a bad one by name, though it opens no catalog (XFD-12)", () => {
	expect(() => loadExtraPlaneSettings({ SUBSTRATE_ICEBERG: "off" })).not.toThrow();
	expect(() => loadExtraPlaneSettings({ SUBSTRATE_ICEBERG: "enforce", SUBSTRATE_ICEBERG_CATALOG_URL: "https://catalog.test/a/b" })).not.toThrow();
	for (const mode of ["shadow", "enforce", "yes"]) expect(() => loadExtraPlaneSettings({ SUBSTRATE_ICEBERG: mode })).toThrow("SUBSTRATE_ICEBERG");
});
