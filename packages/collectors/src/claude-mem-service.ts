#!/usr/bin/env bun
/**
 * Runs the claude-mem collector as a systemd user service (no root).
 *
 *   bun packages/collectors/src/claude-mem-service.ts plan --repos <dir>              print what would be written
 *   bun packages/collectors/src/claude-mem-service.ts install --repos <dir>           write the unit and env file
 *   bun packages/collectors/src/claude-mem-service.ts install --repos <dir> --enable  and start it
 *
 * The project map is read from the folders themselves: claude-mem names a project after its folder, so each git
 * checkout directly under `--repos` with a GitHub `origin` becomes `folder=owner/repo`. A folder name claimed by
 * two different repositories is left out, never guessed. `--owner` (repeatable) keeps only that GitHub owner's
 * repositories, so checkouts of other people's projects are not forwarded; `install` requires it. Nothing is started without `--enable`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseProjectMap } from "./claude-mem-map.ts";

const UNIT = "substrate-claude-mem.service";
const COMMAND_TIMEOUT_MS = 30_000;
/** Only github.com origins: the repository scope the gate grants on is its `owner/repo`. */
const GITHUB_ORIGIN = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
/** A folder name the project map can carry: it splits entries on commas and the value on the last `=`. */
const FOLDER = /^[A-Za-z0-9_.-]+$/;

export function repoFromOrigin(url: string): string | null {
	const match = GITHUB_ORIGIN.exec(url.trim());
	return match ? `${match[1]}/${match[2]}` : null;
}

export interface Discovery {
	projects: Array<{ name: string; repo: string }>;
	/** Folders left out, each with the reason. */
	skipped: string[];
}

/** Keeps the repositories of the named owners; every other one is listed as skipped. No owner named keeps all. */
export function ownedBy(discovery: Discovery, owners: readonly string[]): Discovery {
	if (owners.length === 0) return discovery;
	const wanted = new Set(owners.map((owner) => owner.toLowerCase()));
	const mine = (repo: string): boolean => wanted.has(repo.slice(0, repo.indexOf("/")).toLowerCase());
	return {
		projects: discovery.projects.filter(({ repo }) => mine(repo)),
		skipped: [...discovery.skipped, ...discovery.projects.filter(({ repo }) => !mine(repo)).map(({ name, repo }) => `${name}: ${repo} belongs to another owner`)],
	};
}

/** `origin` answers with a checkout's origin URL, or null when it has none. */
export function discoverProjects(folders: readonly string[], origin: (folder: string) => string | null): Discovery {
	const found = new Map<string, { name: string; repo: string }>();
	const skipped: string[] = [];
	const clashed = new Set<string>();
	for (const folder of [...folders].sort()) {
		const name = folder.slice(folder.lastIndexOf("/") + 1);
		const url = origin(folder);
		if (url === null) continue;
		const repo = repoFromOrigin(url);
		if (repo === null) skipped.push(`${name}: origin is not a github.com repository`);
		else if (!FOLDER.test(name)) skipped.push(`${name}: folder name cannot be written in the project map`);
		else {
			const key = name.toLowerCase();
			const known = found.get(key);
			if (known !== undefined && known.repo.toLowerCase() !== repo.toLowerCase()) {
				clashed.add(key);
				skipped.push(`${name}: two repositories use this folder name (${known.repo}, ${repo})`);
			} else if (known === undefined) found.set(key, { name, repo });
		}
	}
	for (const key of clashed) found.delete(key);
	// One repository spelled two ways would be refused by the collector: the first spelling is used for both.
	const spelling = new Map<string, string>();
	const projects = [...found.values()].map(({ name, repo }) => {
		const first = spelling.get(repo.toLowerCase()) ?? repo;
		spelling.set(repo.toLowerCase(), first);
		return { name, repo: first };
	});
	return { projects, skipped };
}

export interface ServiceFiles {
	env: string;
	unit: string;
}

export interface ServiceOptions {
	bun: string;
	/** The substrate checkout the service runs from. */
	checkout: string;
	envPath: string;
	stateDir: string;
}

/** Quoted for a systemd `EnvironmentFile`; a value with a quote, backslash or newline is refused, not escaped. */
function envLine(name: string, value: string): string {
	if (/["\\\n\r]/.test(value)) throw new Error(`${name} cannot be written to an environment file`);
	return `${name}="${value}"`;
}

/** Our lines replace the same names; anything else the operator added to the file (a server address, say) is kept. */
export function mergeEnv(existing: string, ours: string): string {
	const nameOf = (line: string): string => line.slice(0, Math.max(line.indexOf("="), 0)).trim();
	const mine = new Set(ours.split("\n").map(nameOf).filter(Boolean));
	const kept = existing.split("\n").filter((line) => line.trim() !== "" && !mine.has(nameOf(line)));
	return [...kept, ...ours.split("\n").filter(Boolean), ""].join("\n");
}

/**
 * A user service does not see the shell's environment, and the collector's built-in tokens folder is under `/etc`.
 * So the user's own tokens folder is named in the env file, unless the operator already said where a token is.
 */
export function withTokensDir(existing: string, ours: string, tokensDir: string | null): string {
	const said = /^\s*SUBSTRATE_TOKEN(S_DIR|_FILE)?=/m.test(existing);
	return said || tokensDir === null ? ours : `${ours}${envLine("SUBSTRATE_TOKENS_DIR", tokensDir)}\n`;
}

export function renderService(discovery: Discovery, options: ServiceOptions): ServiceFiles {
	const map = discovery.projects.map(({ name, repo }) => `${name}=${repo}`).join(",");
	if (!map) throw new Error("no project to forward: no folder here has a github.com origin");
	const parsed = parseProjectMap(map);
	if (typeof parsed === "string") throw new Error(parsed);
	for (const value of [options.bun, options.checkout, options.envPath]) {
		if (/[\s"'\\%$]/.test(value)) throw new Error(`a path with spaces or quoting characters cannot go in a unit file: ${value}`);
	}
	const env = [envLine("SUBSTRATE_CLAUDE_MEM_PROJECTS", map), envLine("SUBSTRATE_STATE_DIR", options.stateDir), ""].join("\n");
	const unit = [
		"[Unit]",
		"Description=Substrate claude-mem collector",
		"Documentation=file://" + join(options.checkout, "docs", "claude-mem.md"),
		"",
		"[Service]",
		`EnvironmentFile=${options.envPath}`,
		`WorkingDirectory=${options.checkout}`,
		`ExecStart=${options.bun} ${join(options.checkout, "packages", "collectors", "src", "claude-mem.ts")} --watch`,
		"Restart=on-failure",
		"RestartSec=30",
		// Exit 2 is a configuration error: restarting cannot fix it.
		"RestartPreventExitStatus=2",
		"NoNewPrivileges=true",
		"UMask=0077",
		"",
		"[Install]",
		"WantedBy=default.target",
		"",
	].join("\n");
	return { env, unit };
}

function run(command: string, args: readonly string[]): { ok: boolean; output: string } {
	const uid = process.getuid?.();
	const env = { ...process.env, ...(process.env["XDG_RUNTIME_DIR"] || uid === undefined ? {} : { XDG_RUNTIME_DIR: `/run/user/${uid}` }) };
	const result = spawnSync(command, args, { encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, env });
	return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}

function originOf(folder: string): string | null {
	if (!existsSync(join(folder, ".git"))) return null;
	const result = run("git", ["-C", folder, "config", "--get", "remote.origin.url"]);
	return result.ok && result.output ? result.output : null;
}

function writeFile(path: string, text: string): void {
	const temp = `${path}.${process.pid}.tmp`;
	writeFileSync(temp, text, { mode: 0o600 });
	renameSync(temp, path);
}

const USAGE = "usage: claude-mem-service.ts plan|install --repos <dir> [--owner <name>]... (required by install) [--checkout <dir>] [--enable (with install)]\n";

function main(): number {
	const [command, ...rest] = process.argv.slice(2);
	let repos = "";
	let checkout = resolve(import.meta.dir, "../../..");
	let enable = false;
	const owners: string[] = [];
	for (let index = 0; index < rest.length; index += 1) {
		const arg = rest[index];
		const value = rest[index + 1];
		if (arg === "--enable") enable = true;
		else if (arg === "--repos" && value) [repos, index] = [resolve(value), index + 1];
		else if (arg === "--owner" && value) {
			owners.push(value);
			index += 1;
		} else if (arg === "--checkout" && value) [checkout, index] = [resolve(value), index + 1];
		else {
			process.stderr.write(USAGE);
			return 2;
		}
	}
	if ((command !== "plan" && command !== "install") || !repos || (enable && command !== "install")) {
		process.stderr.write(USAGE);
		return 2;
	}
	// What is installed forwards notes by itself, so whose repositories it forwards is said, never assumed.
	if (command === "install" && owners.length === 0) {
		process.stderr.write("install needs --owner <name>: run plan to see every repository found\n");
		return 2;
	}
	// stat follows symlinks: a symlinked checkout is a directory here, though its Dirent is not one.
	const isDirectory = (name: string): boolean => {
		try {
			return statSync(join(repos, name)).isDirectory();
		} catch {
			return false;
		}
	};
	const folders = readdirSync(repos, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
		.filter((entry) => isDirectory(entry.name))
		.map((entry) => join(repos, entry.name));
	const discovery = ownedBy(discoverProjects(folders, originOf), owners);
	// Shown before rendering, so a rendering failure still leaves the skipped reasons on screen.
	for (const line of discovery.skipped) process.stdout.write(`skipped ${line}\n`);
	for (const { name, repo } of discovery.projects) process.stdout.write(`${name} -> ${repo}\n`);
	const config = join(homedir(), ".config");
	const envPath = join(config, "substrate", "claude-mem.env");
	const unitPath = join(config, "systemd", "user", UNIT);
	const files = renderService(discovery, { bun: process.execPath, checkout, envPath, stateDir: join(homedir(), ".local", "state", "substrate") });
	if (command === "plan") {
		process.stdout.write(`\n# ${unitPath}\n${files.unit}`);
		return 0;
	}
	mkdirSync(join(config, "substrate"), { recursive: true, mode: 0o700 });
	mkdirSync(join(config, "systemd", "user"), { recursive: true });
	const existing = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
	const tokensDir = join(config, "substrate", "tokens");
	writeFile(envPath, mergeEnv(existing, withTokensDir(existing, files.env, existsSync(tokensDir) ? tokensDir : null)));
	writeFile(unitPath, files.unit);
	process.stdout.write(`wrote ${envPath}\nwrote ${unitPath}\n`);
	const steps = enable
		? [["daemon-reload"], ["enable", UNIT], ["restart", UNIT]]
		: [["daemon-reload"]];
	for (const step of steps) {
		const result = run("systemctl", ["--user", ...step]);
		if (!result.ok) {
			process.stderr.write(`systemctl --user ${step.join(" ")} failed: ${result.output.slice(0, 300)}\n`);
			return 1;
		}
	}
	process.stdout.write(enable ? `${UNIT} is running\n` : `not started; start it with: systemctl --user enable --now ${UNIT}\n`);
	return 0;
}

if (import.meta.main) {
	try {
		process.exit(main());
	} catch (cause) {
		process.stderr.write(`[claude-mem-service] ${cause instanceof Error ? cause.message : String(cause)}\n`);
		process.exit(1);
	}
}
