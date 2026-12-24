import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ingest, stagedPath } from "./openwiki-ingest.ts";

describe("exclusion rules", () => {
	test("secrets, env files, node_modules and hidden paths are never staged", () => {
		const excluded = [
			".env",
			".env.local",
			"infra/substrate.env",
			"certs/server.pem",
			"certs/server.key",
			"keys/id_ed25519",
			"gcp-credentials.json",
			"devnet-keypair.json",
			"config/secrets.yaml",
			"node_modules/pkg/index.js",
			"packages/cli/node_modules/pkg/index.js",
			".github/workflows/ci.yml",
			".planning/.env",
			".planning/secrets.json",
			"credentials.yaml",
			"credentials.txt",
			"token.json",
			"auth.json",
			"my-secrets.yaml",
			"service-account.json",
			"private-key.txt",
			"secrets/prod.yaml",
			"certs/server.crt",
			"certs/AuthKey.p8",
			"vpn/client.ovpn",
		];
		expect(excluded.filter((path) => stagedPath(path) !== null)).toEqual([]);
	});

	test(".planning is staged under a name the generator does not hide; source about secrets stays", () => {
		expect(stagedPath(".planning/phases/01/PLAN.md")).toBe("planning-docs/phases/01/PLAN.md");
		expect(stagedPath("packages/core/src/credentials.ts")).toBe("packages/core/src/credentials.ts");
		expect(stagedPath("docs/secrets.md")).toBe("docs/secrets.md");
		expect(stagedPath("packages/cli/src/token.ts")).toBe("packages/cli/src/token.ts");
		expect(stagedPath("packages/corpus/authority.json")).toBe("packages/corpus/authority.json");
	});
});

describe("watermark", () => {
	let root: string;
	let origin: string;
	let env: NodeJS.ProcessEnv;

	const git = (...args: string[]) => {
		const run = Bun.spawnSync(["git", "-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdout: "pipe", stderr: "pipe" });
		if (run.exitCode !== 0) throw new Error(run.stderr.toString());
		return run.stdout.toString().trim();
	};
	const commit = (path: string, content: string) => {
		mkdirSync(dirname(join(origin, path)), { recursive: true });
		writeFileSync(join(origin, path), content);
		git("add", "-f", path);
		git("commit", "-qm", path);
		return git("rev-parse", "HEAD");
	};
	const watermark = () => JSON.parse(readFileSync(join(root, "state", "state.json"), "utf8"));

	/** An OpenWiki that accepts a generation and then reports `finish`. */
	function fakeWiki(finish: "Completed" | "Failed" | "Processing" | "down") {
		const wiki = { finish, status: undefined as string | undefined, generations: [] as string[], refuse: false };
		const fetch = async (url: string): Promise<Response> => {
			const { pathname } = new URL(url);
			if (wiki.finish === "down") return new Response("unavailable", { status: 503 });
			if (pathname === "/api/auth/login") return Response.json({ success: true, data: { accessToken: "t" } });
			if (pathname === "/api/v1/repositories/list") {
				const items = wiki.status === undefined ? [] : [{ orgName: "o", repoName: "r", statusName: wiki.status, sourceTypeName: "LocalDirectory" }];
				if (wiki.status !== undefined) wiki.status = wiki.finish;
				return Response.json({ items });
			}
			if (wiki.refuse) return Response.json({ success: false, errorMessage: "path not allowed" });
			wiki.generations.push(pathname.split("/").at(-1) ?? "");
			wiki.status = "Pending";
			return Response.json({ success: true, id: "repo-1" });
		};
		return Object.assign(wiki, { deps: { fetch, sleep: async () => {} } });
	}

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "openwiki-ingest-"));
		origin = join(root, "origin");
		mkdirSync(origin);
		git("init", "-q", "-b", "main");
		env = {
			SUBSTRATE_OPENWIKI: "on",
			SUBSTRATE_OPENWIKI_URL: "https://wiki.invalid",
			SUBSTRATE_OPENWIKI_EMAIL: "bot@example.invalid",
			SUBSTRATE_OPENWIKI_PASSWORD: "not-a-real-password",
			SUBSTRATE_OPENWIKI_REPO: "o/r",
			SUBSTRATE_OPENWIKI_REPO_URL: origin,
			SUBSTRATE_OPENWIKI_STATE_DIR: join(root, "state"),
			SUBSTRATE_OPENWIKI_WAIT_S: "60",
		};
	});

	afterEach(() => rmSync(root, { recursive: true, force: true }));

	test("advances on success, skips the same head, and re-ingests when main moves", async () => {
		commit(".planning/PLAN.md", "plan\n");
		commit(".env", "A=1\n");
		const first = commit("src/a.ts", "export const a = 1;\n");
		const wiki = fakeWiki("Completed");

		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(watermark().sha).toBe(first);
		const source = join(root, "state", "source");
		expect(readFileSync(join(source, "planning-docs", "PLAN.md"), "utf8")).toBe("plan\n");
		expect(existsSync(join(source, ".env"))).toBe(false);

		expect(await ingest(env, {}, wiki.deps)).toBe("up-to-date");
		expect(wiki.generations).toEqual(["submit-local"]);

		git("rm", "-q", "src/a.ts");
		const second = commit("src/b.ts", "export const b = 2;\n");
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(watermark().sha).toBe(second);
		expect(wiki.generations).toEqual(["submit-local", "regenerate"]);
		expect(existsSync(join(source, "src", "a.ts"))).toBe(false);
		expect(existsSync(join(source, "src", "b.ts"))).toBe(true);
	});

	test("an unreachable server and a failed generation leave the watermark unchanged", async () => {
		const first = commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		await ingest(env, {}, wiki.deps);
		commit("b.md", "b\n");

		wiki.finish = "down";
		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("503");
		expect(watermark()).toEqual({ sha: first });

		wiki.finish = "Failed";
		wiki.status = "Completed";
			expect(await ingest(env, {}, wiki.deps)).toBe("failed");
		expect(watermark().sha).toBe(first);

		// A failed commit is not regenerated on every timer tick.
		expect(await ingest(env, {}, wiki.deps)).toBe("failed");
		expect(wiki.generations).toEqual(["submit-local", "regenerate"]);
	});

	test("a generation that outlives the wait advances the watermark only once it is seen to finish", async () => {
		const head = commit("a.md", "a\n");
		const wiki = fakeWiki("Processing");

		expect(await ingest(env, {}, wiki.deps)).toBe("pending");
		expect(watermark().sha).toBeUndefined();

		wiki.finish = "Completed";
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(watermark()).toEqual({ sha: head });
		expect(wiki.generations).toEqual(["submit-local"]);
	});

	test("regenerates an ingested head when OpenWiki no longer holds a completed wiki", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		await ingest(env, {}, wiki.deps);

		wiki.status = undefined;
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		wiki.status = "Failed";
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(wiki.generations).toEqual(["submit-local", "submit-local", "regenerate"]);
	});

	test("a refused submission is reported and records no pending generation", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		wiki.refuse = true;

		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("path not allowed");
		expect(existsSync(join(root, "state", "state.json"))).toBe(false);
	});

	test("a dry run lists only what staging would write", async () => {
		commit("big.txt", "a".repeat(1_048_577));
		commit("bin.dat", "a\0b");
		commit("a.md", "a\n");
		const lines: string[] = [];

		expect(await ingest(env, { dryRun: true }, { log: (line) => lines.push(line) })).toBe("dry-run");
		expect(lines.slice(0, -1)).toEqual(["a.md"]);
	});

	test("the login is never sent over plain http to another host", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");

		await expect(ingest({ ...env, SUBSTRATE_OPENWIKI_URL: "http://wiki.invalid" }, {}, wiki.deps)).rejects.toThrow("https");
		expect(await ingest({ ...env, SUBSTRATE_OPENWIKI_URL: "http://127.0.0.1:8080" }, {}, wiki.deps)).toBe("ingested");
	});

	test("does nothing while the flag is unset", async () => {
		expect(await ingest({ ...env, SUBSTRATE_OPENWIKI: undefined }, {}, {})).toBe("off");
		expect(existsSync(join(root, "state"))).toBe(false);
	});
});
