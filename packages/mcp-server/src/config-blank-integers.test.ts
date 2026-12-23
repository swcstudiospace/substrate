/** A variable set to blank reads as unset: a blank port must not bind a random one, and a blank TTL must not clamp to the floor. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";

describe("blank integer settings", () => {
	test("a blank SUBSTRATE_PORT keeps the default port and a padded one parses", () => {
		for (const blank of ["", "   "]) expect(loadConfig({ SUBSTRATE_PORT: blank }).port).toBe(7410);
		expect(loadConfig({ SUBSTRATE_PORT: " 8123 " }).port).toBe(8123);
	});

	test("a non-numeric SUBSTRATE_PORT keeps the default port instead of passing NaN through", () => {
		for (const invalid of ["abc", "7410x", "-1"]) expect(loadConfig({ SUBSTRATE_PORT: invalid }).port).toBe(7410);
	});

	test("an out-of-range SUBSTRATE_PORT keeps the default port instead of failing at listen", () => {
		for (const invalid of ["65536", "99999"]) expect(loadConfig({ SUBSTRATE_PORT: invalid }).port).toBe(7410);
		expect(loadConfig({ SUBSTRATE_PORT: "65535" }).port).toBe(65535);
	});

	test("a blank SUBSTRATE_LEASE_TTL_SECONDS keeps the default TTL", () => {
		const unset = loadConfig({}).leaseTtlSeconds;
		expect(loadConfig({ SUBSTRATE_LEASE_TTL_SECONDS: " " }).leaseTtlSeconds).toBe(unset);
	});
});
