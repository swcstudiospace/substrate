#!/usr/bin/env bun
/**
 * Reproducible Anda Brain + Cognitive Nexus setup (ADR 0015 appendix).
 *
 * Two modes, both driven only by CLI arguments and the checked-in pin manifest
 * `tools/anda-contract/pins.json` — this script reads no environment variables:
 *
 * - `check` (default): validate the pins, verify the Rust toolchain exists, and print the exact
 *   command plan as JSON. Touches nothing.
 * - `build` (`--build`): execute the plan — clone-or-fetch both upstream repos at their pinned
 *   commits under the target directory, build `anda_brain` and the discovered Cognitive Nexus
 *   package in release mode, and print the resulting binary paths.
 *
 * Build mode builds only. It never starts, installs, or enables a service; deploying or starting
 * the sidecar stays an operator gate (ADR 0015 §7, `docs/anda-brain.md`).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface AndaPins {
	andaBrain: {
		repo: string;
		commit: string;
		license: string;
		cargoPackage: string;
		features: string[];
	};
	andaDb: {
		repo: string;
		commit: string;
		license: string;
		nexusPackagePattern: string;
	};
	rustToolchain: string;
	tsRs: {
		crate: string;
		generated: string;
		regen: string;
	};
}

export interface SetupOptions {
	mode: "check" | "build";
	dir: string;
}

/** Expand a leading `~/` against the OS home directory (never an environment variable). */
function expandHome(path: string): string {
	return path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/** Parse CLI arguments over the defaults. A string is the refusal reason. */
export function parseArgs(argv: readonly string[]): SetupOptions | string {
	const options: SetupOptions = { mode: "check", dir: join(homedir(), ".cache", "substrate-anda") };
	for (let index = 0; index < argv.length; index += 1) {
		const flag = argv[index] ?? "";
		if (flag === "--build") {
			options.mode = "build";
		} else if (flag === "--check") {
			options.mode = "check";
		} else if (flag === "--dir") {
			const raw = argv[index + 1];
			if (raw === undefined || raw.startsWith("--")) return "--dir needs a directory path";
			options.dir = expandHome(raw);
			index += 1;
		} else {
			return `unknown argument ${flag}`;
		}
	}
	return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPinnedRepo(value: unknown): value is Record<string, unknown> & { repo: string; commit: string; license: string } {
	if (!isRecord(value)) return false;
	return (
		typeof value.repo === "string" &&
		/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(value.repo) &&
		typeof value.commit === "string" &&
		/^[0-9a-f]{40}$/.test(value.commit) &&
		typeof value.license === "string" &&
		value.license.length > 0
	);
}

/** Validate the pin manifest. The pins on success; a string is the refusal reason. */
export function validatePins(pins: unknown): AndaPins | string {
	if (!isRecord(pins)) return "pins must be a JSON object";
	const andaBrain = pins.andaBrain;
	if (!isPinnedRepo(andaBrain)) return "andaBrain needs an https github.com repo, an exact 40-hex commit, and a license";
	const brainRepo = andaBrain.repo;
	const brainCommit = andaBrain.commit;
	const brainLicense = andaBrain.license;
	const brainCargoPackage = andaBrain.cargoPackage;
	if (typeof brainCargoPackage !== "string" || brainCargoPackage.length === 0) {
		return "andaBrain.cargoPackage must be a non-empty string";
	}
	const brainFeaturesValue = andaBrain.features;
	if (!Array.isArray(brainFeaturesValue) || brainFeaturesValue.length === 0) {
		return "andaBrain.features must be a non-empty list of feature names";
	}
	const brainFeatures: string[] = [];
	for (const feature of brainFeaturesValue) {
		if (typeof feature !== "string" || feature.length === 0) {
			return "andaBrain.features must be a non-empty list of feature names";
		}
		brainFeatures.push(feature);
	}
	const andaDb = pins.andaDb;
	if (!isPinnedRepo(andaDb)) return "andaDb needs an https github.com repo, an exact 40-hex commit, and a license";
	const dbRepo = andaDb.repo;
	const dbCommit = andaDb.commit;
	const dbLicense = andaDb.license;
	const dbNexusPackagePattern = andaDb.nexusPackagePattern;
	if (typeof dbNexusPackagePattern !== "string" || dbNexusPackagePattern.length === 0) {
		return "andaDb.nexusPackagePattern must be a non-empty string";
	}
	const rustToolchain = pins.rustToolchain;
	if (typeof rustToolchain !== "string" || !/^\d+\.\d+\.\d+$/.test(rustToolchain)) {
		return "rustToolchain must be an exact x.y.z version";
	}
	const tsRs = pins.tsRs;
	if (!isRecord(tsRs)) return "tsRs needs non-empty crate, generated, and regen strings";
	const tsRsCrate = tsRs.crate;
	const tsRsGenerated = tsRs.generated;
	const tsRsRegen = tsRs.regen;
	if (
		typeof tsRsCrate !== "string" ||
		tsRsCrate.length === 0 ||
		typeof tsRsGenerated !== "string" ||
		tsRsGenerated.length === 0 ||
		typeof tsRsRegen !== "string" ||
		tsRsRegen.length === 0
	) {
		return "tsRs needs non-empty crate, generated, and regen strings";
	}
	return {
		andaBrain: {
			repo: brainRepo,
			commit: brainCommit,
			license: brainLicense,
			cargoPackage: brainCargoPackage,
			features: brainFeatures,
		},
		andaDb: {
			repo: dbRepo,
			commit: dbCommit,
			license: dbLicense,
			nexusPackagePattern: dbNexusPackagePattern,
		},
		rustToolchain,
		tsRs: {
			crate: tsRsCrate,
			generated: tsRsGenerated,
			regen: tsRsRegen,
		},
	};
}

/** The checkout directory for one pinned repo: `<dir>/<name>-<shortsha>`. */
export function checkoutDir(dir: string, repo: string, commit: string): string {
	const name = repo.slice(repo.lastIndexOf("/") + 1);
	return join(dir, `${name}-${commit.slice(0, 8)}`);
}

/**
 * The argv arrays a fresh build runs, as data: clone and detached-checkout each pinned repo,
 * build the Brain package with its pinned features, then ask cargo which anda-db packages exist
 * so the Nexus package can be discovered (its exact name is upstream's, matched by pattern).
 * A re-run over an existing checkout fetches instead of cloning; everything else is identical.
 */
export function planCommands(pins: AndaPins, dir: string): string[][] {
	const brainDir = checkoutDir(dir, pins.andaBrain.repo, pins.andaBrain.commit);
	const dbDir = checkoutDir(dir, pins.andaDb.repo, pins.andaDb.commit);
	return [
		["git", "clone", pins.andaBrain.repo, brainDir],
		["git", "-C", brainDir, "checkout", "--detach", pins.andaBrain.commit],
		["git", "clone", pins.andaDb.repo, dbDir],
		["git", "-C", dbDir, "checkout", "--detach", pins.andaDb.commit],
		[
			"cargo",
			"build",
			"--manifest-path",
			join(brainDir, "Cargo.toml"),
			"-p",
			pins.andaBrain.cargoPackage,
			"--release",
			"--features",
			pins.andaBrain.features.join(","),
		],
		["cargo", "metadata", "--manifest-path", join(dbDir, "Cargo.toml"), "--format-version", "1"],
	];
}

/** The `cargo metadata` facts this script reads: package names, their binary targets, target dir. */
interface CargoMetadata {
	target_directory: string;
	packages: { name: string; targets: { name: string; kind: string[] }[] }[];
}

function parseMetadata(stdout: string): CargoMetadata | string {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stdout);
	} catch {
		return "cargo metadata did not return JSON";
	}
	if (!isRecord(parsed) || typeof parsed.target_directory !== "string" || !Array.isArray(parsed.packages)) {
		return "cargo metadata JSON is missing target_directory or packages";
	}
	const targetDirectory = parsed.target_directory;
	const packages: CargoMetadata["packages"] = [];
	for (const pkg of parsed.packages) {
		if (!isRecord(pkg) || typeof pkg.name !== "string") continue;
		const packageName = pkg.name;
		const targets: CargoMetadata["packages"][number]["targets"] = [];
		if (Array.isArray(pkg.targets)) {
			for (const target of pkg.targets) {
				if (!isRecord(target) || typeof target.name !== "string") continue;
				const targetName = target.name;
				const kind: string[] = [];
				if (Array.isArray(target.kind)) {
					for (const entry of target.kind) {
						if (typeof entry === "string") kind.push(entry);
					}
				}
				targets.push({ name: targetName, kind });
			}
		}
		packages.push({ name: packageName, targets });
	}
	return { target_directory: targetDirectory, packages };
}

/** Release binary paths for one package in a metadata document; empty when it ships no binary. */
function binaryPaths(metadata: CargoMetadata, packageName: string): string[] {
	const pkg = metadata.packages.find((p) => p.name === packageName);
	if (pkg === undefined) return [];
	return pkg.targets.filter((t) => t.kind.includes("bin")).map((t) => join(metadata.target_directory, "release", t.name));
}

/** One tool's `--version` line, or null when the tool cannot be run at all. */
function toolVersion(tool: string): string | null {
	const proc = Bun.spawnSync([tool, "--version"], { stdout: "pipe", stderr: "pipe" });
	if (!proc.success) return null;
	return new TextDecoder().decode(proc.stdout).trim();
}

/** Run one argv with inherited stdio; false on a non-zero exit. */
async function runInherited(argv: string[]): Promise<boolean> {
	const proc = Bun.spawn(argv, { stdout: "inherit", stderr: "inherit" });
	return (await proc.exited) === 0;
}

/** Run one argv capturing stdout; null on a non-zero exit. */
async function runCaptured(argv: string[]): Promise<string | null> {
	const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "inherit" });
	const stdout = await new Response(proc.stdout).text();
	return (await proc.exited) === 0 ? stdout : null;
}

/** Clone-or-fetch one pinned repo and detach-checkout its exact commit. */
async function ensureCheckout(repo: string, commit: string, dir: string): Promise<boolean> {
	if (existsSync(join(dir, ".git"))) {
		if (!(await runInherited(["git", "-C", dir, "fetch", "origin"]))) return false;
	} else if (!(await runInherited(["git", "clone", repo, dir]))) {
		return false;
	}
	return runInherited(["git", "-C", dir, "checkout", "--detach", commit]);
}

const PINS_PATH = join(import.meta.dir, "..", "tools", "anda-contract", "pins.json");

/** Load and validate the checked-in pin manifest. A string is the refusal reason. */
function loadPins(): AndaPins | string {
	let raw: string;
	try {
		raw = readFileSync(PINS_PATH, "utf8");
	} catch {
		return `cannot read pin manifest at ${PINS_PATH}`;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return `pin manifest at ${PINS_PATH} is not valid JSON`;
	}
	return validatePins(parsed);
}

export async function run(options: SetupOptions): Promise<number> {
	const pins = loadPins();
	if (typeof pins === "string") {
		process.stdout.write(`${JSON.stringify({ ok: false, reason: pins }, null, 2)}\n`);
		return 2;
	}
	const cargo = toolVersion("cargo");
	const rustc = toolVersion("rustc");
	if (cargo === null || rustc === null) {
		const missing = [cargo === null ? "cargo" : null, rustc === null ? "rustc" : null].filter((t) => t !== null).join(" and ");
		process.stdout.write(
			`${JSON.stringify(
				{
					ok: false,
					reason: `${missing} not found on PATH`,
					fix: `install the pinned Rust toolchain ${pins.rustToolchain}: rustup toolchain install ${pins.rustToolchain}`,
				},
				null,
				2,
			)}\n`,
		);
		return 2;
	}
	const commands = planCommands(pins, options.dir);
	if (options.mode === "check") {
		process.stdout.write(
			`${JSON.stringify({ ok: true, mode: "check", pins, toolchain: { cargo, rustc, pinned: pins.rustToolchain }, commands }, null, 2)}\n`,
		);
		return 0;
	}

	// Build mode: builds only — it never starts, installs, or enables a service.
	const brainDir = checkoutDir(options.dir, pins.andaBrain.repo, pins.andaBrain.commit);
	const dbDir = checkoutDir(options.dir, pins.andaDb.repo, pins.andaDb.commit);
	if (!(await ensureCheckout(pins.andaBrain.repo, pins.andaBrain.commit, brainDir))) return 1;
	if (!(await ensureCheckout(pins.andaDb.repo, pins.andaDb.commit, dbDir))) return 1;

	const brainBuild = commands[4];
	if (brainBuild === undefined || !(await runInherited(brainBuild))) return 1;
	const brainMetaRaw = await runCaptured(["cargo", "metadata", "--manifest-path", join(brainDir, "Cargo.toml"), "--format-version", "1"]);
	if (brainMetaRaw === null) return 1;
	const brainMeta = parseMetadata(brainMetaRaw);
	if (typeof brainMeta === "string") {
		process.stderr.write(`${brainMeta}\n`);
		return 1;
	}

	const dbMetaArgv = commands[5];
	const dbMetaRaw = dbMetaArgv === undefined ? null : await runCaptured(dbMetaArgv);
	if (dbMetaRaw === null) return 1;
	const dbMeta = parseMetadata(dbMetaRaw);
	if (typeof dbMeta === "string") {
		process.stderr.write(`${dbMeta}\n`);
		return 1;
	}
	const nexus = dbMeta.packages.find((p) => p.name.includes(pins.andaDb.nexusPackagePattern));
	if (nexus === undefined) {
		process.stderr.write(
			`no anda-db package name contains "${pins.andaDb.nexusPackagePattern}"; discovered packages: ${dbMeta.packages.map((p) => p.name).join(", ")}\n`,
		);
		return 1;
	}
	if (!(await runInherited(["cargo", "build", "--manifest-path", join(dbDir, "Cargo.toml"), "-p", nexus.name, "--release"]))) return 1;

	process.stdout.write(
		`${JSON.stringify(
			{
				ok: true,
				mode: "build",
				note: "built only — no service was started, installed, or enabled; starting the sidecar is an operator gate (docs/anda-brain.md)",
				binaries: {
					[pins.andaBrain.cargoPackage]: binaryPaths(brainMeta, pins.andaBrain.cargoPackage),
					[nexus.name]: binaryPaths(dbMeta, nexus.name),
				},
			},
			null,
			2,
		)}\n`,
	);
	return 0;
}

if (import.meta.main) {
	const options = parseArgs(process.argv.slice(2));
	if (typeof options === "string") {
		process.stdout.write(`${JSON.stringify({ ok: false, reason: options })}\n`);
		process.exitCode = 2;
	} else {
		process.exitCode = await run(options);
	}
}
