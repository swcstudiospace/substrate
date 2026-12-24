#!/usr/bin/env bun
/**
 * Ingest this repository into OpenWiki (the OpenDeepWiki service Ultrathink
 * vendors in `kb/`), once per origin/main commit. docs/openwiki.md.
 *
 * The tracked files of main are staged into a plain directory that OpenWiki
 * imports as a "local directory" repository, then its documents are
 * (re)generated. The watermark advances only when OpenWiki reports the
 * generation Completed. Off unless SUBSTRATE_OPENWIKI=on.
 *
 *   bun scripts/openwiki-ingest.ts [--dry-run] [--force]
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { redact } from "../packages/mcp-server/src/redact.ts";

const MAX_FILE_BYTES = 1_048_576;
/** Blob bytes one `git cat-file --batch` may return; it is buffered whole. */
const BATCH_BYTES = 32 * MAX_FILE_BYTES;
const HTTP_TIMEOUT_MS = 60_000;
const GIT_TIMEOUT_MS = 300_000;
const POLL_MS = 30_000;
/** Env, key, certificate and keystore files, excluded by name alone. */
const KEY_FILE = /\.(?:env|pem|key|p8|p12|pfx|p7b|p7c|crt|cer|der|jks|keystore|ppk|ovpn|kdbx|asc|gpg)$|^id_(?:rsa|dsa|ed25519|ecdsa)|^(?:kubeconfig|htpasswd)$/i;
/** Data, config and extensionless files: where a secret is stored rather than handled or described. */
const DATA_FILE = /^[^.]+$|\.(?:json|jsonc|ya?ml|toml|txt|ini|cfg|conf|properties|xml|csv|tsv)$/i;
const SECRET_WORD = /credential|secret|keypair|private[-_]?key|service[-_]?account|(?<![a-z])(?:tokens?|auth|passwords?)(?![a-z])/i;
const SECRET_DIR = /^(?:secrets?|credentials)$/i;
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * Where a tracked file is staged, or null when it must not leave the mirror.
 * OpenWiki's generator skips every dot-prefixed path, so `.planning/` is staged
 * as `planning-docs/`; all other hidden paths (`.env*` among them) are left out.
 */
export function stagedPath(path: string): string | null {
	const segments = path.split("/");
	if (segments[0] === ".planning") segments[0] = "planning-docs";
	if (segments.some((segment) => segment === "node_modules" || segment.startsWith("."))) return null;
	const name = segments.at(-1) ?? "";
	if (KEY_FILE.test(name)) return null;
	if (DATA_FILE.test(name) && (SECRET_WORD.test(name) || segments.slice(0, -1).some((segment) => SECRET_DIR.test(segment)))) return null;
	return segments.join("/");
}

export interface State {
	/** The watermark: the last commit OpenWiki finished generating. */
	sha?: string | undefined;
	/** A generation that was accepted and has not been seen to finish. */
	pendingSha?: string | undefined;
	/** A commit whose generation failed; not retried without --force. */
	failedSha?: string | undefined;
}

export type Outcome = "off" | "dry-run" | "up-to-date" | "ingested" | "busy" | "pending" | "failed";

export interface Deps {
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	sleep?: (ms: number) => Promise<void>;
	log?: (line: string) => void;
}

interface Config {
	url: string;
	email: string;
	password: string;
	owner: string;
	name: string;
	repoUrl: string;
	stateDir: string;
	serverPath: string;
	polls: number;
}

interface WikiRepo {
	status: string;
	sourceType: string;
}

function required(value: string | undefined, name: string): string {
	const trimmed = value?.trim();
	if (!trimmed) throw new Error(`${name} is not set (docs/openwiki.md)`);
	return trimmed;
}

/** The login and its bearer token cross this URL, so plain http is accepted only on this host. */
function secureUrl(value: string): string {
	const { protocol, hostname } = new URL(value);
	if (protocol !== "https:" && !(protocol === "http:" && LOOPBACK.test(hostname))) {
		throw new Error("SUBSTRATE_OPENWIKI_URL must be https, or http on loopback (docs/openwiki.md)");
	}
	return value.replace(/\/+$/, "");
}

function loadConfig(env: NodeJS.ProcessEnv, dryRun: boolean): Config {
	const slug = env.SUBSTRATE_OPENWIKI_REPO?.trim() || "swcstudiospace/agent-substrate";
	const [owner, name, ...rest] = slug.split("/");
	if (!owner || !name || rest.length > 0) throw new Error("SUBSTRATE_OPENWIKI_REPO must be owner/name");
	const stateDir = env.SUBSTRATE_OPENWIKI_STATE_DIR?.trim() || "/var/lib/substrate/openwiki";
	const waitS = Number(env.SUBSTRATE_OPENWIKI_WAIT_S?.trim() || "3600");
	// A dry run never talks to the server, so it needs no address or login.
	const server = (value: string | undefined, key: string): string => (dryRun ? "" : required(value, key));
	return {
		url: dryRun ? "" : secureUrl(required(env.SUBSTRATE_OPENWIKI_URL, "SUBSTRATE_OPENWIKI_URL")),
		email: server(env.SUBSTRATE_OPENWIKI_EMAIL, "SUBSTRATE_OPENWIKI_EMAIL"),
		password: server(env.SUBSTRATE_OPENWIKI_PASSWORD, "SUBSTRATE_OPENWIKI_PASSWORD"),
		owner,
		name,
		repoUrl: env.SUBSTRATE_OPENWIKI_REPO_URL?.trim() || `https://github.com/${slug}.git`,
		stateDir,
		serverPath: env.SUBSTRATE_OPENWIKI_SERVER_PATH?.trim() || join(stateDir, "source"),
		polls: Math.ceil((Number.isFinite(waitS) && waitS > 0 ? waitS : 3600) / (POLL_MS / 1000)),
	};
}

function git(args: string[], stdin?: Buffer): Buffer {
	const run = Bun.spawnSync(["git", ...args], {
		stdin,
		stdout: "pipe",
		stderr: "pipe",
		timeout: GIT_TIMEOUT_MS,
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
	});
	if (run.exitCode !== 0) throw new Error(redact(`git ${args.join(" ")} failed: ${run.stderr.toString()}`).slice(0, 400));
	return run.stdout;
}

/** Fetch main into a private bare mirror (never a checkout) and return its head. */
function syncMirror(config: Config): { mirror: string; head: string } {
	const mirror = join(config.stateDir, "mirror.git");
	if (!existsSync(join(mirror, "HEAD"))) {
		mkdirSync(config.stateDir, { recursive: true });
		git(["init", "--bare", "--quiet", mirror]);
		// History may hold what HEAD no longer does, and the state dir is readable by the server.
		chmodSync(mirror, 0o700);
	}
	// `--`: a configured URL that starts with a dash must not be read as a git option.
	git(["-C", mirror, "fetch", "--quiet", "--no-tags", "--", config.repoUrl, "+refs/heads/main:refs/heads/main"]);
	return { mirror, head: git(["-C", mirror, "rev-parse", "refs/heads/main"]).toString().trim() };
}

interface Blob {
	oid: string;
	path: string;
}

/**
 * What staging a commit writes: its regular files, less the excluded, oversized and binary ones.
 * Symlinks and submodules are dropped. Sizes come from the tree, so an oversized blob is never read.
 */
function* stageable(mirror: string, sha: string): Generator<{ path: string; content: Buffer }> {
	let batch: Blob[] = [];
	let bytes = 0;
	for (const entry of git(["-C", mirror, "ls-tree", "-r", "-l", "-z", "--full-tree", sha]).toString().split("\0")) {
		const tab = entry.indexOf("\t");
		if (tab < 0) continue;
		const [mode, , oid, sizeText] = entry.slice(0, tab).split(/ +/);
		const size = Number(sizeText);
		if ((mode !== "100644" && mode !== "100755") || !oid || size > MAX_FILE_BYTES) continue;
		const path = stagedPath(entry.slice(tab + 1));
		if (path === null) continue;
		if (bytes + size > BATCH_BYTES) {
			yield* readBlobs(mirror, batch);
			batch = [];
			bytes = 0;
		}
		batch.push({ oid, path });
		bytes += size;
	}
	yield* readBlobs(mirror, batch);
}

function* readBlobs(mirror: string, files: Blob[]): Generator<{ path: string; content: Buffer }> {
	if (files.length === 0) return;
	const blobs = git(["-C", mirror, "cat-file", "--batch"], Buffer.from(files.map((file) => `${file.oid}\n`).join("")));
	let offset = 0;
	for (const file of files) {
		const headerEnd = blobs.indexOf("\n", offset);
		const size = Number(blobs.toString("utf8", offset, headerEnd).split(" ")[2]);
		if (headerEnd < 0 || !Number.isInteger(size)) throw new Error(`git cat-file returned no blob for ${file.path}`);
		const content = blobs.subarray(headerEnd + 1, headerEnd + 1 + size);
		offset = headerEnd + size + 2;
		// Binaries are not wiki material.
		if (!content.includes(0)) yield { path: file.path, content };
	}
}

/**
 * Rewrite the staging directory from `sha`. Its contents are replaced rather
 * than the directory itself, so a container bind mount of it stays valid.
 */
function stage(config: Config, mirror: string, sha: string): number {
	const target = join(config.stateDir, "source");
	mkdirSync(target, { recursive: true });
	for (const child of readdirSync(target)) rmSync(join(target, child), { recursive: true, force: true });
	let written = 0;
	for (const file of stageable(mirror, sha)) {
		const destination = join(target, file.path);
		mkdirSync(dirname(destination), { recursive: true });
		writeFileSync(destination, redact(file.content.toString("utf8")));
		written += 1;
	}
	return written;
}

function field(value: unknown, key: string): unknown {
	return typeof value === "object" && value !== null ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
}

async function connect(config: Config, fetcher: NonNullable<Deps["fetch"]>) {
	let token = "";
	const call = async (path: string, body?: unknown): Promise<unknown> => {
		const headers: Record<string, string> = { "content-type": "application/json" };
		if (token) headers.authorization = `Bearer ${token}`;
		const response = await fetcher(`${config.url}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
		});
		if (!response.ok) {
			throw new Error(`OpenWiki ${path.split("?")[0]} answered ${response.status}: ${redact(await response.text()).slice(0, 200)}`);
		}
		return response.json();
	};
	const login = await call("/api/auth/login", { email: config.email, password: config.password });
	const accessToken = field(field(login, "data"), "accessToken");
	if (typeof accessToken !== "string" || !accessToken) throw new Error("OpenWiki login returned no access token");
	token = accessToken;

	const find = async (): Promise<WikiRepo | undefined> => {
		const listing = await call(`/api/v1/repositories/list?keyword=${encodeURIComponent(config.name)}&page=1&pageSize=100`);
		const items = field(listing, "items");
		if (!Array.isArray(items)) throw new Error("OpenWiki repository list has no items");
		const item = items.find((entry) => field(entry, "orgName") === config.owner && field(entry, "repoName") === config.name);
		if (item === undefined) return undefined;
		return { status: String(field(item, "statusName")), sourceType: String(field(item, "sourceTypeName")) };
	};

	/** Register the staging directory, or regenerate the registration that already points at it. */
	const generate = async (exists: boolean): Promise<void> => {
		if (!exists) {
			const created = await call("/api/v1/repositories/submit-local", {
				orgName: config.owner,
				repoName: config.name,
				localPath: config.serverPath,
				branchName: "main",
				languageCode: "en",
				isPublic: false,
				generateSkill: false,
			});
			// Acceptance is the created repository itself; anything else, whatever its status code, was refused.
			if (typeof field(created, "id") !== "string") {
				const reason = field(created, "errorMessage") ?? field(created, "message");
				throw new Error(`OpenWiki refused the submission: ${redact(String(reason)).slice(0, 200)}`);
			}
			return;
		}
		const answer = await call("/api/v1/repositories/regenerate", { owner: config.owner, repo: config.name });
		if (field(answer, "success") !== true) throw new Error(`OpenWiki refused to regenerate: ${redact(String(field(answer, "errorMessage"))).slice(0, 200)}`);
	};

	return { find, generate };
}

const busy = (repo: WikiRepo | undefined): boolean => repo?.status === "Pending" || repo?.status === "Processing";

function readState(path: string): State {
	if (!existsSync(path)) return {};
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
	const state: State = {};
	for (const key of ["sha", "pendingSha", "failedSha"] as const) {
		const value = field(parsed, key);
		if (typeof value === "string") state[key] = value;
	}
	return state;
}

function writeState(path: string, state: State): void {
	writeFileSync(`${path}.tmp`, `${JSON.stringify(state)}\n`);
	renameSync(`${path}.tmp`, path);
}

/** Fold what OpenWiki says about the pending generation into the state. */
function settle(state: State, repo: WikiRepo | undefined): State {
	if (busy(repo)) return state;
	if (repo?.status === "Completed") return { sha: state.pendingSha };
	return { sha: state.sha, failedSha: repo?.status === "Failed" ? state.pendingSha : undefined };
}

export async function ingest(env: NodeJS.ProcessEnv, options: { force?: boolean; dryRun?: boolean } = {}, deps: Deps = {}): Promise<Outcome> {
	const log = deps.log ?? (() => {});
	const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
	const force = options.force === true;
	if (env.SUBSTRATE_OPENWIKI?.trim().toLowerCase() !== "on") {
		log("openwiki ingest is off (SUBSTRATE_OPENWIKI=on enables it)");
		return "off";
	}
	const config = loadConfig(env, options.dryRun === true);
	const { mirror, head } = syncMirror(config);
	if (options.dryRun) {
		for (const file of stageable(mirror, head)) log(file.path);
		log(`dry run: ${head} would be staged from the files above`);
		return "dry-run";
	}

	const statePath = join(config.stateDir, "state.json");
	let state = readState(statePath);
	const failedEarlier = (): boolean => {
		if (force || state.failedSha !== head) return false;
		log(`generation of ${head} failed earlier; fix OpenWiki, then run with --force`);
		return true;
	};
	if (!state.pendingSha && failedEarlier()) return "failed";

	const wiki = await connect(config, deps.fetch ?? fetch);
	let repo = await wiki.find();
	if (repo && repo.sourceType !== "LocalDirectory") {
		throw new Error(`OpenWiki already holds ${config.owner}/${config.name} as a ${repo.sourceType} import; delete it there or set SUBSTRATE_OPENWIKI_REPO`);
	}
	const waitForGeneration = async (): Promise<WikiRepo | undefined> => {
		let current = await wiki.find();
		for (let poll = 1; busy(current) && poll < config.polls; poll += 1) {
			await sleep(POLL_MS);
			current = await wiki.find();
		}
		return current;
	};

	if (state.pendingSha) {
		if (busy(repo)) repo = await waitForGeneration();
		state = settle(state, repo);
		writeState(statePath, state);
		if (state.pendingSha) return "pending";
		if (!force && state.sha === head && repo?.status === "Completed") return "ingested";
		if (failedEarlier()) return "failed";
	} else if (busy(repo)) {
		log("OpenWiki is already generating this repository; the next run tries again");
		return "busy";
	}
	// The watermark alone is not enough: OpenWiki may have lost the wiki since (deleted, reset, failed rebuild).
	if (!force && state.sha === head && repo?.status === "Completed") return "up-to-date";

	const staged = stage(config, mirror, head);
	log(`staged ${staged} files of ${head}`);
	await wiki.generate(repo !== undefined);
	state = { sha: state.sha, pendingSha: head };
	writeState(statePath, state);
	state = settle(state, await waitForGeneration());
	writeState(statePath, state);
	if (state.pendingSha) return "pending";
	return state.sha === head ? "ingested" : "failed";
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const unknown = args.filter((arg) => arg !== "--force" && arg !== "--dry-run");
	if (unknown.length > 0) {
		console.error(`unknown argument ${unknown.join(" ")}; usage: openwiki-ingest.ts [--dry-run] [--force]`);
		process.exit(2);
	}
	try {
		const outcome = await ingest(process.env, { force: args.includes("--force"), dryRun: args.includes("--dry-run") }, { log: (line) => console.log(line) });
		console.log(`openwiki ingest: ${outcome}`);
		process.exit(outcome === "failed" ? 1 : 0);
	} catch (error) {
		console.error(`openwiki ingest failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}
