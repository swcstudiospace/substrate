import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readWorkDriftState, workDriftStatePath, writeWorkDriftState } from "./work-drift-state.ts";
import type { WorkItemMemory } from "./work-drift.ts";

const held = (steeredAtMs: number | null): WorkItemMemory => ({ state: "steered", since: "2026-01-01T00:00:00.000Z", steeredAtMs });

let dir: string;
let path: string;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "work-drift-"));
	path = join(dir, "work-drift.json");
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("work drift state", () => {
	test("the file sits beside the SLO checkpoint, and there is none without one", () => {
		expect(workDriftStatePath(join(dir, "slo.json"))).toBe(path);
		expect(workDriftStatePath(null)).toBeNull();
	});

	test("a round trip keeps only recently steered entries and leaves no .part file", async () => {
		await writeWorkDriftState(
			path,
			[
				["recent", held(900)],
				["expired", held(0)],
				["never", held(null)],
			],
			1000,
			1000,
		);
		expect([...(await readWorkDriftState(path))]).toEqual([["recent", held(900)]]);
		expect(await readdir(dir)).toEqual(["work-drift.json"]);
	});

	test("a missing file reads empty", async () => {
		expect((await readWorkDriftState(path)).size).toBe(0);
	});

	test.each([
		["bad JSON", "{"],
		["wrong version", JSON.stringify({ version: 2, items: [] })],
		["malformed item", JSON.stringify({ version: 1, items: [["k", { state: "steered", since: "x", steeredAtMs: null }]] })],
	])("%s rejects", async (_name, text) => {
		await writeFile(path, text);
		await expect(readWorkDriftState(path)).rejects.toThrow();
	});
});
