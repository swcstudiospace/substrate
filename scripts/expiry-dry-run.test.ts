import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expiryDryRun } from "./expiry-dry-run.ts";

const NOW = Date.parse("2026-12-28T00:00:00.000Z");

describe("expiry dry run (XFD-89)", () => {
	test("deletes nothing, and ledger days are blocked without a verified archive", () => {
		const dir = mkdtempSync(join(tmpdir(), "expiry-"));
		try {
			// A manifest that does not verify is no archive.
			writeFileSync(join(dir, "manifest-2026-01-01.json"), "{}");
			const run = expiryDryRun({ archiveDir: dir, from: null, now: NOW });
			const ledger = run.rows.filter((row) => row.plane === "greptime");
			expect(ledger[0]?.id).toBe("2026-01-01");
			expect(new Set(ledger.map((row) => row.gateState))).toEqual(new Set(["blocked-archive-gate"]));
			expect(run.rows.every((row) => row.deletes === false)).toBe(true);
			expect(run.rows.map((row) => row.plane)).toContain("r2");
			expect(run.rows.map((row) => row.plane)).toContain("iceberg");
			expect(readdirSync(dir)).toEqual(["manifest-2026-01-01.json"]);
			expect(readFileSync(join(dir, "manifest-2026-01-01.json"), "utf8")).toBe("{}");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("with no archive directory at all, the newest expiring day is still listed as blocked", () => {
		const ledger = expiryDryRun({ archiveDir: null, from: null, now: NOW }).rows.filter((row) => row.plane === "greptime");
		expect(ledger.map((row) => row.gateState)).toEqual(["blocked-archive-gate"]);
	});
});
