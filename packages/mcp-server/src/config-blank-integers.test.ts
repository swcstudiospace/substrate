/** A variable set to blank reads as unset: a blank port must not bind a random one, and a blank TTL must not clamp to the floor. */
import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig } from "./config.ts";
import { MIN_LEASE_TTL_SECONDS } from "./lease.ts";

describe("blank integer settings", () => {
	test("a blank SUBSTRATE_PORT keeps the default port and a padded one parses", () => {
		for (const blank of ["", "   "]) expect(loadConfig({ SUBSTRATE_PORT: blank }).port).toBe(7410);
		expect(loadConfig({ SUBSTRATE_PORT: " 8123 " }).port).toBe(8123);
	});

	test("a non-numeric SUBSTRATE_PORT refuses boot instead of silently binding the default", () => {
		for (const invalid of ["abc", "7410x", "-1", "0x10", "1e3"]) expect(() => loadConfig({ SUBSTRATE_PORT: invalid })).toThrow(ConfigError);
	});

	test("an out-of-range SUBSTRATE_PORT refuses boot", () => {
		for (const invalid of ["65536", "99999"]) expect(() => loadConfig({ SUBSTRATE_PORT: invalid })).toThrow(ConfigError);
		expect(loadConfig({ SUBSTRATE_PORT: "65535" }).port).toBe(65535);
	});

	test("a blank SUBSTRATE_LEASE_TTL_SECONDS keeps the default TTL, a typo refuses boot", () => {
		const unset = loadConfig({}).leaseTtlSeconds;
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: " " }).leaseTtlSeconds).toBe(unset);
		for (const invalid of ["12x", "1e3", "0x10", "-5", "90.7"]) expect(() => loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: invalid })).toThrow(ConfigError);
	});

	// Pins the pre-wholeNumberOrRefuse semantics: "0" still goes through normalizeTtlSeconds and clamps to the 30 s floor, it does not silently become an instant-expiry lease. Negative/fractional values refuse boot above (stricter than the old Number()+trunc path, and visible, not silent).
	test("SUBSTRATE_LEASE_TTL_SECONDS=0 clamps to the minimum TTL, and SUBSTRATE_PORT=0 stays the deliberate ephemeral bind", () => {
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: "0" }).leaseTtlSeconds).toBe(MIN_LEASE_TTL_SECONDS);
		expect(loadConfig({ SUBSTRATE_PORT: "0" }).port).toBe(0);
	});
});
