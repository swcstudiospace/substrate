import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ingest, lockStateDir, stagedPath } from "./openwiki-ingest.ts";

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
			"config/api_key.json",
			"apikey.txt",
			"oauth.json",
			"passwd.yaml",
			"db-pwd.ini",
			"certs/prod.pem.bak",
			"token.json ",
			"infra/substrate.env.old",
			"secrets/config.ts",
			"config/accessToken.json",
			"AuthTokens.json",
			"PasswordStore.json",
			"keyPair.json",
			"usertoken.json",
			"mypassword.yaml",
			"mysecrets/prod.yaml",
			"deploy/prod.env.local",
			"deploy/kubeconfig.yaml",
			"certs/keys.jwk",
			"certs/server.pem.txt",
			"secret.json.",
		];
		expect(excluded.filter((path) => stagedPath(path) !== null)).toEqual([]);
	});

	test(".planning is staged under a name the generator does not hide; source about secrets stays", () => {
		expect(stagedPath(".planning/phases/01/PLAN.md")).toBe("planning-docs/phases/01/PLAN.md");
		expect(stagedPath("packages/core/src/credentials.ts")).toBe("packages/core/src/credentials.ts");
		expect(stagedPath("docs/secrets.md")).toBe("docs/secrets.md");
		expect(stagedPath("docs/secrets/rotation.md")).toBe("docs/secrets/rotation.md");
		expect(stagedPath("packages/cli/src/token.ts")).toBe("packages/cli/src/token.ts");
		expect(stagedPath("packages/corpus/authority.json")).toBe("packages/corpus/authority.json");
		expect(stagedPath("models/tokenizer.json")).toBe("models/tokenizer.json");
		expect(stagedPath("src/env.test.ts")).toBe("src/env.test.ts");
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
		writeFileSync(join(origin, path), content); // a real commit: the script reads git objects, never this worktree
		git("add", "-f", path);
		git("commit", "-qm", path);
		return git("rev-parse", "HEAD");
	};
	const watermark = () => JSON.parse(readFileSync(join(root, "state", "state.json"), "utf8"));

	/** An OpenWiki that accepts a generation and then reports `finish`. */
	function fakeWiki(finish: "Completed" | "Failed" | "Processing" | "down") {
		const wiki = {
			finish,
			status: undefined as string | undefined,
			generations: [] as string[],
			refuse: false,
			id: "repo-1" as string | number,
			orgName: "o",
			repoName: "r",
			sourceType: "LocalDirectory",
			/** The path the registration imports. */
			localPath: join(root, "state", "source"),
			token: "t",
			isPublic: false,
			/** Unrelated repositories listed ahead of the target. */
			others: 0,
			regenerated: [] as unknown[],
		};
		const fetch = async (url: string, init: RequestInit): Promise<Response> => {
			const { pathname, searchParams } = new URL(url);
			// Every request is bounded and never follows a redirect with the credentials.
			if (!init.signal || init.redirect !== "error") throw new Error("unsafe request");
			if (wiki.finish === "down") return new Response("unavailable", { status: 503 });
			if (pathname === "/api/auth/login") return Response.json({ success: true, data: { accessToken: wiki.token } });
			if (pathname === "/api/v1/repositories/list") {
				const all: object[] = Array.from({ length: wiki.others }, (_, i) => ({ orgName: "o", repoName: `r-${i}` }));
				if (wiki.status !== undefined) {
					const { orgName, repoName, isPublic } = wiki;
					const sourceLocation = `local::${Buffer.from(wiki.localPath).toString("base64")}`;
					all.push({ orgName, repoName, isPublic, sourceLocation, statusName: wiki.status, sourceTypeName: wiki.sourceType });
				}
				const size = Number(searchParams.get("pageSize"));
				const start = (Number(searchParams.get("page")) - 1) * size;
				const items = all.slice(start, start + size);
				if (wiki.status !== undefined && start + size >= all.length) wiki.status = wiki.finish;
				return Response.json({ items, total: all.length });
			}
			if (wiki.refuse) return Response.json({ success: false, errorMessage: "path not allowed" });
			const action = pathname.split("/").at(-1) ?? "";
			wiki.generations.push(action);
			if (action === "regenerate") wiki.regenerated.push(JSON.parse(String(init.body)));
			else wiki.localPath = JSON.parse(String(init.body)).localPath;
			wiki.status = "Pending";
			return Response.json({ success: true, id: wiki.id });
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
		const wiki = fakeWiki("Completed"); // the busy, refused-registration and refused-login paths have their own tests below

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

	test("records each publication in the state directory log, and only outcomes for a non-publishing run", async () => {
		commit("src/a.ts", "export const a = 1;\n");
		const wiki = fakeWiki("Completed");
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		const lines = readFileSync(join(root, "state", "publications.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
		expect(lines.map((line) => line.phase)).toEqual(["staged", "outcome"]);
		expect(lines[0].stagedFiles).toBeGreaterThan(0);
		expect(lines[0].tree).toBe(join(root, "state"));
		expect(typeof lines[0].actor).toBe("string");
		expect(lines[0].actor.length).toBeGreaterThan(0);
		expect(lines[1].outcome).toBe("ingested");
		expect(await ingest(env, {}, wiki.deps)).toBe("up-to-date");
		const after = readFileSync(join(root, "state", "publications.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
		expect(after).toHaveLength(3);
		expect(after[2].phase).toBe("outcome");
		expect(after[2].outcome).toBe("up-to-date");
	});

	test("removes a crashed run staging leftover and names other strays in the log", async () => {
		commit("src/a.ts", "export const a = 1;\n");
		const stateDir = join(root, "state");
		mkdirSync(join(stateDir, "source.next"), { recursive: true });
		writeFileSync(join(stateDir, "source.next", "partial.ts"), "partial\n");
		writeFileSync(join(stateDir, "mystery.txt"), "stray\n");
		writeFileSync(join(stateDir, "state.json.tmp"), "{}\n");
		const wiki = fakeWiki("Completed");
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(existsSync(join(stateDir, "source.next"))).toBe(false);
		const lines = readFileSync(join(stateDir, "publications.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
		expect(lines[0].strays.sort()).toEqual(["mystery.txt", "state.json.tmp"]);
	});

	test("a run that finds the lock held stops as busy and leaves the other run's staging tree alone", async () => {
		commit("src/a.ts", "export const a = 1;\n");
		const stateDir = join(root, "state");
		mkdirSync(join(stateDir, "source.next"), { recursive: true });
		writeFileSync(join(stateDir, "source.next", "partial.ts"), "partial\n");
		const other = lockStateDir(stateDir); // held as another run holds it: flock on its own descriptor
		if ("holder" in other) throw new Error(`the lock should be free, not held by ${other.holder}`);
		const wiki = fakeWiki("Completed");
		try {
			expect(await ingest(env, {}, wiki.deps)).toBe("busy");
		} finally {
			other.release();
		}
		expect(readFileSync(join(stateDir, "source.next", "partial.ts"), "utf8")).toBe("partial\n");
		expect(wiki.generations).toEqual([]);

		// A crashed holder whose pid now belongs to a live process: the pid decides nothing, the lock is free.
		writeFileSync(join(stateDir, "ingest.lock"), `${process.pid}\n`);
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(existsSync(join(stateDir, "source.next"))).toBe(false);
		expect(readFileSync(join(stateDir, "ingest.lock"), "utf8")).toBe(""); // released: kept in place, emptied
	});

	test("an existing publication log with broader permissions is narrowed to owner-only on append", async () => {
		commit("src/a.ts", "export const a = 1;\n");
		const stateDir = join(root, "state");
		mkdirSync(stateDir, { recursive: true });
		writeFileSync(join(stateDir, "publications.jsonl"), "");
		chmodSync(join(stateDir, "publications.jsonl"), 0o644);
		expect(await ingest(env, {}, fakeWiki("Completed").deps)).toBe("ingested");
		expect(statSync(join(stateDir, "publications.jsonl")).mode & 0o777).toBe(0o600);
	});

	test("a dry run records its outcome, leaves a staging leftover in place, and survives an unwritable log", async () => {
		const head = commit("a.md", "a\n");
		const stateDir = join(root, "state");
		mkdirSync(join(stateDir, "source.next"), { recursive: true });
		expect(await ingest(env, { dryRun: true })).toBe("dry-run");
		expect(existsSync(join(stateDir, "source.next"))).toBe(true);
		const [line] = readFileSync(join(stateDir, "publications.jsonl"), "utf8").trim().split("\n").map((entry) => JSON.parse(entry));
		expect(line).toMatchObject({ phase: "outcome", outcome: "dry-run", sha: head, strays: ["source.next"] });

		rmSync(join(stateDir, "publications.jsonl"));
		mkdirSync(join(stateDir, "publications.jsonl")); // appending to a directory fails, whoever runs the test
		const logged: string[] = [];
		expect(await ingest(env, { dryRun: true }, { log: (entry) => logged.push(entry) })).toBe("dry-run");
		expect(logged.at(-1)).toBe("warning: the publication log could not be written");
	});

	test("a publication whose staged record cannot be written is refused and leaves the watermark unchanged", async () => {
		const first = commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		commit("b.md", "b\n");
		const publications = join(root, "state", "publications.jsonl");
		rmSync(publications);
		mkdirSync(publications); // appending to a directory fails, whoever runs the test
		const logged: string[] = [];

		await expect(ingest(env, {}, { ...wiki.deps, log: (entry) => logged.push(entry) })).rejects.toThrow();
		expect(wiki.generations).toEqual(["submit-local"]);
		expect(watermark()).toEqual({ sha: first });
		expect(logged.at(-1)).toBe("warning: the publication log could not be written");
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

	test("a refused submission is reported, records its failed outcome, and records no pending generation", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		wiki.refuse = true;

		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("path not allowed");
		expect(existsSync(join(root, "state", "state.json"))).toBe(false);
		const lines = readFileSync(join(root, "state", "publications.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
		expect(lines.map((line) => [line.phase, line.outcome])).toEqual([["staged", undefined], ["outcome", "failed"]]);
	});

	test("a dry run lists only what staging would write", async () => {
		commit("big.txt", "a".repeat(1_048_577));
		commit("bin.dat", "a\0b");
		writeFileSync(join(origin, "latin1.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
		git("add", "latin1.txt");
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

	test("finds the registration past the first page, in any case, and regenerates it under its stored name", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		Object.assign(wiki, { status: "Completed", others: 150, orgName: "O", repoName: "R" });

		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(wiki.generations).toEqual(["regenerate"]);
		expect(wiki.regenerated).toEqual([{ owner: "O", repo: "R" }]);
	});

	test("a numeric repository id is an accepted submission", async () => {
		const head = commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		wiki.id = 123;

		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(watermark()).toEqual({ sha: head });
	});

	test("a public or non-local registration is refused, and a running generation is left alone", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");

		Object.assign(wiki, { status: "Completed", isPublic: true });
		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("private");
		Object.assign(wiki, { status: "Completed", isPublic: false, sourceType: "Git" });
		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("Git import");
		Object.assign(wiki, { status: "Processing", finish: "Processing", sourceType: "LocalDirectory" });
		expect(await ingest(env, {}, wiki.deps)).toBe("busy");

		expect(wiki.generations).toEqual([]);
		expect(existsSync(join(root, "state", "state.json"))).toBe(false);
	});

	test("a registration that imports another directory is never regenerated", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		Object.assign(wiki, { status: "Completed", localPath: "/etc" });

		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("does not import");
		expect(wiki.generations).toEqual([]);

		// The same directory spelled with a trailing slash is the same import.
		Object.assign(wiki, { status: "Completed", localPath: `${join(root, "state", "source")}/` });
		expect(await ingest(env, {}, wiki.deps)).toBe("ingested");
		expect(wiki.generations).toEqual(["regenerate"]);
	});

	test("a login that yields no token stops before any repository call", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		wiki.token = "";

		await expect(ingest(env, {}, wiki.deps)).rejects.toThrow("no access token");
		expect(wiki.generations).toEqual([]);
	});

	test("staging that fails midway keeps the previous tree", async () => {
		commit("a.md", "a\n");
		const wiki = fakeWiki("Completed");
		await ingest(env, {}, wiki.deps);
		const oid = git("rev-parse", "HEAD:a.md");
		rmSync(join(root, "state", "mirror.git", "objects", oid.slice(0, 2), oid.slice(2)));

		await expect(ingest(env, { force: true }, wiki.deps)).rejects.toThrow("no blob");
		expect(readFileSync(join(root, "state", "source", "a.md"), "utf8")).toBe("a\n");
	});

	test("the state directory is closed to other users", async () => {
		commit("a.md", "a\n");
		await ingest(env, {}, fakeWiki("Completed").deps);

		expect(statSync(join(root, "state")).mode & 0o077).toBe(0);
	});

	test("a credential in a configured URL is refused without being repeated", async () => {
		const wiki = fakeWiki("Completed");
		for (const override of [
			{ SUBSTRATE_OPENWIKI_REPO_URL: "https://bot:hunter2@git.invalid/o/r.git" },
			{ SUBSTRATE_OPENWIKI_REPO_URL: "https://hunter2@git.invalid/o/r.git" },
			{ SUBSTRATE_OPENWIKI_URL: "https://bot:hunter2@wiki.invalid" },
		]) {
			const error = await ingest({ ...env, ...override }, {}, wiki.deps).then(String, String);
			expect(error).toContain("credentials");
			expect(error).not.toContain("hunter2");
		}
	});

	test("command and plaintext git transports and a malformed slug are refused", async () => {
		const wiki = fakeWiki("Completed");

		await expect(ingest({ ...env, SUBSTRATE_OPENWIKI_REPO_URL: "ext::sh -c true" }, {}, wiki.deps)).rejects.toThrow("not allowed");
		await expect(ingest({ ...env, SUBSTRATE_OPENWIKI_REPO_URL: "http://127.0.0.1:1/o/r.git" }, {}, wiki.deps)).rejects.toThrow("not allowed");
		await expect(ingest({ ...env, SUBSTRATE_OPENWIKI_REPO: "o/r?x" }, {}, wiki.deps)).rejects.toThrow("owner/name");
	});

	test("does nothing while the flag is unset", async () => {
		expect(await ingest({ ...env, SUBSTRATE_OPENWIKI: undefined }, {}, {})).toBe("off");
		expect(existsSync(join(root, "state"))).toBe(false);
	});
});
