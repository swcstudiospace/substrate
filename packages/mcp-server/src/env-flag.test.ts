import { describe, expect, test } from "bun:test";
import { envFlag } from "./env-flag.ts";

describe("envFlag", () => {
	test("every on spelling is on, whatever its case and surrounding whitespace", () => {
		for (const raw of ["1", "true", "yes", "on", "TRUE", " Yes ", "\tON\n"]) expect({ raw, on: envFlag(raw) }).toEqual({ raw, on: true });
	});

	test("unset, off spellings and near misses are off", () => {
		for (const raw of [undefined, "", "  ", "0", "false", "no", "off", "onn", "11", "true!", "o n"]) expect({ raw, on: envFlag(raw) }).toEqual({ raw, on: false });
	});
});
