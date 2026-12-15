import { describe, expect, test } from "bun:test";
import { bootFabricDataplane, ConfigError, loadConfig, loadFabricDataplaneSettings } from "./config.ts";

describe("SUBSTRATE_NATS_URL at boot (AC-MF1 / AC-MF5)", () => {
	test("(a) SUBSTRATE_NATS off: boot never calls the start seam, so nothing dials", async () => {
		let starts = 0;
		const settings = loadFabricDataplaneSettings({ SUBSTRATE_NATS: "off", SUBSTRATE_NATS_URL: "nats://127.0.0.1:4222" });
		await bootFabricDataplane(settings, async () => {
			starts += 1;
		});
		expect(starts).toBe(0);
	});

	test("(a) SUBSTRATE_NATS unset: boot never calls the start seam, and needs no URL", async () => {
		let starts = 0;
		await bootFabricDataplane(loadFabricDataplaneSettings({}), async () => {
			starts += 1;
		});
		expect(starts).toBe(0);
	});

	test("(a) SUBSTRATE_NATS on: boot calls the start seam once, with the configured server", async () => {
		const seen: Array<string | null> = [];
		await bootFabricDataplane(loadFabricDataplaneSettings({ SUBSTRATE_NATS: "shadow", SUBSTRATE_NATS_URL: "nats://127.0.0.1:4222" }), async (servers) => {
			seen.push(servers);
		});
		expect(seen).toEqual(["nats://127.0.0.1:4222"]);
	});

	test("(b) SUBSTRATE_NATS on with SUBSTRATE_NATS_URL unset: a typed boot error that names only the variable", () => {
		let caught: unknown = null;
		try {
			loadConfig({ SUBSTRATE_NATS: "enforce" });
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(ConfigError);
		expect((caught as ConfigError).message).toContain("SUBSTRATE_NATS_URL");
	});

	test("(b) a URL that is not nats:// or tls:// refuses boot, and the message never echoes the value", () => {
		const secret = "http://user:hunter2@broker.example.com:4222";
		let caught: unknown = null;
		try {
			loadFabricDataplaneSettings({ SUBSTRATE_NATS: "shadow", SUBSTRATE_NATS_URL: secret });
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(ConfigError);
		expect((caught as ConfigError).message).toContain("SUBSTRATE_NATS_URL");
		expect((caught as ConfigError).message).not.toContain("hunter2");
		expect((caught as ConfigError).message).not.toContain("broker.example.com");
	});

	test("(b) an invalid URL is not refused while the mode is off", () => {
		expect(loadFabricDataplaneSettings({ SUBSTRATE_NATS: "off", SUBSTRATE_NATS_URL: "not a url" }).natsUrl).toBeNull();
	});

	test("a tls:// URL is accepted and kept trimmed", () => {
		expect(loadFabricDataplaneSettings({ SUBSTRATE_NATS: "enforce", SUBSTRATE_NATS_URL: "  tls://broker.example.com:4222 " }).natsUrl).toBe("tls://broker.example.com:4222");
	});

	test("a non-loopback nats:// URL is refused at boot while the mode is on (loopback-only plaintext, ADR 0021 Security)", () => {
		for (const url of ["nats://broker.example.com:4222", "nats://192.168.1.50:4222"]) {
			let caught: unknown = null;
			try {
				loadFabricDataplaneSettings({ SUBSTRATE_NATS: "shadow", SUBSTRATE_NATS_URL: url });
			} catch (error) {
				caught = error;
			}
			expect({ url, caught }).toMatchObject({ caught: expect.any(ConfigError) });
			expect((caught as ConfigError).message).toContain("SUBSTRATE_NATS_URL");
			expect((caught as ConfigError).message).not.toContain("broker.example.com");
		}
		for (const url of ["nats://127.0.0.1:4222", "nats://localhost:4222", "nats://[::1]:4222", "tls://broker.example.com:4222"]) {
			expect(loadFabricDataplaneSettings({ SUBSTRATE_NATS: "shadow", SUBSTRATE_NATS_URL: url }).natsUrl).toBe(url);
		}
	});
});
