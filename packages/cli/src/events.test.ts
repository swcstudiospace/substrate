import { describe, expect, test } from "bun:test";
import { EVENTS_USAGE, runEvents } from "./events.ts";

describe("substrate events", () => {
	test("replay passes its arguments through and propagates the exit code", () => {
		const seen: string[][] = [];
		const code = runEvents(["replay", "--from", "1", "--to", "9", "--dry-run"], { err: () => {}, spawnReplay: (args) => {
			seen.push(args);
			return 0;
		} });
		expect(code).toBe(0);
		expect(seen).toEqual([["--from", "1", "--to", "9", "--dry-run"]]);
		expect(runEvents(["replay"], { err: () => {}, spawnReplay: () => 2 })).toBe(2);
	});

	test("an unknown flag or a non-decimal range value prints usage here and never spawns", () => {
		const err: string[] = [];
		let spawned = false;
		expect(runEvents(["replay", "--from", "1", "--to", "2", "--execute"], { err: (text) => err.push(text), spawnReplay: () => { spawned = true; return 0; } })).toBe(2);
		expect(runEvents(["replay", "--from", "0x10", "--to", "2"], { err: (text) => err.push(text), spawnReplay: () => { spawned = true; return 0; } })).toBe(2);
		expect(spawned).toBe(false);
		expect(err.join("")).toBe(EVENTS_USAGE + EVENTS_USAGE);
	});

	test("a zero sequence number prints usage here and never spawns", () => {
		const err: string[] = [];
		let spawned = false;
		expect(runEvents(["replay", "--from", "0", "--to", "2"], { err: (text) => err.push(text), spawnReplay: () => { spawned = true; return 0; } })).toBe(2);
		expect(runEvents(["replay", "--from", "1", "--to", "0"], { err: (text) => err.push(text), spawnReplay: () => { spawned = true; return 0; } })).toBe(2);
		expect(spawned).toBe(false);
		expect(err.join("")).toBe(EVENTS_USAGE + EVENTS_USAGE);
	});

	test("a missing or inverted range prints usage here and never spawns (F-5)", () => {
		let spawned = false;
		const run = (args: string[]) => runEvents(args, { err: () => {}, spawnReplay: () => { spawned = true; return 0; } });
		expect(run(["replay"])).toBe(2);
		expect(run(["replay", "--from", "5"])).toBe(2);
		expect(run(["replay", "--to", "5"])).toBe(2);
		expect(run(["replay", "--from", "5", "--to", "1"])).toBe(2);
		expect(spawned).toBe(false);
	});

	test("a repeated --from or --to flag prints usage and never spawns", () => {
		let spawned = false;
		const run = (args: string[]) => runEvents(args, { err: () => {}, spawnReplay: () => { spawned = true; return 0; } });
		expect(run(["replay", "--from", "1", "--from", "2", "--to", "9"])).toBe(2);
		expect(run(["replay", "--from", "1", "--to", "9", "--to", "10"])).toBe(2);
		expect(spawned).toBe(false);
	});

	test("any other subcommand prints usage and exits 2", () => {
		const err: string[] = [];
		expect(runEvents(["publish"], { err: (text) => err.push(text), spawnReplay: () => 0 })).toBe(2);
		expect(err.join("")).toBe(EVENTS_USAGE);
	});
});
