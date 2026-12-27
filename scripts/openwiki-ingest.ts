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
import { appendFileSync, chmodSync, closeSync, existsSync, fchmodSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { userInfo } from "node:os";
import { isUtf8 } from "node:buffer";
import { dirname, join, resolve } from "node:path";
import { dlopen, FFIType, read } from "bun:ffi";
import { redact } from "../packages/mcp-server/src/redact.ts"; // a backstop only: stagedPath() is what keeps secret files out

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
const KEY_FILE =
	/\.(?:env|pem|key|p8|p12|pfx|p7b|p7c|crt|cer|der|jks|keystore|ppk|ovpn|kdbx|asc|gpg|jwks?)(?:\.txt)?$|\.env\.(?:local|dev|development|test|stage|staging|prod|production)$|^id_(?:rsa|dsa|ed25519|ecdsa)|^(?:kubeconfig|htpasswd)(?:\.(?:ya?ml|json|conf|txt))?$/i;
/** Data, config and extensionless files: where a secret is stored rather than handled or described. */
const DATA_FILE = /^[^.]+$|\.(?:json|jsonc|ya?ml|toml|txt|ini|cfg|conf|properties|xml|csv|tsv)$/i;
/** Tested against the name with camelCase split into words; `auth`, `pwd` and `jwk` count only as whole words (not "author"). */
const SECRET_WORD = /credential|secret|key[-_]?pair|private[-_]?key|service[-_]?account|api[-_]?key|oauth|passwd|password|token(?!i[sz])|(?<![a-z])(?:auth|pwd|jwks?)(?![a-z])/i;
const CAMEL_BOUNDARY = /([a-z0-9])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g;
const SECRET_DIR = /(?:secrets?|credentials)$/i;
/** A backup or editor copy holds what its original holds, so it is judged by the original's name. */
const COPY_SUFFIX = /(?:\.(?:bak|old|orig|backup|save)|[~.\s])+$/i;
/** Matched against `URL.hostname`, which has already normalised other spellings of 127.0.0.1 and ::1. */
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * Where a tracked file is staged, or null when its path says it must not leave the mirror.
 * OpenWiki's generator skips every dot-prefixed path, so `.planning/` is staged
 * as `planning-docs/`; all other hidden paths (`.env*` among them) are left out.
 * A source file is kept whatever it is called: only the redactor guards a literal in it (docs/openwiki.md). */
export function stagedPath(path: string): string | null {
	const segments = path.split("/");
	if (segments[0] === ".planning") segments[0] = "planning-docs";
	if (segments.some((segment) => segment === "node_modules" || segment.startsWith("."))) return null;
	const name = (segments.at(-1) ?? "").replace(COPY_SUFFIX, "");
	if (KEY_FILE.test(name)) return null;
	// Under secrets/ only Markdown is prose about secrets; any other file there may be one.
	if (!/\.mdx?$/i.test(name) && segments.slice(0, -1).some((segment) => SECRET_DIR.test(segment))) return null;
	// By name, source stays (it handles secrets rather than stores them); a literal in it is left to the redactor.
	if (DATA_FILE.test(name) && SECRET_WORD.test(name.replace(CAMEL_BOUNDARY, "$1$2-"))) return null;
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
} // `url` and `repoUrl` have passed secureUrl() and remoteUrl() before anything uses them

interface WikiRepo {
	/** As OpenWiki stores them: its list matches any case, `regenerate` only this one. */
	owner: string;
	name: string;
	status: string;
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
		email: server(env.SUBSTRATE_OPENWIKI_EMAIL, "SUBSTRATE_OPENWIKI_EMAIL"), // only ever sent to the `url` validated above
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
	return run.stdout; // raw bytes: blob contents are decoded only after the UTF-8 check
}

/** Fetch main into a private bare mirror (never a checkout) and return its head. */
function syncMirror(config: Config): { mirror: string; head: string } {
	const mirror = join(config.stateDir, "mirror.git"); // git() errors quote the argv; remoteUrl() refused any credential in it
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
 * `sha` was fetched over an allowed transport only (git()). */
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
	yield* readBlobs(mirror, batch); // the last, partly filled batch
}

function* readBlobs(mirror: string, files: Blob[]): Generator<{ path: string; content: Buffer }> {
	if (files.length === 0) return;
	const blobs = git(["-C", mirror, "cat-file", "--batch"], Buffer.from(files.map((file) => `${file.oid}\n`).join(""))); // stageable() caps `files` at BATCH_BYTES, so buffering is bounded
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
		writeFileSync(destination, redact(file.content.toString("utf8"))); // into `next`: a throw leaves `target` untouched
		written += 1;
	}
	mkdirSync(target, { recursive: true });
	for (const child of readdirSync(target)) rmSync(join(target, child), { recursive: true, force: true });
	for (const child of readdirSync(next)) renameSync(join(next, child), join(target, child));
	rmSync(next, { recursive: true });
	return written;
}
/** One property of untrusted JSON, read without assuming the value's shape. */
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
		};
		const sourceType = String(field(match, "sourceTypeName"));
		if (sourceType !== "LocalDirectory") {
			throw new Error(`OpenWiki already holds ${repo.owner}/${repo.name} as a ${sourceType} import; delete it there or set SUBSTRATE_OPENWIKI_REPO`);
		}
		// The wiki carries the planning records, and regenerating keeps whatever visibility the registration has.
		if (field(match, "isPublic") !== false) {
			throw new Error(`OpenWiki does not report ${repo.owner}/${repo.name} as private; make it private there before ingesting`);
		}
		// Regenerating rereads the registered path, so another one would publish files that never passed stagedPath().
		// OpenWiki reports it as `local::` and the base64 of the full path.
		const [scheme, encoded] = String(field(match, "sourceLocation")).split("::");
		if (scheme !== "local" || !encoded || resolve(Buffer.from(encoded, "base64").toString("utf8")) !== resolve(config.serverPath)) {
			throw new Error(`OpenWiki's ${repo.owner}/${repo.name} does not import ${config.serverPath}; delete it there or fix SUBSTRATE_OPENWIKI_SERVER_PATH`);
		}
		return repo;
	};

	/** Register the staging directory, or regenerate the registration find() matched (on any page) as already importing it. */
	const generate = async (existing: WikiRepo | undefined): Promise<void> => {
		if (!existing) {
			const created = await call("/api/v1/repositories/submit-local", {
				orgName: config.owner,
				repoName: config.name, // find() matches any case, so a differently cased registration never reaches here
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
		if (field(answer, "success") !== true) throw new Error(`OpenWiki refused to regenerate: ${redact(String(field(answer, "errorMessage") ?? field(answer, "message"))).slice(0, 200)}`);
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
 * The state directory's lock file. It stays in place: the lock is `flock(2)` on it, held by a run that
 * may publish from the leftover removal to its outcome. The kernel drops it when the holder exits or
 * is killed, so a crashed run's lock needs no breaking and a recycled pid holds nothing.
 */
const LOCK_NAME = "ingest.lock";
/** Linux `flock(2)` operations: `LOCK_EX | LOCK_NB` fails instead of waiting, with `EAGAIN` while the lock is held. */
const LOCK_EX = 2;
const LOCK_NB = 4;
const EAGAIN = 11;

let libc: { flock: (fd: number, operation: number) => number; errno: () => number } | undefined;

function flockLib(): NonNullable<typeof libc> {
	if (libc) return libc;
	const lib = dlopen("libc.so.6", {
		flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
		__errno_location: { args: [], returns: FFIType.ptr },
	});
	libc = {
		flock: (fd, operation) => lib.symbols.flock(fd, operation),
		errno: () => {
			const loc = lib.symbols.__errno_location();
			return loc === null ? 0 : read.i32(loc, 0);
		},
	};
	return libc;
}

/**
 * Exclusive ownership of the state directory: `flock(2)` on `ingest.lock`. The holder writes its pid
 * into the file only to name itself to a run that finds the lock busy; the pid decides nothing.
 * Release empties the file while still holding the lock, then closes the descriptor, which drops it.
 * The file is never removed: unlinking it would let a run locking the old file and a run locking a
 * new one both hold the state directory.
 */
export function lockStateDir(stateDir: string): { release: () => void } | { holder: string } {
	const path = join(stateDir, LOCK_NAME);
	const lib = flockLib();
	const fd = openSync(path, "a+", 0o600);
	if (lib.flock(fd, LOCK_EX | LOCK_NB) !== 0) {
		const err = lib.errno();
		closeSync(fd);
		if (err !== EAGAIN) throw new Error(`could not lock ${path} (errno ${err})`);
		let pid = Number.NaN;
		try {
			pid = Number.parseInt(readFileSync(path, "utf8"), 10);
		} catch {
			// Unreadable: the holder is named generically.
		}
		return { holder: Number.isSafeInteger(pid) && pid > 0 ? `pid ${pid}` : "another run" };
	}
	try {
		ftruncateSync(fd, 0);
		writeSync(fd, `${process.pid}\n`);
	} catch (error) {
		closeSync(fd);
		throw error;
	}
	return {
		release: () => {
			try {
				ftruncateSync(fd, 0); // while still held, so a busy run never names a holder that already left
			} finally {
				closeSync(fd);
			}
		},
	};
}

/**
 * Fold what OpenWiki says about the pending generation into the state. Only Completed advances the
 * watermark and only Failed blocks a retry; a vanished or unknown registration is generated again.
 */
function settle(state: State, repo: WikiRepo | undefined): State { // called only while state.pendingSha is set
	if (busy(repo)) return state;
	if (repo?.status === "Completed") return { sha: state.pendingSha };
	return { sha: state.sha, failedSha: repo?.status === "Failed" ? state.pendingSha : undefined };
}

export async function ingest(env: NodeJS.ProcessEnv, options: { force?: boolean; dryRun?: boolean } = {}, deps: Deps = {}): Promise<Outcome> {
	const log = deps.log ?? (() => {}); // silent unless the caller listens; the CLI passes console.log
	const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
	const force = options.force === true;
	// Like the other toggles: any case or padding of "on"; everything else, "true" and "1" included, is off.
	const enabled = env.SUBSTRATE_OPENWIKI?.trim().toLowerCase() === "on";
	if (!enabled) {
		log("openwiki ingest is off (SUBSTRATE_OPENWIKI=on enables it)");
		return "off";
	}
	const config = loadConfig(env, options.dryRun === true);
	// FR-33: every run is recorded in the state directory's publication log (who, what, when, from
	// which tree), and the worktree is held to its retention rule: the state directory holds exactly
	// the mirror, the staging tree, the watermark, the run lock and this log. A crashed run's staging
	// leftover (`source.next`) is removed by a run that may publish, once it holds the lock (a dry run
	// changes nothing and names it instead); any other stray is named in the log line, never silently kept.
	const publicationsPath = join(config.stateDir, "publications.jsonl");
	const actor = (() => {
		try {
			return userInfo().username || "unknown";
		} catch {
			return "unknown";
		}
	})();
	const invocation = env.INVOCATION_ID ? "service" : "manual";
	const knownResidents = new Set(["mirror.git", "source", "state.json", "publications.jsonl", LOCK_NAME]);
	let strays = existsSync(config.stateDir) ? readdirSync(config.stateDir).filter((name) => !knownResidents.has(name)) : [];
	const recordPublication = (phase: "staged" | "outcome", extra: Record<string, unknown>): void => {
		const fd = openSync(publicationsPath, "a", 0o600);
		try {
			fchmodSync(fd, 0o600); // the open mode applies only on creation; an existing log is narrowed on every append
			appendFileSync(
				fd,
				`${JSON.stringify({ at: new Date().toISOString(), actor, invocation, phase, sha: head, tree: config.stateDir, serverPath: config.serverPath, ...(strays.length > 0 ? { strays } : {}), ...extra })}\n`,
			);
		} finally {
			closeSync(fd);
		}
	};
	// A dry run fetches into the same mirror, so it too needs a writable state directory.
	const { mirror, head } = syncMirror(config);
	if (options.dryRun) {
		for (const file of stageable(mirror, head)) log(file.path);
		log(`dry run: ${head} would be staged from the files above`);
		try {
			recordPublication("outcome", { outcome: "dry-run" });
		} catch {
			// A dry run publishes nothing; an unwritable log is reported, not fatal.
			log("warning: the publication log could not be written");
		}
		return "dry-run";
	}
	// Every later return or throw is an outcome of a real run: record it (best-effort) on the way out.
	// The staged line below is the fail-closed one: a publication that cannot be recorded does not happen.
	const finish = (outcome: Outcome): Outcome => {
		try {
			recordPublication("outcome", { outcome });
		} catch {
			log("warning: the publication log could not be written");
		}
		return outcome;
	};

	let lock: { release: () => void } | undefined;
	try {
		// Exclusive ownership first: the leftover removal and stage() rewrite source.next and source/,
		// which a concurrent run (a manual one beside the service) may be staging at this moment.
		const taken = lockStateDir(config.stateDir);
		if ("holder" in taken) {
			log(`another ingest run (${taken.holder}) holds ${join(config.stateDir, LOCK_NAME)}; the next run tries again`);
			return finish("busy");
		}
		lock = taken;
		rmSync(join(config.stateDir, "source.next"), { recursive: true, force: true });
		strays = strays.filter((name) => name !== "source.next");
		const statePath = join(config.stateDir, "state.json");
		let state = readState(statePath);
		// Decided without asking OpenWiki, so a wiki rebuilt by hand is still recorded only by --force.
		const failedEarlier = (): boolean => {
			if (force || state.failedSha !== head) return false; // by design a failed head waits for --force (docs/openwiki.md)
			log(`generation of ${head} failed earlier; fix OpenWiki, then run with --force`);
			return true;
		};
		if (!state.pendingSha && failedEarlier()) return finish("failed");

		const wiki = await connect(config, deps.fetch ?? fetch);
		let repo = await wiki.find();
		// `polls` status reads, the first immediate, so the sleeps stay within SUBSTRATE_OPENWIKI_WAIT_S.
		// After generate() that first read cannot be the previous run's Completed: regenerate commits Pending before it answers.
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
			if (state.pendingSha) return finish("pending");
			// If main moved while that generation ran, fall through and generate the new head.
			if (!force && state.sha === head && repo?.status === "Completed") return finish("ingested"); // the finished generation was this head
			if (failedEarlier()) return finish("failed");
		} else if (busy(repo)) {
			log("OpenWiki is already generating this repository; the next run tries again");
			return finish("busy");
		}
		// The watermark alone is not enough: OpenWiki may have lost the wiki since (deleted, reset, failed rebuild).
		if (!force && state.sha === head && repo?.status === "Completed") return finish("up-to-date");

		const staged = stage(config, mirror, head);
		log(`staged ${staged} files of ${head}`);
		// Fail-closed (FR-33): the publication is recorded before OpenWiki is asked to generate. If the
		// record cannot be written the run fails here, the watermark untouched, and nothing is published
		// unlogged.
		recordPublication("staged", { stagedFiles: staged });
		await wiki.generate(repo);
		state = { sha: state.sha, pendingSha: head };
		writeState(statePath, state);
		state = settle(state, await waitForGeneration());
		writeState(statePath, state);
		if (state.pendingSha) return finish("pending");
		return finish(state.sha === head ? "ingested" : "failed");
	} catch (error) {
		finish("failed"); // a run that throws (unreachable, refused, unwritable) still records its outcome
		throw error;
	} finally {
		lock?.release();
	}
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
