#!/usr/bin/env bun
/**
 * Off-box backup unit tests (Phase 96 Wave 2).
 *
 * Pure functions only: key-file refusal, seal round-trip, blob-name
 * parsing, 7-daily + 4-weekly retention, SSH argv shape, staged-unit
 * content. No network, no owner key paths (key tests use temp files),
 * no Postgres. The live transport is proven by the supervised real drill
 * recorded in `docs/runbooks/backup-restore.md`, not by this file.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
	BACKUP_KEY_FILE_ENV,
	NEVER_TOUCH_OWNER_PATHS,
	OFFBOX_HOST,
	OFFBOX_PORT,
	OFFBOX_REMOTE_DIR,
	OFFBOX_SERVICE_TEXT,
	OFFBOX_TIMER_TEXT,
	blobName,
	blobTime,
	loadOwnerKey,
	planRetention,
	scpPutArgs,
	sealFile,
	sshBaseArgs,
	sshTarget,
	unsealFile,
} from "./offbox-backup.ts";

describe("owner key loading", () => {
	test("refuses a missing env var by name, without key bytes", () => {
		let message = "";
		try {
			loadOwnerKey({});
		} catch (error) {
			message = (error as Error).message;
		}
		expect(message).toContain(BACKUP_KEY_FILE_ENV);
		expect(message.length).toBeLessThan(200);
	});

	test("refuses an unreadable file and a wrong-size file", () => {
		expect(() => loadOwnerKey({ [BACKUP_KEY_FILE_ENV]: "/nonexistent/p96-key" })).toThrow();
		const dir = mkdtempSync(join(tmpdir(), "offbox-key-"));
		try {
			const short = join(dir, "short");
			writeFileSync(short, randomBytes(16));
			expect(() => loadOwnerKey({ [BACKUP_KEY_FILE_ENV]: short })).toThrow();
			const good = join(dir, "good");
			writeFileSync(good, randomBytes(32));
			expect(loadOwnerKey({ [BACKUP_KEY_FILE_ENV]: good }).material.length).toBe(32);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("never-touch list names no key material, only paths", () => {
		expect(NEVER_TOUCH_OWNER_PATHS.length).toBeGreaterThan(0);
		for (const entry of NEVER_TOUCH_OWNER_PATHS) expect(entry).toMatch(/^[\w.$/~-]+$/);
	});
});

describe("seal envelope", () => {
	test("seal removes plaintext, unseal reproduces bytes, wrong key throws", () => {
		const dir = mkdtempSync(join(tmpdir(), "offbox-seal-"));
		try {
			const plain = join(dir, "snap.tar.gz");
			writeFileSync(plain, "drill-bytes\n");
			const key = { material: randomBytes(32) };
			const enc = sealFile(plain, key);
			expect(enc).toBe(`${plain}.enc`);
			expect(() => readFileSync(plain)).toThrow();
			expect(unsealFile(enc, key)).toBe(plain);
			expect(readFileSync(plain, "utf8")).toBe("drill-bytes\n");
			const enc2 = sealFile(plain, key);
			expect(() => unsealFile(enc2, { material: randomBytes(32) })).toThrow();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("unseal refuses non-.enc paths", () => {
		expect(() => unsealFile("/tmp/x.tar.gz", { material: randomBytes(32) })).toThrow();
	});
});

describe("retention", () => {
	const day = 24 * 3600 * 1000;
	const now = Date.parse("2026-11-30T12:00:00Z");
	const blobAt = (ms: number): string => blobName(new Date(ms).toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "").replace("-", "").replace("-", ""));

	test("blob names round-trip through blobTime; foreign names are NaN", () => {
		const name = "index-20261130T031602Z.tar.gz.enc";
		expect(new Date(blobTime(name)).toISOString()).toBe("2026-11-30T03:16:02.000Z");
		expect(blobTime("index-20261130T031602Z.tar.gz")).toBeNaN();
		expect(blobTime("random.enc")).toBeNaN();
		expect(blobAt(now - day)).toBe("index-20261129T120000Z.tar.gz.enc");
	});

	test("7 daily kept, older weekly kept per-week, rest deleted oldest-first", () => {
		const names: string[] = [];
		for (let d = 0; d < 45; d++) names.push(blobAt(now - d * day));
		names.push("foreign-not-ours.enc");
		const plan = planRetention(names, now);
		expect(plan.keep).toContain("foreign-not-ours.enc");
		for (let d = 0; d < 7; d++) expect(plan.keep).toContain(blobAt(now - d * day));
		const deletedTimes = plan.deleteOldestFirst.map(blobTime);
		expect(deletedTimes).toEqual([...deletedTimes].sort((a, b) => a - b));
		const weeklyKept = plan.keep.filter((n) => blobTime(n) < now - 7 * day && n !== "foreign-not-ours.enc");
		expect(weeklyKept.length).toBeLessThanOrEqual(4);
		expect(plan.keep.length + plan.deleteOldestFirst.length).toBe(names.length);
	});

	test("newest per day wins when a day has two blobs", () => {
		const names = ["index-20261129T010000Z.tar.gz.enc", "index-20261129T230000Z.tar.gz.enc"];
		const plan = planRetention(names, now);
		expect(plan.keep).toEqual(["index-20261129T230000Z.tar.gz.enc"]);
		expect(plan.deleteOldestFirst).toEqual(["index-20261129T010000Z.tar.gz.enc"]);
	});
});

describe("transport shape", () => {
	test("ssh is batch-mode, pinned host key, no passwords", () => {
		const args = sshBaseArgs();
		expect(args).toContain("BatchMode=yes");
		expect(args).toContain("StrictHostKeyChecking=yes");
		expect(args).toContain("PasswordAuthentication=no");
		expect(args.join(" ")).not.toContain("StrictHostKeyChecking=no");
		expect(sshTarget()).toBe(`${"root"}@${OFFBOX_HOST}`);
		expect(OFFBOX_PORT).toBe(22);
		const put = scpPutArgs("/tmp/x.enc");
		expect(put[0]).toBe("-P");
		expect(put[put.length - 1]).toBe(`root@${OFFBOX_HOST}:${OFFBOX_REMOTE_DIR}/`);
	});

	test("staged units are disabled-by-default and name the owner enable step inputs", () => {
		expect(OFFBOX_SERVICE_TEXT).toContain("DISABLED");
		expect(OFFBOX_SERVICE_TEXT).toContain(BACKUP_KEY_FILE_ENV);
		expect(OFFBOX_SERVICE_TEXT).toContain(OFFBOX_HOST);
		expect(OFFBOX_TIMER_TEXT).toContain("04:15:00 UTC");
		expect(OFFBOX_TIMER_TEXT).toContain("substrate-offbox-backup.service");
	});
});
