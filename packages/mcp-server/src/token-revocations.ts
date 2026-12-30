/**
 * FR-20.2 (SUBSTRATE-186): token revocation and scheduled expiry without a restart.
 *
 * The store is a governed JSON file holding SHA-256 digests only — never a token
 * value. It is loaded at boot (a corrupt file refuses the boot, the same posture
 * as a malformed `SUBSTRATE_REPO_SCOPES`) and re-read on the auth path whenever
 * its mtime changes, so a revocation refuses on the next request. Corruption
 * that appears at runtime keeps the last good set and raises a warning through
 * the caller's sink: revocations are never silently dropped.
 *
 * Writers (the operator MCP tool and `scripts/token-revoke.ts`) append under
 * the same shape: read the current file, append, write a temp file in the same
 * directory and rename it over the store, so a reader never sees a torn write.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_TOKEN_REVOCATIONS_PATH = "/var/lib/substrate/token-revocations.json";

export interface TokenRevocationEntry {
	/** SHA-256 hex digest of the token. The token itself is never stored. */
	digest: string;
	/** The surface the token belongs to, as named by the revoking operator. */
	surface: string;
	/** ISO timestamp of the revocation. Absent on a pure expiry entry. */
	revoked_at?: string;
	reason?: string;
	/** ISO timestamp after which the token is refused even without a revocation. */
	expires_at?: string;
}

const DIGEST_SHAPE = /^[0-9a-f]{64}$/;

export function tokenDigest(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

/** Parse and validate a revocations file body. Throws on any malformed shape: the file is a control surface, not data to guess at. */
export function parseTokenRevocations(raw: string, path: string): TokenRevocationEntry[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error(`token revocations file ${path} is not valid JSON; refusing to boot`);
	}
	const entries = (parsed as { entries?: unknown })?.entries;
	if (!Array.isArray(entries)) throw new Error(`token revocations file ${path} has no entries list; refusing to boot`);
	return entries.map((entry, index) => {
		const record = entry as Record<string, unknown>;
		if (typeof record?.digest !== "string" || !DIGEST_SHAPE.test(record.digest)) throw new Error(`token revocations file ${path} entry ${index} has no sha256 digest; refusing to boot`);
		if (typeof record?.surface !== "string" || record.surface.length === 0) throw new Error(`token revocations file ${path} entry ${index} names no surface; refusing to boot`);
		for (const key of ["revoked_at", "expires_at", "reason"] as const) {
			if (record[key] !== undefined && typeof record[key] !== "string") throw new Error(`token revocations file ${path} entry ${index} has a non-string ${key}; refusing to boot`);
		}
		return record as unknown as TokenRevocationEntry;
	});
}

export class TokenRevocationStore {
	private entries: TokenRevocationEntry[] = [];
	private mtimeMs = -1;
	private warnedMtimeMs = -1;

	constructor(
		readonly path: string | null,
		private readonly warn: (message: string) => void = (message) => process.stderr.write(`[substrate] ${message}\n`),
	) {
		if (this.path !== null && existsSync(this.path)) {
			// Boot posture: a corrupt store refuses the boot (parse throws).
			this.entries = parseTokenRevocations(readFileSync(this.path, "utf8"), this.path);
			this.mtimeMs = statSync(this.path).mtimeMs;
		}
	}

	/** Boot-time validation for a configured path: an existing corrupt file throws; a missing file is an empty store. */
	static bootCheck(path: string | null): void {
		if (path !== null && existsSync(path)) parseTokenRevocations(readFileSync(path, "utf8"), path);
	}

	private refresh(): void {
		if (this.path === null) return;
		let mtimeMs: number;
		try {
			mtimeMs = statSync(this.path).mtimeMs;
		} catch {
			return; // No file yet: the empty (or last good) set stands.
		}
		if (mtimeMs === this.mtimeMs) return;
		try {
			this.entries = parseTokenRevocations(readFileSync(this.path, "utf8"), this.path);
			this.mtimeMs = mtimeMs;
		} catch {
			// Runtime corruption: keep the last good set and say so, once per file version.
			if (this.warnedMtimeMs !== mtimeMs) {
				this.warnedMtimeMs = mtimeMs;
				this.warn(`token revocations file ${this.path} is corrupt; keeping the last good revocation set`);
			}
		}
	}

	/** Whether this digest is revoked, or carries an expiry in the past, as of `now`. */
	isRefusedDigest(digest: string, now: Date = new Date()): boolean {
		this.refresh();
		const nowMs = now.getTime();
		return this.entries.some((entry) => entry.digest === digest && (entry.revoked_at !== undefined || (entry.expires_at !== undefined && Date.parse(entry.expires_at) <= nowMs)));
	}

	isRefusedToken(token: string, now: Date = new Date()): boolean {
		return this.isRefusedDigest(tokenDigest(token), now);
	}

	/** The current entries, digests and metadata only. Refreshes from disk first. */
	list(): TokenRevocationEntry[] {
		this.refresh();
		return [...this.entries];
	}

	/** Append one entry atomically: fresh read, append, temp file, rename. Answers the stored entry. */
	append(entry: TokenRevocationEntry): TokenRevocationEntry {
		if (this.path === null) throw new Error("no token revocations path is configured");
		const current = existsSync(this.path) ? parseTokenRevocations(readFileSync(this.path, "utf8"), this.path) : [];
		current.push(entry);
		mkdirSync(dirname(this.path), { recursive: true });
		const temp = `${this.path}.tmp-${process.pid}`;
		writeFileSync(temp, `${JSON.stringify({ entries: current }, null, 2)}\n`, { mode: 0o600 });
		renameSync(temp, this.path);
		this.entries = current;
		this.mtimeMs = statSync(this.path).mtimeMs;
		return entry;
	}
}

const stores = new Map<string, TokenRevocationStore>();

/** The process-wide store for a path, so the auth path and the writers share one cache. */
export function tokenRevocationStoreFor(path: string | null): TokenRevocationStore {
	const key = path ?? "";
	let store = stores.get(key);
	if (store === undefined) {
		store = new TokenRevocationStore(path);
		stores.set(key, store);
	}
	return store;
}
