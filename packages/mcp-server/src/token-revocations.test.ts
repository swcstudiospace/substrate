import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { TokenRevocationStore, parseTokenRevocations, tokenDigest } from "./token-revocations.ts";

const dirs: string[] = [];
function tempStore(): { store: TokenRevocationStore; path: string } {
	const dir = mkdtempSync(join(tmpdir(), "token-revocations-"));
	dirs.push(dir);
	const path = join(dir, "revocations.json");
	return { store: new TokenRevocationStore(path, () => {}), path };
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("token revocations (FR-20.2)", () => {
	test("a missing file is an empty store and refuses nothing", () => {
		const { store } = tempStore();
		expect(store.isRefusedToken("a-token-that-is-long-enough")).toBe(false);
		expect(store.list()).toEqual([]);
	});

	test("an appended revocation refuses the token by digest and never stores the token", () => {
		const { store, path } = tempStore();
		const token = "a-token-that-is-long-enough";
		store.append({ digest: tokenDigest(token), surface: "muse", revoked_at: new Date().toISOString(), reason: "rotation" });
		expect(store.isRefusedToken(token)).toBe(true);
		expect(store.isRefusedToken("some-other-token-value")).toBe(false);
		expect(readFileSync(path, "utf8")).not.toContain(token);
	});

	test("a second store over the same file sees the revocation (the CLI writer path)", () => {
		const { store, path } = tempStore();
		const token = "a-token-that-is-long-enough";
		store.append({ digest: tokenDigest(token), surface: "omp", revoked_at: new Date().toISOString() });
		const other = new TokenRevocationStore(path, () => {});
		expect(other.isRefusedToken(token)).toBe(true);
	});

	test("a live store picks up a revocation written after it booted, with no restart", () => {
		const { store, path } = tempStore();
		const token = "a-token-that-is-long-enough";
		expect(store.isRefusedToken(token)).toBe(false);
		writeFileSync(path, JSON.stringify({ entries: [{ digest: tokenDigest(token), surface: "muse", revoked_at: new Date().toISOString() }] }));
		expect(store.isRefusedToken(token)).toBe(true);
	});

	test("an expiry entry refuses only once its time has passed", () => {
		const { store } = tempStore();
		const token = "a-token-that-is-long-enough";
		store.append({ digest: tokenDigest(token), surface: "muse", expires_at: "2999-01-01T00:00:00.000Z" });
		expect(store.isRefusedToken(token, new Date("2026-12-31T00:00:00.000Z"))).toBe(false);
		store.append({ digest: tokenDigest(token), surface: "muse", expires_at: "2020-01-01T00:00:00.000Z" });
		expect(store.isRefusedToken(token, new Date("2026-12-31T00:00:00.000Z"))).toBe(true);
	});

	test("a corrupt file refuses the boot parse", () => {
		expect(() => parseTokenRevocations("{not json", "/x/revocations.json")).toThrow("not valid JSON");
		expect(() => parseTokenRevocations(JSON.stringify({ entries: [{ digest: "nope", surface: "muse" }] }), "/x/revocations.json")).toThrow("no sha256 digest");
	});

	test("runtime corruption keeps the last good set and warns", () => {
		const warnings: string[] = [];
		const dir = mkdtempSync(join(tmpdir(), "token-revocations-"));
		dirs.push(dir);
		const path = join(dir, "revocations.json");
		const token = "a-token-that-is-long-enough";
		const store = new TokenRevocationStore(path, (message) => warnings.push(message));
		store.append({ digest: tokenDigest(token), surface: "muse", revoked_at: new Date().toISOString() });
		writeFileSync(path, "{corrupt");
		// Force a distinct mtime so the refresh notices the new file version.
		const later = new Date(Date.now() + 5000);
		require("node:fs").utimesSync(path, later, later);
		expect(store.isRefusedToken(token)).toBe(true);
		expect(warnings.length).toBe(1);
	});
});
