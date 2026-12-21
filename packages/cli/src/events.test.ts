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

	test("any other subcommand prints usage and exits 2", () => {
		const err: string[] = [];
		expect(runEvents(["publish"], { err: (text) => err.push(text), spawnReplay: () => 0 })).toBe(2);
		expect(err.join("")).toBe(EVENTS_USAGE);
	});
});
