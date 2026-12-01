#!/usr/bin/env bun
/**
 * Project the `substrate-mcp` HTTP entry into zcode's user-scope CLI config.
 *
 *   bun packages/projector/src/zcode.ts --token <literal> [--check] [--remove] [--path P] [--print-desired]
 *
 * The default file is ~/.zcode/cli/config.json (`HOME` when set). The entry is
 * written under `mcp.servers["substrate-mcp"]` as strict-schema keys only:
 * `type`, `url`, `headers` (`Authorization` only), `enabled`. The bearer is the
 * caller-provided `--token` literal (operator-supplied at install, first line
 * of the provisioned token file); it is never read from a token path and no
 * template is expanded. `--print-desired` prints the exact config block the
 * operator installs.
 *
 * Every other key in the file is preserved byte-for-value (including
 * `plugins.enabledPlugins`). A missing file is created. Invalid JSON, a
 * non-object document, a non-object `mcp` or `mcp.servers`, a symlink, a
 * workspace-shaped path (`<repo>/.zcode/config.json`, which never carries a
 * secret), a missing `--token`, or an existing `substrate-mcp` entry that is
 * not identical is refused and the file is left untouched. An identical entry
 * is left as it is. `--remove` deletes only the `substrate-mcp` key.
 *
 * Exit codes: 0 done or already current, 1 `--check` would change the file, 2 refused.
 */
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (isObject(value)) {
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

function same(a: unknown, b: unknown): boolean {
	return canonical(a) === canonical(b);
}

export function zcodeHome(env: Record<string, string | undefined> = process.env): string {
	const fromEnv = env.HOME?.trim();
	return fromEnv ? fromEnv : homedir();
}

export function defaultConfigPath(env: Record<string, string | undefined> = process.env): string {
	return join(zcodeHome(env), ".zcode", "cli", "config.json");
}

/** The server key this projector owns inside `mcp.servers`. */
export const SERVER_KEY = "substrate-mcp";

/** Loopback MCP endpoint zcode dials directly (no template: written literally). */
export const MCP_URL = "http://127.0.0.1:7410/mcp";

/**
 * The entry written under `mcp.servers["substrate-mcp"]`. Strict-schema keys
 * only. `token` is the caller-provided literal; tests use obviously-fake
 * values, never a real bearer.
 */
export function substrateEntry(token: string): Record<string, unknown> {
	return { type: "http", url: MCP_URL, headers: { Authorization: `Bearer ${token}` }, enabled: true };
}

/** A workspace zcode config (`<repo>/.zcode/config.json`) never carries a secret. */
export function isWorkspaceConfigPath(path: string): boolean {
	return basename(path) === "config.json" && basename(dirname(path)) === ".zcode";
}

export class ProjectionRefused extends Error {}

export interface Plan {
	status: "create" | "append" | "current" | "remove";
	after: string;
}

/**
 * Decide the next file body. `before` null means the file is absent.
 * `remove` drops only the substrate key and leaves every other server.
 * `token` is required unless `remove` is true.
 */
export function planZcode(path: string, before: string | null, remove: boolean, token?: string): Plan {
	if (isWorkspaceConfigPath(path)) {
		throw new ProjectionRefused(
			`${path} is a workspace zcode config (.zcode/config.json), which never carries a secret; ` +
				"merge into the user-scope ~/.zcode/cli/config.json instead",
		);
	}
	if (!remove && (token === undefined || token === "")) {
		throw new ProjectionRefused("missing --token <literal>: the bearer is caller-provided (operator-supplied at install)");
	}
	const entry = substrateEntry(token ?? "");
	if (before === null) {
		if (remove) return { status: "current", after: "" };
		return { status: "create", after: `${JSON.stringify({ mcp: { servers: { [SERVER_KEY]: entry } } }, null, 2)}\n` };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(before);
	} catch (cause) {
		throw new ProjectionRefused(`${path} is not valid JSON, refusing to touch it: ${String(cause)}`);
	}
	if (!isObject(parsed)) throw new ProjectionRefused(`${path} is not a JSON object, refusing to touch it`);
	const mcp: unknown = parsed.mcp === undefined ? {} : parsed.mcp;
	if (!isObject(mcp)) throw new ProjectionRefused(`${path} has an mcp that is not an object`);
	const servers: unknown = mcp.servers === undefined ? {} : mcp.servers;
	if (!isObject(servers)) throw new ProjectionRefused(`${path} has an mcp.servers that is not an object`);
	const existing = servers[SERVER_KEY];
	if (remove) {
		if (existing === undefined) return { status: "current", after: before };
		const rest: Json = {};
		for (const [key, value] of Object.entries(servers)) {
			if (key !== SERVER_KEY) rest[key] = value;
		}
		mcp.servers = rest;
		return { status: "remove", after: `${JSON.stringify(parsed, null, 2)}\n` };
	}
	if (existing !== undefined) {
		if (same(existing, entry)) return { status: "current", after: before };
		throw new ProjectionRefused(
			`${path} already has an mcp.servers.${SERVER_KEY} entry that differs from the projection; ` +
				"the projector never replaces an entry it did not write identically. Remove it (--remove) and re-run",
		);
	}
	mcp.servers = { ...servers, [SERVER_KEY]: entry };
	parsed.mcp = mcp;
	return { status: "append", after: `${JSON.stringify(parsed, null, 2)}\n` };
}

function readFile(path: string): string | null {
	if (!existsSync(path)) return null;
	const stat = lstatSync(path);
	if (stat.isSymbolicLink()) throw new ProjectionRefused(`${path} is a symlink; the projector never writes through one`);
	if (!stat.isFile()) throw new ProjectionRefused(`${path} is not a regular file, refusing to touch it`);
	return readFileSync(path, "utf8");
}

function writeFile(path: string, body: string): void {
	const dir = dirname(path);
	if (existsSync(dir)) {
		if (lstatSync(dir).isSymbolicLink()) throw new ProjectionRefused(`${dir} is a symlink; the projector never writes through one`);
	} else {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
	}
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, body, { mode: 0o600 });
	chmodSync(tmp, 0o600);
	renameSync(tmp, path);
}

function fail(message: string): never {
	process.stderr.write(`[projector] ${message}\n`);
	process.exit(2);
}

function main(argv: string[]): number {
	if (argv.includes("--help") || argv.includes("-h")) {
		process.stdout.write(
			"Usage: bun packages/projector/src/zcode.ts --token <literal> [--check] [--remove] [--path P] [--print-desired]\n",
		);
		return 0;
	}
	const tokenIndex = argv.indexOf("--token");
	const token = tokenIndex >= 0 ? argv[tokenIndex + 1] : undefined;
	if (tokenIndex >= 0 && (token === undefined || token.startsWith("--"))) fail("missing value for --token");
	if (argv.includes("--print-desired")) {
		if (token === undefined || token === "") fail("missing --token <literal> for --print-desired");
		process.stdout.write(`${JSON.stringify({ mcp: { servers: { [SERVER_KEY]: substrateEntry(token as string) } } }, null, 2)}\n`);
		return 0;
	}
	const pathIndex = argv.indexOf("--path");
	const path = pathIndex >= 0 ? argv[pathIndex + 1] : undefined;
	if (pathIndex >= 0 && (path === undefined || path.startsWith("--"))) fail("missing value for --path");
	const file = path ?? defaultConfigPath();
	const checkOnly = argv.includes("--check");
	const remove = argv.includes("--remove");
	let before: string | null;
	try {
		before = readFile(file);
	} catch (cause) {
		if (cause instanceof ProjectionRefused) fail(cause.message);
		throw cause;
	}
	let plan: Plan;
	try {
		plan = planZcode(file, before, remove, token);
	} catch (cause) {
		if (cause instanceof ProjectionRefused) fail(cause.message);
		throw cause;
	}
	if (plan.status === "current") {
		process.stdout.write(`[projector] ${file} already current\n`);
		return 0;
	}
	if (checkOnly) {
		process.stdout.write(`[projector] would ${plan.status}: ${file}\n`);
		return 1;
	}
	if (before !== null) {
		writeFileSync(`${file}.substrate-backup`, before, { mode: 0o600 });
	}
	writeFile(file, plan.after);
	process.stdout.write(`[projector] ${file}: ${plan.status}\n`);
	return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
