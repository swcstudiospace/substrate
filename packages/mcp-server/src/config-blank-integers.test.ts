/** Legacy Number() forms for port/TTL stay accepted; blank port is the ephemeral bind it always was. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { ConfigError } from "./config-error.ts";
import { MIN_LEASE_TTL_SECONDS } from "./lease.ts";

describe("legacy numeric settings", () => {
	test("a blank SUBSTRATE_PORT is the ephemeral bind (Number('')===0), unset is 7410, a padded one parses", () => {
		for (const blank of ["", "   "]) expect(loadConfig({ SUBSTRATE_PORT: blank }).port).toBe(0);
		expect(loadConfig({}).port).toBe(7410);
		expect(loadConfig({ SUBSTRATE_PORT: " 8123 " }).port).toBe(8123);
	});

	test("hex/exponent/fractional ports parse as Number() did; non-numeric and negative refuse boot", () => {
		expect(loadConfig({ SUBSTRATE_PORT: "1e3" }).port).toBe(1000);
		expect(loadConfig({ SUBSTRATE_PORT: "0x10" }).port).toBe(16);
		expect(loadConfig({ SUBSTRATE_PORT: "90.7" }).port).toBe(90);
		for (const invalid of ["abc", "7410x", "-1"]) expect(() => loadConfig({ SUBSTRATE_PORT: invalid })).toThrow(ConfigError);
	});

	test("an out-of-range SUBSTRATE_PORT refuses boot", () => {
		for (const invalid of ["65536", "99999"]) expect(() => loadConfig({ SUBSTRATE_PORT: invalid })).toThrow(ConfigError);
		expect(loadConfig({ SUBSTRATE_PORT: "65535" }).port).toBe(65535);
	});

	test("legacy TTL forms parse and truncate; blank keeps the default, a typo refuses boot", () => {
		const unset = loadConfig({}).leaseTtlSeconds;
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: " " }).leaseTtlSeconds).toBe(unset);
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: "90.7" }).leaseTtlSeconds).toBe(90);
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: "1e3" }).leaseTtlSeconds).toBe(1000);
		// 0x10 = 16 s, clamped to the floor by normalizeTtlSeconds rather than refused.
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: "0x10" }).leaseTtlSeconds).toBe(MIN_LEASE_TTL_SECONDS);
		for (const invalid of ["12x", "-5"]) expect(() => loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: invalid })).toThrow(ConfigError);
	});

	test("SUBSTRATE_LEASE_TTL_SECONDS=0 clamps to the minimum TTL, and SUBSTRATE_PORT=0 stays the deliberate ephemeral bind", () => {
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: "0" }).leaseTtlSeconds).toBe(MIN_LEASE_TTL_SECONDS);
		expect(loadConfig({ SUBSTRATE_PORT: "0" }).port).toBe(0);
	});
});
