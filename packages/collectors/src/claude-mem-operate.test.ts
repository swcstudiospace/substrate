import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyProfile, checkProfile, profileFrom, type Profile, SILENCE_WINDOW_MS, wantedSettings } from "./claude-mem-profile.ts";
import { discoverProjects, mergeEnv, ownedBy, renderService, withTokensDir, repoFromOrigin } from "./claude-mem-service.ts";

const NOW = Date.parse("2026-12-28T06:00:00.000Z");
const profile: Profile = { llmUrl: "http://model.test/v1", llmModel: "distil:latest" };
let dataDir = "";

beforeEach(() => {
	dataDir = mkdtempSync(join(tmpdir(), "claude-mem-profile-"));
});
afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
});

const json = (path: string): Record<string, unknown> => JSON.parse(readFileSync(join(dataDir, path), "utf8")) as Record<string, unknown>;

/** A database with the two tables the flow check reads. */
function activity(prompts: number, notes: number, at = NOW - 1000): void {
	const db = new Database(join(dataDir, "claude-mem.db"), { create: true });
	db.run("CREATE TABLE user_prompts (created_at_epoch INTEGER NOT NULL)");
	db.run("CREATE TABLE observations (created_at_epoch INTEGER NOT NULL)");
	for (let i = 0; i < prompts; i += 1) db.query("INSERT INTO user_prompts VALUES (?)").run(at);
	for (let i = 0; i < notes; i += 1) db.query("INSERT INTO observations VALUES (?)").run(at);
	db.close();
}

const healthy = async (url: string): Promise<Response> => Response.json(url.endsWith("/models") ? { data: [{ id: profile.llmModel }] } : { status: "ok" });

const failed = async (fetcher = healthy): Promise<string[]> => (await checkProfile({ dataDir }, profile, { fetch: fetcher, now: NOW })).filter((finding) => !finding.ok).map((finding) => finding.name);

describe("the claude-mem profile", () => {
	test("needs a server address and a model, and assumes neither", () => {
		expect(profileFrom({})).toContain("SUBSTRATE_CLAUDE_MEM_LLM_URL");
		expect(profileFrom({ SUBSTRATE_CLAUDE_MEM_LLM_URL: "http://model.test/v1/" })).toContain("SUBSTRATE_CLAUDE_MEM_LLM_MODEL");
		expect(profileFrom({ SUBSTRATE_CLAUDE_MEM_LLM_URL: "http://model.test/v1/", SUBSTRATE_CLAUDE_MEM_LLM_MODEL: "distil:latest" })).toEqual(profile);
		expect(profileFrom({ SUBSTRATE_CLAUDE_MEM_LLM_URL: "http://exa mple.test/v1", SUBSTRATE_CLAUDE_MEM_LLM_MODEL: "distil:latest" })).toContain("SUBSTRATE_CLAUDE_MEM_LLM_URL");
		expect(profileFrom({ SUBSTRATE_CLAUDE_MEM_LLM_URL: "http://exa\u0007mple.test/v1", SUBSTRATE_CLAUDE_MEM_LLM_MODEL: "distil:latest" })).toContain("SUBSTRATE_CLAUDE_MEM_LLM_URL");
		expect(profileFrom({ SUBSTRATE_CLAUDE_MEM_LLM_URL: "http://model.test/v1", SUBSTRATE_CLAUDE_MEM_LLM_MODEL: "distil latest" })).toContain("SUBSTRATE_CLAUDE_MEM_LLM_MODEL");
		expect(profileFrom({ SUBSTRATE_CLAUDE_MEM_LLM_URL: "http://model.test/v1", SUBSTRATE_CLAUDE_MEM_LLM_MODEL: "distil\nlatest" })).toContain("SUBSTRATE_CLAUDE_MEM_LLM_MODEL");
	});

	test("writes its own keys, keeps the rest, copies the old file and is idempotent", () => {
		writeFileSync(join(dataDir, "settings.json"), JSON.stringify({ CLAUDE_MEM_PROVIDER: "claude", CLAUDE_MEM_MODE: "code" }));
		expect(applyProfile({ dataDir }, profile)).toContain("CLAUDE_MEM_PROVIDER");
		expect(json("settings.json")).toEqual({ ...wantedSettings(profile), CLAUDE_MEM_MODE: "code" });
		expect(json("settings.json.before-substrate")).toEqual({ CLAUDE_MEM_PROVIDER: "claude", CLAUDE_MEM_MODE: "code" });
		expect(json("telemetry.json")).toEqual({ enabled: false });
		expect(applyProfile({ dataDir }, profile)).toEqual([]);
		applyProfile({ dataDir }, { ...profile, llmModel: "other:latest" });
		expect(json("settings.json.before-substrate")["CLAUDE_MEM_PROVIDER"]).toBe("claude");
	});

	test("a dry run writes nothing, and a damaged file is never overwritten", () => {
		expect(applyProfile({ dataDir }, profile, { dryRun: true })).not.toEqual([]);
		expect(() => json("settings.json")).toThrow();
		writeFileSync(join(dataDir, "settings.json"), "{not json");
		expect(() => applyProfile({ dataDir }, profile)).toThrow();
		expect(readFileSync(join(dataDir, "settings.json"), "utf8")).toBe("{not json");
	});

	test("passes when notes are flowing", async () => {
		applyProfile({ dataDir }, profile);
		activity(3, 2);
		expect(await failed()).toEqual([]);
	});

	test("fails when prompts arrive and no note does, but not for old or no prompts", async () => {
		applyProfile({ dataDir }, profile);
		activity(3, 0);
		expect(await failed()).toEqual(["notes"]);
		rmSync(join(dataDir, "claude-mem.db"));
		activity(3, 0, NOW - SILENCE_WINDOW_MS - 1);
		expect(await failed()).toEqual([]);
	});

	test("does not hold prompts from before the running worker against it", async () => {
		applyProfile({ dataDir }, profile);
		activity(3, 0, NOW - 60_000);
		writeFileSync(join(dataDir, "worker.pid"), JSON.stringify({ port: 37700, startedAt: new Date(NOW - 30_000).toISOString() }));
		expect(await failed()).toEqual([]);
		writeFileSync(join(dataDir, "worker.pid"), JSON.stringify({ port: 37700, startedAt: new Date(NOW - 90_000).toISOString() }));
		expect(await failed()).toEqual(["notes"]);
	});

	test("names an unreachable model server, a missing model and drifted settings", async () => {
		applyProfile({ dataDir }, profile);
		activity(0, 0);
		expect(
			await failed(async (url) => {
				if (url.endsWith("/models")) throw new Error("connect refused");
				return Response.json({ status: "ok" });
			}),
		).toEqual(["model"]);
		expect(await failed(async (url) => Response.json(url.endsWith("/models") ? { data: [] } : { status: "ok" }))).toEqual(["model"]);
		writeFileSync(join(dataDir, "settings.json"), JSON.stringify({ ...wantedSettings(profile), CLAUDE_MEM_AUTO_UPDATE: "true" }));
		expect(await failed()).toEqual(["settings"]);
	});
});

describe("the bridge service", () => {
	const origins: Record<string, string> = {
		"/r/substrate": "https://github.com/acme/substrate.git",
		"/r/Core": "git@github.com:Acme/core",
		"/r/elsewhere": "https://gitlab.com/acme/elsewhere.git",
		"/r/with space": "https://github.com/acme/spaced",
	};
	const discover = (folders: string[]) => discoverProjects(folders, (folder) => origins[folder] ?? null);

	test("reads owner/repo from the github origin forms only", () => {
		expect(repoFromOrigin("ssh://git@github.com/acme/x.git")).toBe("acme/x");
		expect(repoFromOrigin("https://token@github.com/acme/x/")).toBe("acme/x");
		expect(repoFromOrigin("https://github.com.evil.test/acme/x")).toBeNull();
		expect(repoFromOrigin("/srv/git/x")).toBeNull();
	});

	test("maps each project folder to its repository and says what it left out", () => {
		const found = discover(Object.keys(origins).concat("/r/not-a-checkout"));
		expect(found.projects).toEqual([
			{ name: "Core", repo: "Acme/core" },
			{ name: "substrate", repo: "acme/substrate" },
		]);
		expect(found.skipped).toHaveLength(2);
	});

	test("keeps only the named owners' repositories", () => {
		const found = ownedBy(discover(["/r/substrate", "/r/Core"]), ["ACME"]);
		expect(found.projects).toHaveLength(2);
		const none = ownedBy(discover(["/r/substrate"]), ["someone-else"]);
		expect(none.projects).toEqual([]);
		expect(none.skipped.at(-1)).toContain("another owner");
	});

	test("a folder name claimed by two repositories is left out", () => {
		const found = discoverProjects(["/a/app", "/b/APP"], (folder) => (folder === "/a/app" ? "https://github.com/acme/one" : "https://github.com/acme/two"));
		expect(found.projects).toEqual([]);
		expect(found.skipped[0]).toContain("two repositories");
	});

	test("writes a unit that runs the watcher with the map in a separate env file", () => {
		const files = renderService(discover(["/r/substrate"]), { bun: "/usr/bin/bun", checkout: "/r/substrate", envPath: "/home/u/.config/substrate/claude-mem.env", stateDir: "/home/u/.local/state/substrate" });
		expect(files.env).toContain('SUBSTRATE_CLAUDE_MEM_PROJECTS="substrate=acme/substrate"');
		expect(files.unit).toContain("ExecStart=/usr/bin/bun /r/substrate/packages/collectors/src/claude-mem.ts --watch");
		expect(files.unit).toContain("RestartPreventExitStatus=2");
		expect(files.unit).not.toContain("acme/substrate");
	});

	test("a reinstall keeps the operator's own lines in the env file", () => {
		const merged = mergeEnv('SUBSTRATE_URL="http://substrate.test"\nSUBSTRATE_CLAUDE_MEM_PROJECTS="old=a/b"\n', 'SUBSTRATE_CLAUDE_MEM_PROJECTS="new=a/c"\n');
		expect(merged).toBe('SUBSTRATE_URL="http://substrate.test"\nSUBSTRATE_CLAUDE_MEM_PROJECTS="new=a/c"\n');
	});

	test("plan follows a symlinked checkout and shows skipped reasons when rendering fails", () => {
		const gitCheckout = (dir: string, origin: string): void => {
			mkdirSync(dir, { recursive: true });
			for (const args of [["init", "-q", dir], ["-C", dir, "remote", "add", "origin", origin]] as const) {
				const result = spawnSync("git", [...args], { encoding: "utf8" });
				if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr}`);
			}
		};
		const plan = (repos: string) =>
			Bun.spawnSync([process.execPath, join(import.meta.dir, "claude-mem-service.ts"), "plan", "--repos", repos], { env: process.env });
		const linkedRepos = join(dataDir, "linked-repos");
		mkdirSync(linkedRepos, { recursive: true });
		gitCheckout(join(dataDir, "real-checkout"), "https://github.com/acme/substrate.git");
		symlinkSync(join(dataDir, "real-checkout"), join(linkedRepos, "symlinked"), "dir");
		const linked = plan(linkedRepos);
		expect(linked.exitCode).toBe(0);
		expect(linked.stdout.toString()).toContain("symlinked -> acme/substrate");
		const clashedRepos = join(dataDir, "clashed-repos");
		gitCheckout(join(clashedRepos, "App"), "https://github.com/acme/one.git");
		gitCheckout(join(clashedRepos, "app"), "https://github.com/acme/two.git");
		const clashed = plan(clashedRepos);
		expect(clashed.exitCode).toBe(1);
		expect(clashed.stdout.toString()).toContain("two repositories use this folder name");
		expect(clashed.stderr.toString()).toContain("no project");
	});

	test("install refuses to guess whose repositories to forward", () => {
		const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "claude-mem-service.ts"), "install", "--repos", dataDir], { env: { ...process.env, HOME: dataDir } });
		expect(result.exitCode).toBe(2);
		expect(result.stderr.toString()).toContain("--owner");
	});

	test("names the user's tokens folder unless the operator already said where a token is", () => {
		const ours = 'SUBSTRATE_STATE_DIR="/s"\n';
		expect(withTokensDir("", ours, "/home/u/.config/substrate/tokens")).toBe(`${ours}SUBSTRATE_TOKENS_DIR="/home/u/.config/substrate/tokens"\n`);
		for (const existing of ['SUBSTRATE_TOKENS_DIR="/elsewhere"', 'SUBSTRATE_TOKEN_FILE="/f"', "SUBSTRATE_TOKEN=x"]) {
			expect(withTokensDir(existing, ours, "/t")).toBe(ours);
		}
		expect(withTokensDir("", ours, null)).toBe(ours);
	});

	test("refuses an empty map and a path systemd would split", () => {
		const options = { bun: "/usr/bin/bun", checkout: "/r/substrate", envPath: "/e", stateDir: "/s" };
		expect(() => renderService({ projects: [], skipped: [] }, options)).toThrow("no project");
		expect(() => renderService(discover(["/r/substrate"]), { ...options, checkout: "/r/my checkout" })).toThrow("unit file");
	});
});
