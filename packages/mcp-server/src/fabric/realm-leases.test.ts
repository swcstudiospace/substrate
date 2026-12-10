import { describe, expect, test } from "bun:test";
import { parseRealmLeaseHints, REALM_LEASE_HINT_CAP } from "./realm-leases.ts";

const NOW = Date.parse("2026-12-10T00:00:00.000Z");

describe("parseRealmLeaseHints", () => {
	test("valid hints in both expiry formats count held and expired against nowMs", () => {
		const raw = {
			leases: [
				{ holder: "realm-a", expires_at: "2026-12-10T01:00:00.000Z" },
				{ holder: "realm-b", expires_at: NOW - 1 },
				{ holder: "realm-c", expires_at: NOW },
			],
		};
		expect(parseRealmLeaseHints(raw, NOW)).toEqual({ held: 3, expired: 2 });
	});

	test("an expiry exactly at nowMs is expired, one ms later is held", () => {
		expect(parseRealmLeaseHints({ leases: [{ holder: "a", expires_at: NOW }] }, NOW)).toEqual({ held: 1, expired: 1 });
		expect(parseRealmLeaseHints({ leases: [{ holder: "a", expires_at: NOW + 1 }] }, NOW)).toEqual({ held: 1, expired: 0 });
	});

	test("an empty lease list parses as nothing held", () => {
		expect(parseRealmLeaseHints({ leases: [] }, NOW)).toEqual({ held: 0, expired: 0 });
	});

	test("duplicate holders count once and the last entry wins", () => {
		const raw = {
			leases: [
				{ holder: "realm-a", expires_at: NOW - 1000 },
				{ holder: "realm-a", expires_at: NOW + 1000 },
			],
		};
		expect(parseRealmLeaseHints(raw, NOW)).toEqual({ held: 1, expired: 0 });
		const flipped = {
			leases: [
				{ holder: "realm-a", expires_at: NOW + 1000 },
				{ holder: "realm-a", expires_at: NOW - 1000 },
			],
		};
		expect(parseRealmLeaseHints(flipped, NOW)).toEqual({ held: 1, expired: 1 });
	});

	test("only the first 1000 entries are read", () => {
		const leases = Array.from({ length: REALM_LEASE_HINT_CAP + 50 }, (_, i) => ({ holder: `realm-${i}`, expires_at: NOW - 1 }));
		expect(parseRealmLeaseHints({ leases }, NOW)).toEqual({ held: REALM_LEASE_HINT_CAP, expired: REALM_LEASE_HINT_CAP });
	});

	test("absent or non-object input is null", () => {
		expect(parseRealmLeaseHints(null, NOW)).toBeNull();
		expect(parseRealmLeaseHints(undefined, NOW)).toBeNull();
		expect(parseRealmLeaseHints("leases.json", NOW)).toBeNull();
		expect(parseRealmLeaseHints(42, NOW)).toBeNull();
	});

	test("a missing or non-array leases field is null", () => {
		expect(parseRealmLeaseHints({}, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: null }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: {} }, NOW)).toBeNull();
	});

	test("a malformed entry anywhere in the read window is null", () => {
		expect(parseRealmLeaseHints({ leases: [null] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: 7, expires_at: NOW }] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: "a" }] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: "a", expires_at: "not-a-date" }] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: "a", expires_at: Number.NaN }] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: "a", expires_at: Number.POSITIVE_INFINITY }] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: "a", expires_at: true }] }, NOW)).toBeNull();
		expect(parseRealmLeaseHints({ leases: [{ holder: "ok", expires_at: NOW }, { holder: "bad", expires_at: {} }] }, NOW)).toBeNull();
	});

	test("malformed entries beyond the cap are never read", () => {
		const leases: unknown[] = Array.from({ length: REALM_LEASE_HINT_CAP }, (_, i) => ({ holder: `realm-${i}`, expires_at: NOW + 1 }));
		leases.push({ holder: "bad", expires_at: {} });
		expect(parseRealmLeaseHints({ leases }, NOW)).toEqual({ held: REALM_LEASE_HINT_CAP, expired: 0 });
	});
});