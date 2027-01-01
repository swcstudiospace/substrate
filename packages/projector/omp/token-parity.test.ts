/**
 * The two omp extensions load standalone, so each carries its own copy of the
 * bearer rule. These tests hold both to packages/cli/src/token.ts for surface omp.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_TOKENS_DIR, firstLine, resolveBearer as cliBearer } from "../../cli/src/token.ts";
import { resolveBearer as skillsBearer } from "./substrate-skills.ts";
import { probe, resolveToken as statusBearer } from "./substrate-status.ts";

type Env = Record<string, string | undefined>;
/** A file's content, a directory in its place, or a file with no read permission. */
type Fixture = string | { directory: true } | { locked: string };

interface Case {
	name: string;
	env: (root: string) => Env;
	files?: Record<string, Fixture>;
	expected: string | null;
}

const BUILTIN = "builtin/omp";
const USER = "home/.config/substrate/omp.token";
const DIR = "tokens/omp";
const FILE = "explicit.token";
const ALL_FILES = { [FILE]: "from-file\n", [DIR]: "from-dir\n", [BUILTIN]: "from-builtin\n", [USER]: "from-user\n" };

const home = (root: string): Env => ({ HOME: join(root, "home") });
const withFile = (root: string): Env => ({ ...home(root), SUBSTRATE_TOKEN_FILE: join(root, FILE) });
const withDir = (root: string): Env => ({ ...home(root), SUBSTRATE_TOKENS_DIR: join(root, "tokens") });

const CASES: Case[] = [
	{
		name: "env token beats every file",
		env: (root) => ({ ...withDir(root), ...withFile(root), SUBSTRATE_TOKEN: "  from-env \n" }),
		files: ALL_FILES,
		expected: "from-env",
	},
	{
		name: "blank env token falls through to the token file",
		env: (root) => ({ ...withFile(root), SUBSTRATE_TOKEN: "  " }),
		files: ALL_FILES,
		expected: "from-file",
	},
	{
		name: "token file path is trimmed and only its first line is read",
		env: (root) => ({ SUBSTRATE_TOKEN_FILE: `  ${join(root, FILE)}  ` }),
		files: { [FILE]: "  from-file \nsecond\n" },
		expected: "from-file",
	},
	{
		name: "blank token file variable is ignored",
		env: (root) => ({ ...withDir(root), SUBSTRATE_TOKEN_FILE: " " }),
		files: ALL_FILES,
		expected: "from-dir",
	},
	{ name: "missing token file falls through to the tokens dir", env: (root) => ({ ...withDir(root), ...withFile(root) }), files: { [DIR]: "from-dir" }, expected: "from-dir" },
	{ name: "blank token file falls through to the tokens dir", env: (root) => ({ ...withDir(root), ...withFile(root) }), files: { [FILE]: "  \nlater\n", [DIR]: "from-dir" }, expected: "from-dir" },
	{ name: "empty token file falls through to the built-in dir", env: withFile, files: { [FILE]: "", [BUILTIN]: "from-builtin" }, expected: "from-builtin" },
	{ name: "directory as token file falls through", env: withFile, files: { [FILE]: { directory: true }, [USER]: "from-user" }, expected: "from-user" },
	{ name: "oversize token file falls through", env: withFile, files: { [FILE]: "x".repeat(4097), [USER]: "from-user" }, expected: "from-user" },
	{ name: "unreadable token file falls through", env: withFile, files: { [FILE]: { locked: "secret" }, [USER]: "from-user" }, expected: "from-user" },
	{ name: "configured tokens dir without a file does not fall back", env: withDir, files: { [BUILTIN]: "from-builtin", [USER]: "from-user" }, expected: null },
	{ name: "configured tokens dir with a blank file does not fall back", env: withDir, files: { [DIR]: "\n", [BUILTIN]: "from-builtin", [USER]: "from-user" }, expected: null },
	{ name: "configured tokens dir with an unreadable file does not fall back", env: withDir, files: { [DIR]: { locked: "secret" }, [USER]: "from-user" }, expected: null },
	{
		name: "blank tokens dir variable means the built-in dir",
		env: (root) => ({ ...home(root), SUBSTRATE_TOKENS_DIR: "  " }),
		files: ALL_FILES,
		expected: "from-builtin",
	},
	{ name: "built-in dir beats the user file", env: home, files: ALL_FILES, expected: "from-builtin" },
	{ name: "user file when the built-in dir has none", env: home, files: { [USER]: "from-user\n" }, expected: "from-user" },
	{ name: "blank built-in file falls through to the user file", env: home, files: { [BUILTIN]: "  ", [USER]: "from-user" }, expected: "from-user" },
	{ name: "unreadable built-in file falls through to the user file", env: home, files: { [BUILTIN]: { locked: "secret" }, [USER]: "from-user" }, expected: "from-user" },
	{ name: "blank user file means none", env: home, files: { [USER]: " \n" }, expected: null },
	{ name: "unreadable user file means none", env: home, files: { [USER]: { locked: "secret" } }, expected: null },
	{ name: "blank HOME skips the user file", env: () => ({ HOME: "  " }), files: { [USER]: "from-user" }, expected: null },
	{ name: "nothing configured", env: () => ({}), expected: null },
];

/** Root reads a mode-000 file, so those rows cannot be set up as root. */
const isRoot = process.getuid?.() === 0;
/** The real readers cannot be redirected: a token in the host's built-in dir would shadow the fixtures. */
const hostHasBuiltin = firstLine(join(DEFAULT_TOKENS_DIR, "omp")) !== null;

let base = "";
beforeAll(() => {
	base = mkdtempSync(join(tmpdir(), "omp-token-parity-"));
});
afterAll(() => {
	rmSync(base, { recursive: true, force: true });
});

function setUp(files: Record<string, Fixture>): string {
	const root = mkdtempSync(join(base, "case-"));
	for (const [relative, fixture] of Object.entries(files)) {
		const path = join(root, relative);
		if (typeof fixture !== "string" && "directory" in fixture) {
			mkdirSync(path, { recursive: true });
			continue;
		}
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, typeof fixture === "string" ? fixture : fixture.locked);
		if (typeof fixture !== "string") chmodSync(path, 0o000);
	}
	return root;
}

/** The bearer substrate-status sends when it uses its own file reader. */
async function probedBearer(env: Env): Promise<string | null> {
	let header: string | null = null;
	await probe({
		env,
		fetchImpl: async (_url, init) => {
			header = new Headers(init.headers).get("authorization");
			return new Response("", { status: 401 });
		},
	});
	return header;
}

for (const { name, env, files = {}, expected } of CASES) {
	const locked = Object.values(files).some((fixture) => typeof fixture !== "string" && "locked" in fixture);
	describe.skipIf(locked && isRoot)(`omp bearer parity: ${name}`, () => {
		test("same lookup order as the CLI", () => {
			const root = setUp(files);
			// The built-in dir is redirected into the fixture, so the host's own never takes part.
			const read = (path: string): string | null =>
				firstLine(path.startsWith(`${DEFAULT_TOKENS_DIR}/`) ? join(root, "builtin", path.slice(DEFAULT_TOKENS_DIR.length + 1)) : path);
			const vars = env(root);
			expect(cliBearer("omp", vars, read)).toBe(expected);
			expect(skillsBearer(vars, undefined, read)).toBe(expected);
			expect(statusBearer(vars, read)).toBe(expected);
		});

		// Rows that need a file in the built-in dir are covered by the redirected test only.
		const needsBuiltin = BUILTIN in files && expected === "from-builtin";
		test.skipIf(needsBuiltin)("same file reading as the CLI with each copy's own reader", async () => {
			const vars = env(setUp(files));
			// Without a configured dir the real built-in dir is consulted first.
			if (hostHasBuiltin && !vars.SUBSTRATE_TOKENS_DIR?.trim() && !vars.SUBSTRATE_TOKEN?.trim()) return;
			expect(cliBearer("omp", vars)).toBe(expected);
			expect(skillsBearer(vars)).toBe(expected);
			expect(await probedBearer(vars)).toBe(expected === null ? null : `Bearer ${expected}`);
		});
	});
}
