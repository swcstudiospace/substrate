import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import pinsJson from "../tools/anda-contract/pins.json";
import { type AndaPins, parseArgs, planCommands, validatePins } from "./anda-setup.ts";

/** The checked-in pin manifest, narrowed once for the plan tests. */
function realPins(): AndaPins {
	const pins = validatePins(pinsJson);
	if (typeof pins === "string") throw new Error(`checked-in pins.json must validate: ${pins}`);
	return pins;
}

/** A mutable deep clone of pins.json for rejection tests: one field corrupted, everything else intact. */
function mutatedPins(mutate: (pins: Record<string, Record<string, unknown>>) => void): Record<string, Record<string, unknown>> {
	const pins = structuredClone(pinsJson) as unknown as Record<string, Record<string, unknown>>;
	mutate(pins);
	return pins;
}

describe("parseArgs", () => {
	test("defaults to check mode under ~/.cache/substrate-anda", () => {
		expect(parseArgs([])).toEqual({ mode: "check", dir: join(homedir(), ".cache", "substrate-anda") });
	});

	test("--build and --dir set mode and directory, expanding ~ against the home directory", () => {
		expect(parseArgs(["--build", "--dir", "~/anda"])).toEqual({ mode: "build", dir: join(homedir(), "anda") });
		expect(parseArgs(["--dir", "/tmp/anda", "--check"])).toEqual({ mode: "check", dir: "/tmp/anda" });
	});

	test("an unknown flag or a value-less --dir is a refusal string", () => {
		expect(parseArgs(["--frobnicate"])).toBe("unknown argument --frobnicate");
		expect(parseArgs(["--dir"])).toBe("--dir needs a directory path");
		expect(parseArgs(["--dir", "--build"])).toBe("--dir needs a directory path");
	});
});

describe("validatePins", () => {
	test("accepts the checked-in pins.json", () => {
		const pins = realPins();
		expect(pins.andaBrain.commit).toBe("75a71f902c957b1831aa115a2a7349ba3867fb79");
		expect(pins.andaDb.commit).toBe("27d4e16bc13471380c9ac9d7a1a35c40920c486f");
		expect(pins.rustToolchain).toBe("1.98.1");
	});

	test("rejects a short commit sha", () => {
		const pins = mutatedPins((p) => {
			const brain = p.andaBrain;
			if (brain === undefined) throw new Error("fixture pins must carry andaBrain");
			brain.commit = "75a71f90";
		});
		expect(validatePins(pins)).toBeString();
	});

	test("rejects a non-https repo", () => {
		const pins = mutatedPins((p) => {
			const db = p.andaDb;
			if (db === undefined) throw new Error("fixture pins must carry andaDb");
			db.repo = "http://github.com/ldclabs/anda-db";
		});
		expect(validatePins(pins)).toBeString();
	});

	test("rejects an empty feature list", () => {
		const pins = mutatedPins((p) => {
			const brain = p.andaBrain;
			if (brain === undefined) throw new Error("fixture pins must carry andaBrain");
			brain.features = [];
		});
		expect(validatePins(pins)).toBeString();
	});

	test("rejects a non-object manifest", () => {
		expect(validatePins(null)).toBe("pins must be a JSON object");
		expect(validatePins("pins")).toBe("pins must be a JSON object");
	});
});

describe("planCommands", () => {
	test("plans clone, detached checkout at the exact pins, the brain build, and nexus discovery", () => {
		const pins = realPins();
		const brainDir = join("/cache", "anda-brain-75a71f90");
		const dbDir = join("/cache", "anda-db-27d4e16b");
		expect(planCommands(pins, "/cache")).toEqual([
			["git", "clone", "https://github.com/ldclabs/anda-brain", brainDir],
			["git", "-C", brainDir, "checkout", "--detach", "75a71f902c957b1831aa115a2a7349ba3867fb79"],
			["git", "clone", "https://github.com/ldclabs/anda-db", dbDir],
			["git", "-C", dbDir, "checkout", "--detach", "27d4e16bc13471380c9ac9d7a1a35c40920c486f"],
			["cargo", "build", "--manifest-path", join(brainDir, "Cargo.toml"), "-p", "anda_brain", "--release", "--features", "mcp,wiki"],
			["cargo", "metadata", "--manifest-path", join(dbDir, "Cargo.toml"), "--format-version", "1"],
		]);
	});
});
