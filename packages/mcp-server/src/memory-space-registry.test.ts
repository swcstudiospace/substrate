import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SURFACES } from "./types.ts";
import {
	bankForMappedSurface,
	canAccessSpace,
	derivedRegistry,
	describeMemorySpaces,
	driftReport,
	parseSpaceRegistry,
	readSpaceRegistry,
	spaceForBank,
	spaceRegistry,
	type SpaceRegistry,
} from "./memory-space-registry.ts";

const config = { bankPrefix: "sub-" };
const registryFile = JSON.parse(readFileSync(new URL("./memory-space-registry.json", import.meta.url), "utf8")) as unknown;

describe("XFD-74 bank->space registry + drift (report-only)", () => {
	test("the registry file matches the derived registry exactly (no drift)", () => {
		const parsed = parseSpaceRegistry(registryFile);
		expect(parsed).toEqual(derivedRegistry(SURFACES, config));
		const report = driftReport(parsed, SURFACES, config);
		expect(report.clean).toBe(true);
	});

	test("F-6: derivedRegistry dedups surfaces and derives no shared row for an empty deployment", () => {
		expect(derivedRegistry([], config)).toEqual({ version: 1, mappings: [] });
		expect(derivedRegistry(["omp", "omp"], config).mappings.map((row) => row.surface)).toEqual(["omp", "shared"]);
	});

	test("derivedRegistry never duplicates the shared row when surfaces include 'shared'", () => {
		const derived = derivedRegistry(SURFACES, config);
		expect(derivedRegistry([...SURFACES, "shared"], config)).toEqual(derived);
		expect(derived.mappings.filter((row) => row.surface === "shared")).toEqual([
			{ surface: "shared", bank: null, space: "sub-shared" },
		]);
	});

	test("drift lists unmapped banks/spaces and mismatched rows", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const tampered: SpaceRegistry = {
			version: 1,
			mappings: parsed.mappings.map((row) => (row.surface === "omp" ? { ...row, space: "sub-other" } : row)),
		};
		const report = driftReport(tampered, SURFACES, config, ["sub-omp", "sub-ghost-bank"], ["sub-omp", "sub-ghost-space", "sub-shared"]);
		expect(report.mismatched.map((row) => row.surface)).toEqual(["omp"]);
		expect(report.unmappedBanks).toEqual(["sub-ghost-bank"]);
		// Tampering omp's space also unmaps the observed sub-omp space.
		expect(report.unmappedSpaces).toEqual(["sub-omp", "sub-ghost-space"]);
		expect(report.clean).toBe(false);
	});

	test("F-2: duplicate identical rows are their own drift signal, never a false mismatch", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const omp = parsed.mappings.find((row) => row.surface === "omp") as (typeof parsed.mappings)[number];
		const dup = driftReport({ version: 1, mappings: [...parsed.mappings, omp] }, SURFACES, config);
		expect(dup.duplicateSurfaces).toEqual(["omp"]);
		expect(dup.mismatched).toEqual([]);
		expect(dup.clean).toBe(false);
		const conflicting = driftReport({ version: 1, mappings: [...parsed.mappings, { surface: "omp", bank: "sub-omp", space: "sub-other" }] }, SURFACES, config);
		expect(conflicting.duplicateSurfaces).toEqual(["omp"]);
		expect(conflicting.mismatched.map((row) => row.surface)).toEqual(["omp"]);
	});

	test("a surface missing from the registry is unmapped", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const shrunk: SpaceRegistry = { version: 1, mappings: parsed.mappings.filter((row) => row.surface !== "muse") };
		const report = driftReport(shrunk, SURFACES, config);
		expect(report.unmappedSurfaces).toContain("muse");
	});

	test("cross-scope access is default-deny: own space and shared only, unknown surface nothing", () => {
		const parsed = parseSpaceRegistry(registryFile);
		expect(canAccessSpace(parsed, "omp", "sub-omp")).toBe(true);
		expect(canAccessSpace(parsed, "omp", "sub-shared")).toBe(true);
		// The shared surface itself reaches only the shared space (its special row, spaceForSurface aside).
		expect(canAccessSpace(parsed, "shared", "sub-shared")).toBe(true);
		expect(canAccessSpace(parsed, "shared", "sub-omp")).toBe(false);
		expect(canAccessSpace(parsed, "omp", "sub-muse")).toBe(false);
		expect(canAccessSpace(parsed, "no-such-surface", "sub-shared")).toBe(false);
		expect(canAccessSpace(parsed, "omp", "sub-ghost")).toBe(false);
		// A tampered row whose space disagrees with spaceForSurface(surface) authorizes nothing, not even shared.
		const tampered: SpaceRegistry = {
			version: 1,
			mappings: parsed.mappings.map((row) => (row.surface === "omp" ? { ...row, space: "sub-shared" } : row)),
		};
		expect(canAccessSpace(tampered, "omp", "sub-shared")).toBe(false);
		expect(canAccessSpace(tampered, "omp", "sub-omp")).toBe(false);
	});

	test("shared access requires a validated shared row, not the SHARED_SPACE constant alone", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const missingShared: SpaceRegistry = { version: 1, mappings: parsed.mappings.filter((row) => row.surface !== "shared") };
		expect(canAccessSpace(missingShared, "omp", "sub-omp")).toBe(true);
		expect(canAccessSpace(missingShared, "omp", "sub-shared")).toBe(false);
		const tamperedShared: SpaceRegistry = {
			version: 1,
			mappings: parsed.mappings.map((row) => (row.surface === "shared" ? { ...row, bank: "sub-omp" } : row)),
		};
		expect(canAccessSpace(tamperedShared, "omp", "sub-shared")).toBe(false);
		const dupShared: SpaceRegistry = { version: 1, mappings: [...parsed.mappings, { surface: "shared", bank: null, space: "sub-shared" }] };
		expect(canAccessSpace(dupShared, "omp", "sub-shared")).toBe(false);
	});

	test("duplicate-bank rows are drift and read unmapped, never mapped/clean", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const dupBank: SpaceRegistry = { version: 1, mappings: [...parsed.mappings, { surface: "ghost", bank: "sub-ghost", space: "sub-ghost" }, { surface: "phantom", bank: "sub-ghost", space: "sub-phantom" }] };
		const report = driftReport(dupBank, SURFACES, config, ["sub-ghost"]);
		expect(report.duplicateBanks).toContain("sub-ghost");
		expect(report.unmappedBanks).toContain("sub-ghost");
		expect(report.clean).toBe(false);
		expect(spaceForBank(dupBank, "sub-ghost")).toBeNull();
	});

	test("duplicate rows for one surface and bank (conflicting spaces) are drift and read unmapped", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const dupSurface: SpaceRegistry = { version: 1, mappings: [...parsed.mappings, { surface: "omp", bank: "sub-omp", space: "sub-other" }] };
		const report = driftReport(dupSurface, SURFACES, config, ["sub-omp"]);
		expect(report.duplicateBanks).toContain("sub-omp");
		expect(report.unmappedBanks).toContain("sub-omp");
		expect(report.clean).toBe(false);
	});

	test("an unmapped bank maps to no space (deny)", () => {
		const parsed = parseSpaceRegistry(registryFile);
		expect(spaceForBank(parsed, "sub-omp")).toBe("sub-omp");
		expect(spaceForBank(parsed, "sub-ghost-bank")).toBeNull();
	});

	test("a swapped-bank registry maps neither bank nor surface (bank half is validated)", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const swapped: SpaceRegistry = {
			version: 1,
			mappings: parsed.mappings.map((row) =>
				row.surface === "omp" ? { ...row, bank: "sub-muse" } : row.surface === "muse" ? { ...row, bank: "sub-omp" } : row,
			),
		};
		expect(spaceForBank(swapped, "sub-muse")).toBeNull();
		expect(spaceForBank(swapped, "sub-omp")).toBeNull();
		expect(bankForMappedSurface(swapped, "omp")).toBeNull();
		expect(bankForMappedSurface(swapped, "muse")).toBeNull();
		expect(bankForMappedSurface(parsed, "omp")).toBe("sub-omp");
	});

	test("malformed registry input parses to an empty registry, never throws", () => {
		expect(parseSpaceRegistry(null)).toEqual({ version: 1, mappings: [] });
		expect(parseSpaceRegistry({ mappings: [{ surface: 1 }, "junk", null] })).toEqual({ version: 1, mappings: [] });
	});

	test("F-8: a non-string bank skips only that row (rest preserved, its surface denied); duplicates are preserved for drift localization but deny access", () => {
		expect(parseSpaceRegistry({ mappings: [{ surface: "omp", bank: 42, space: "sub-omp" }] })).toEqual({ version: 1, mappings: [] });
		const mixed = parseSpaceRegistry({ mappings: [{ surface: "omp", bank: 42, space: "sub-omp" }, { surface: "muse", bank: "sub-claude-code", space: "sub-muse" }] });
		expect(mixed.mappings).toEqual([{ surface: "muse", bank: "sub-claude-code", space: "sub-muse" }]);
		expect(canAccessSpace(mixed, "omp", "sub-omp")).toBe(false);
		expect(canAccessSpace(mixed, "muse", "sub-muse")).toBe(true);
		const dup = parseSpaceRegistry({
			mappings: [
				{ surface: "omp", bank: "sub-omp", space: "sub-omp" },
				{ surface: "omp", bank: "sub-omp", space: "sub-omp" },
			],
		});
		expect(dup.mappings).toHaveLength(2);
		expect(canAccessSpace(dup, "omp", "sub-omp")).toBe(false);
	});

	test("a tampered bank half authorizes nothing even when the space matches", () => {
		const parsed = parseSpaceRegistry(registryFile);
		for (const bank of ["sub-muse", null]) {
			const tampered: SpaceRegistry = { version: 1, mappings: parsed.mappings.map((row) => (row.surface === "omp" ? { ...row, bank } : row)) };
			expect(canAccessSpace(tampered, "omp", "sub-omp")).toBe(false);
			expect(canAccessSpace(tampered, "omp", "sub-shared")).toBe(false);
		}
		const dup = driftReport({ version: 1, mappings: [...parsed.mappings, ...parsed.mappings.slice(0, 1)] }, SURFACES, config);
		expect(dup.clean).toBe(false);
		// Duplicate/conflicting rows for a surface fail closed even when the first row is valid.
		const conflictingDup: SpaceRegistry = { version: 1, mappings: [...parsed.mappings, { surface: "omp", bank: "sub-omp", space: "sub-other" }] };
		expect(canAccessSpace(conflictingDup, "omp", "sub-omp")).toBe(false);
		expect(canAccessSpace(conflictingDup, "omp", "sub-shared")).toBe(false);
	});

	test("F-2/F-3/F-4: ghost surface drifts, tampered/duplicate rows map nothing, env prefix is the default", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const ghost: SpaceRegistry = { version: 1, mappings: [...parsed.mappings, { surface: "ghost", bank: "sub-ghost", space: "sub-ghost" }] };
		expect(driftReport(ghost, SURFACES, config).clean).toBe(false);
		expect(spaceForBank(ghost, "sub-ghost")).toBeNull();
		expect(parseSpaceRegistry({ mappings: [{ surface: "omp ", bank: "sub-omp", space: "sub-omp" }] })).toEqual({ version: 1, mappings: [] });
		// F-8: duplicate banks parse preserved (drift/access deny), not collapsed to empty.
		expect(parseSpaceRegistry({ mappings: [{ surface: "a", bank: "sub-x", space: "sub-a" }, { surface: "b", bank: "sub-x", space: "sub-b" }] }).mappings).toHaveLength(2);
		const prev = process.env.HINDSIGHT_BANK_PREFIX;
		process.env.HINDSIGHT_BANK_PREFIX = "cust-";
		try {
			const cust = derivedRegistry(SURFACES, { bankPrefix: "cust-" });
			expect(canAccessSpace(cust, "omp", "sub-omp")).toBe(true);
		} finally {
			if (prev === undefined) delete process.env.HINDSIGHT_BANK_PREFIX;
			else process.env.HINDSIGHT_BANK_PREFIX = prev;
		}
	});
});

describe("memory_space_describe (GAP-T01)", () => {
	test("the shipped registry describes as all match, with a clean drift report", () => {
		const report = describeMemorySpaces(parseSpaceRegistry(registryFile), SURFACES, config);
		expect(report.counts.registry_rows).toBe(65);
		expect(report.drift.clean).toBe(true);
		expect(report.surfaces).toHaveLength(65);
		expect(report.surfaces.every((entry) => entry.verdict === "match")).toBe(true);
		expect(report.counts.matched).toBe(65);
	});

	test("one surface narrows the answer; an unknown surface is answered, not refused", () => {
		const parsed = parseSpaceRegistry(registryFile);
		const one = describeMemorySpaces(parsed, SURFACES, config, "muse");
		expect(one.surfaces).toHaveLength(1);
		expect(one.surfaces[0]).toMatchObject({ surface: "muse", verdict: "match", registry: { bank: "sub-claude-code", space: "sub-muse" }, derived: { bank: "sub-claude-code", space: "sub-muse" } });
		const unknown = describeMemorySpaces(parsed, SURFACES, config, "no-such-surface");
		expect(unknown.surfaces).toEqual([{ surface: "no-such-surface", registry: null, registry_rows: 0, derived: null, verdict: "unknown" }]);
	});

	test("verdicts separate mismatch, unmapped, duplicate and stale", () => {
		const registry: SpaceRegistry = {
			version: 1,
			mappings: [
				{ surface: "muse", bank: "sub-wrong", space: "sub-muse" },
				{ surface: "omp", bank: "sub-omp", space: "sub-omp" },
				{ surface: "omp", bank: "sub-omp", space: "sub-omp" },
				{ surface: "retired", bank: "sub-retired", space: "sub-retired" },
			],
		};
		const report = describeMemorySpaces(registry, ["muse", "omp", "cursor"], config);
		const bySurface = new Map(report.surfaces.map((entry) => [entry.surface, entry.verdict]));
		expect(bySurface.get("muse")).toBe("mismatch");
		expect(bySurface.get("omp")).toBe("duplicate");
		expect(bySurface.get("cursor")).toBe("unmapped");
		expect(bySurface.get("retired")).toBe("stale");
		expect(bySurface.get("shared")).toBe("unmapped");
	});

	test("the loader answers null for a missing file and the parsed rows for the shipped one", () => {
		expect(readSpaceRegistry(new URL("./memory-space-registry.missing.json", import.meta.url))).toBeNull();
		expect(readSpaceRegistry(new URL("./memory-space-registry.json", import.meta.url))?.mappings).toHaveLength(65);
		expect(spaceRegistry()?.mappings).toHaveLength(65);
	});
});
