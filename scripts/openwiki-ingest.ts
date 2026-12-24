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
import { isUtf8 } from "node:buffer";
import { dirname, join } from "node:path";
import { redact } from "../packages/mcp-server/src/redact.ts";

const MAX_FILE_BYTES = 1_048_576;
/** Blob bytes one `git cat-file --batch` may return; it is buffered whole. */
const BATCH_BYTES = 32 * MAX_FILE_BYTES;
const HTTP_TIMEOUT_MS = 60_000;
const GIT_TIMEOUT_MS = 300_000;
const POLL_MS = 30_000;
/** OpenWiki's list is a substring search over every repository, so the target can be on any page. */
const LIST_PAGE_SIZE = 100;
const LIST_MAX_PAGES = 100;
/** Env, key, certificate and keystore files, excluded by name alone. */
const KEY_FILE = /\.(?:env|pem|key|p8|p12|pfx|p7b|p7c|crt|cer|der|jks|keystore|ppk|ovpn|kdbx|asc|gpg)$|^id_(?:rsa|dsa|ed25519|ecdsa)|^(?:kubeconfig|htpasswd)$/i;
/** Data, config and extensionless files: where a secret is stored rather than handled or described. */
const DATA_FILE = /^[^.]+$|\.(?:json|jsonc|ya?ml|toml|txt|ini|cfg|conf|properties|xml|csv|tsv)$/i;
const SECRET_WORD = /credential|secret|keypair|private[-_]?key|service[-_]?account|api[-_]?key|oauth|passwd|(?<![a-z])(?:tokens?|auth|passwords?|pwd|jwks?)(?![a-z])/i;
const SECRET_DIR = /^(?:secrets?|credentials)$/i;
/** A backup or editor copy holds what its original holds, so it is judged by the original's name. */
const COPY_SUFFIX = /(?:\.(?:bak|old|orig|backup|save)|[~\s])+$/i;
/** Matched against `URL.hostname`, which has already normalised other spellings of 127.0.0.1 and ::1. */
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
	const name = (segments.at(-1) ?? "").replace(COPY_SUFFIX, "");
	if (KEY_FILE.test(name)) return null;
	// Under secrets/ only Markdown is prose about secrets; any other file there may be one.
	if (!/\.mdx?$/i.test(name) && segments.slice(0, -1).some((segment) => SECRET_DIR.test(segment))) return null;
	// By name, source stays (it handles secrets rather than stores them); a literal in it is left to the redactor.
	if (DATA_FILE.test(name) && SECRET_WORD.test(name)) return null;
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
	/** API base: https or loopback http, without userinfo; "" on a dry run. */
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
	/** As OpenWiki stores them: its list matches any case, `regenerate` only this one. */
	owner: string;
	name: string;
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
	// Never quote the value in an error: it may carry a credential.
	const url = URL.canParse(value) ? new URL(value) : undefined;
	if (!url || url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.test(url.hostname)))) {
		throw new Error("SUBSTRATE_OPENWIKI_URL must be https, or http on loopback, without credentials (docs/openwiki.md)");
	}
	return value.replace(/\/+$/, "");
}

/**
 * The remote appears in git's argv (visible in `ps`) and in error text, so it may not embed a
 * credential; git's credential store holds it. A plain path or `host:path` does not parse as a
 * URL with a password and passes through.
 */
function remoteUrl(value: string): string {
	const url = URL.canParse(value) ? new URL(value) : undefined;
	if (url && (url.password || url.search || (url.username && url.protocol !== "ssh:"))) {
		throw new Error("SUBSTRATE_OPENWIKI_REPO_URL must not embed credentials; use git's credential store (docs/openwiki.md)");
	}
	return value;
}

function loadConfig(env: NodeJS.ProcessEnv, dryRun: boolean): Config {
	const slug = env.SUBSTRATE_OPENWIKI_REPO?.trim() || "swcstudiospace/agent-substrate";
	// GitHub's name characters: the slug also becomes part of the default remote URL.
	const [, owner, name] = /^([\w.-]+)\/([\w.-]+)$/.exec(slug) ?? [];
	if (!owner || !name) throw new Error("SUBSTRATE_OPENWIKI_REPO must be owner/name");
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
		repoUrl: remoteUrl(env.SUBSTRATE_OPENWIKI_REPO_URL?.trim() || `https://github.com/${slug}.git`),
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
		// The allow list keeps a configured remote off `ext::` (runs a command) and off plaintext http/git.
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https:ssh:file" },
	});
	if (run.exitCode !== 0) throw new Error(redact(`git ${args.join(" ")} failed: ${run.stderr.toString()}`).slice(0, 400));
	return run.stdout;
}

/** Fetch main into a private bare mirror (never a checkout) and return its head. */
function syncMirror(config: Config): { mirror: string; head: string } {
	const mirror = join(config.stateDir, "mirror.git");
	if (!existsSync(config.stateDir)) {
		mkdirSync(config.stateDir, { recursive: true });
		// Other local users may not read the staged planning records. The server's bind mount of source/ is unaffected.
		chmodSync(config.stateDir, 0o700);
	}
	if (!existsSync(join(mirror, "HEAD"))) {
		git(["init", "--bare", "--quiet", mirror]);
		// History may hold what HEAD no longer does.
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
 * What staging a commit writes: its regular UTF-8 files, less the excluded and oversized ones.
 * Symlinks and submodules are dropped. Sizes come from the tree, so an oversized blob is never read.
 */
function* stageable(mirror: string, sha: string): Generator<{ path: string; content: Buffer }> {
	let batch: Blob[] = [];
	let bytes = 0;
	for (const entry of git(["-C", mirror, "ls-tree", "-r", "-l", "-z", "--full-tree", sha]).toString().split("\0")) {
		const tab = entry.indexOf("\t");
		if (tab < 0) continue;
		const [mode, type, oid, sizeText] = entry.slice(0, tab).split(/ +/);
		const size = Number(sizeText);
		// A submodule's size is "-"; the type and mode tests drop it before the size matters.
		if (type !== "blob" || (mode !== "100644" && mode !== "100755") || !oid || size > MAX_FILE_BYTES) continue;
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
		// `<oid> blob <size>`, the content, one LF. A missing object answers `<oid> missing`.
		const [oid, type, sizeText] = blobs.toString("utf8", offset, headerEnd).split(" ");
		const size = Number(sizeText);
		if (headerEnd < 0 || oid !== file.oid || type !== "blob" || !Number.isInteger(size)) {
			throw new Error(`git cat-file returned no blob for ${file.path}`);
		}
		const content = blobs.subarray(headerEnd + 1, headerEnd + 1 + size);
		offset = headerEnd + size + 2;
		// Binaries are not wiki material, and decoding other encodings would corrupt them.
		if (!content.includes(0) && isUtf8(content)) yield { path: file.path, content };
	}
}

/**
 * Rewrite the staging directory from `sha`. The tree is built beside it first, so a failure
 * midway leaves the previous one whole; then its contents are replaced rather than the
 * directory itself, so a container bind mount of it stays valid.
 */
function stage(config: Config, mirror: string, sha: string): number {
	const target = join(config.stateDir, "source");
	const next = `${target}.next`;
	rmSync(next, { recursive: true, force: true });
	mkdirSync(next);
	let written = 0;
	for (const file of stageable(mirror, sha)) {
		const destination = join(next, file.path);
		mkdirSync(dirname(destination), { recursive: true });
		// Redaction is deliberate: the staged copy may differ from main where a line looks like a credential.
		writeFileSync(destination, redact(file.content.toString("utf8")));
		written += 1;
	}
	mkdirSync(target, { recursive: true });
	for (const child of readdirSync(target)) rmSync(join(target, child), { recursive: true, force: true });
	for (const child of readdirSync(next)) renameSync(join(next, child), join(target, child));
	rmSync(next, { recursive: true });
	return written;
}

function field(value: unknown, key: string): unknown {
	return typeof value === "object" && value !== null ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
}

async function connect(config: Config, fetcher: NonNullable<Deps["fetch"]>) {
	let token = "";
	const call = async (path: string, body?: unknown): Promise<unknown> => {
		const headers: Record<string, string> = {};
		if (body !== undefined) headers["content-type"] = "application/json";
		if (token) headers.authorization = `Bearer ${token}`;
		const response = await fetcher(`${config.url}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
			// A redirect could resend the login or the token over plain http or to another host.
			redirect: "error",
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
		// GitHub names are case-insensitive; an exact match still wins over a differently cased one.
		const wanted = `${config.owner}/${config.name}`.toLowerCase();
		let match: unknown;
		for (let page = 1; ; page += 1) {
			if (page > LIST_MAX_PAGES) throw new Error(`OpenWiki repository list did not end within ${LIST_MAX_PAGES} pages`);
			const listing = await call(`/api/v1/repositories/list?keyword=${encodeURIComponent(config.name)}&page=${page}&pageSize=${LIST_PAGE_SIZE}`);
			const items = field(listing, "items");
			if (!Array.isArray(items)) throw new Error("OpenWiki repository list has no items");
			const exact = items.find((entry) => field(entry, "orgName") === config.owner && field(entry, "repoName") === config.name);
			match = exact ?? match ?? items.find((entry) => `${field(entry, "orgName")}/${field(entry, "repoName")}`.toLowerCase() === wanted);
			if (exact !== undefined || items.length < LIST_PAGE_SIZE) break;
		}
		if (match === undefined) return undefined;
		const repo: WikiRepo = {
			owner: String(field(match, "orgName")),
			name: String(field(match, "repoName")),
			status: String(field(match, "statusName")),
			sourceType: String(field(match, "sourceTypeName")),
		};
		// The wiki carries the planning records, and regenerating keeps whatever visibility the registration has.
		if (field(match, "isPublic") !== false) {
			throw new Error(`OpenWiki does not report ${repo.owner}/${repo.name} as private; make it private there before ingesting`);
		}
		return repo;
	};

	/** Register the staging directory, or regenerate the registration that already points at it. */
	const generate = async (existing: WikiRepo | undefined): Promise<void> => {
		if (!existing) {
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
			const id = field(created, "id");
			const identified = (typeof id === "string" && id !== "") || typeof id === "number";
			if (!identified || field(created, "success") === false) {
				const reason = field(created, "errorMessage") ?? field(created, "message");
				throw new Error(`OpenWiki refused the submission: ${redact(String(reason)).slice(0, 200)}`);
			}
			return;
		}
		const answer = await call("/api/v1/repositories/regenerate", { owner: existing.owner, repo: existing.name });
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

/**
 * Atomic. A pending generation is recorded only after OpenWiki accepts it: recording it first would
 * credit a refused submission with the previous wiki's Completed. A crash between the two costs one
 * extra regeneration, never a false watermark.
 */
function writeState(path: string, state: State): void {
	writeFileSync(`${path}.tmp`, `${JSON.stringify(state)}\n`, { mode: 0o600 });
	renameSync(`${path}.tmp`, path);
}

/**
 * Fold what OpenWiki says about the pending generation into the state. Only Completed advances the
 * watermark and only Failed blocks a retry; a vanished or unknown registration is generated again.
 */
function settle(state: State, repo: WikiRepo | undefined): State {
	if (busy(repo)) return state;
	if (repo?.status === "Completed") return { sha: state.pendingSha };
	return { sha: state.sha, failedSha: repo?.status === "Failed" ? state.pendingSha : undefined };
}

export async function ingest(env: NodeJS.ProcessEnv, options: { force?: boolean; dryRun?: boolean } = {}, deps: Deps = {}): Promise<Outcome> {
	const log = deps.log ?? (() => {});
	const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
	const force = options.force === true;
	// Like the other toggles: any case or padding of "on"; everything else, "true" and "1" included, is off.
	const enabled = env.SUBSTRATE_OPENWIKI?.trim().toLowerCase() === "on";
	if (!enabled) {
		log("openwiki ingest is off (SUBSTRATE_OPENWIKI=on enables it)");
		return "off";
	}
	const config = loadConfig(env, options.dryRun === true);
	// A dry run fetches into the same mirror, so it too needs a writable state directory.
	const { mirror, head } = syncMirror(config);
	if (options.dryRun) {
		for (const file of stageable(mirror, head)) log(file.path);
		log(`dry run: ${head} would be staged from the files above`);
		return "dry-run";
	}

	const statePath = join(config.stateDir, "state.json");
	let state = readState(statePath);
	// Decided without asking OpenWiki, so a wiki rebuilt by hand is still recorded only by --force.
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
	// `polls` status reads, the first immediate, so the sleeps stay within SUBSTRATE_OPENWIKI_WAIT_S.
	const waitForGeneration = async (): Promise<WikiRepo | undefined> => {
		let current = await wiki.find();
		for (let reads = 1; busy(current) && reads < config.polls; reads += 1) {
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
		// If main moved while that generation ran, fall through and generate the new head.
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
	await wiki.generate(repo);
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
