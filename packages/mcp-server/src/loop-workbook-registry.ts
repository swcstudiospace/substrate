/**
 * Workbook registry (S4 4.2, SPE-43456): a digest-addressed, immutable workbook
 * store on the skills-registry index pattern. Plain Postgres (ADR 0004):
 * no hypertable, no Timescale policy; the table itself is created by
 * `migrations/0042-workbooks.sql`, not by this module.
 *
 * A workbook IS its digest: the lowercase hex SHA-256 of its bytes. Putting
 * the same digest twice is idempotent, and the bytes stored under a digest
 * are never replaced (immutability). Reads recompute the digest and refuse
 * stored bytes that no longer match it, so a read never serves wrong bytes.
 *
 * Minimal scope (q2 default): `list_workbooks` returns registered digests
 * only. Versions and supersession (E1) are deliberately deferred: replacing
 * a workbook means putting a new digest, never updating an old one.
 *
 * Governance (memory-governance): every put runs the single redactor from
 * `redact.ts` over the decoded bytes; a workbook the scan would alter is
 * refused typed, before anything is stored, with the scan reason in the
 * message. The scan itself never stores or returns redacted bytes: the
 * caller must put already-clean content.
 *
 * Rollback stays controller-only: this module exposes no delete or update
 * verb at all, and the server refuses lane rollback. The reversible DDL path
 * lives in the migration file header.
 *
 * Testability: the registry depends on the small {@link WorkbookDriver}
 * interface below, not on a live database. `PostgresWorkbookDriver` is the
 * production driver over Bun SQL; `InMemoryWorkbookDriver` covers tests and
 * dry runs with the same contract, including copy-on-put and copy-on-read
 * so stored bytes cannot mutate under the registry.
 */
import { SQL } from "bun";
import { applyRule, redact, REDACTION_RULES } from "./redact.ts";
import { sha256Digest } from "./blob-store.ts";

/** A workbook digest is the lowercase hex SHA-256 of its bytes, nothing else. */
export const WORKBOOK_DIGEST_RE = /^[0-9a-f]{64}$/;

/** The typed refusals a workbook operation can produce. */
export type WorkbookRule = "bad_digest" | "digest_mismatch" | "not_found" | "corrupt" | "redaction_refused" | "io";

/** A workbook refusal. `rule` names what happened; the message says what to do. Never carries workbook content. */
export class WorkbookError extends Error {
	readonly rule: WorkbookRule;
	constructor(rule: WorkbookRule, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "WorkbookError";
		this.rule = rule;
	}
}

/** The SHA-256 hex digest of `bytes` — the name a workbook is stored under. */
export function workbookDigest(bytes: Uint8Array): string {
	return sha256Digest(bytes);
}

/** Throw unless `digest` is 64 lowercase hex characters (the SHA-256 of its bytes). */
export function assertWorkbookDigest(digest: unknown): asserts digest is string {
	if (typeof digest !== "string" || !WORKBOOK_DIGEST_RE.test(digest)) {
		throw new WorkbookError("bad_digest", "a workbook digest is 64 lowercase hex characters (the SHA-256 of its bytes)");
	}
}

/**
 * The memory-governance redaction scan over workbook bytes. Decodes the bytes
 * as UTF-8 (lossy: workbooks are expected to be text/JSON, and any ASCII
 * secret shape decodes exactly even inside otherwise binary bytes) and
 * compares against `redact()`. `ok` is false when the scan would alter the
 * content; `rules` then names the redaction rules that fire, for the refusal
 * message — it names rules, never values.
 */
export interface RedactionScan {
	ok: boolean;
	/** Rule names that would alter the content; empty when `ok`. */
	rules: string[];
}

const WORKBOOK_TEXT_DECODER = new TextDecoder("utf-8");

/** Scan `bytes` with the memory-governance redactor; see {@link RedactionScan}. */
export function scanWorkbook(bytes: Uint8Array): RedactionScan {
	const text = WORKBOOK_TEXT_DECODER.decode(bytes);
	if (redact(text) === text) return { ok: true, rules: [] };
	const rules: string[] = REDACTION_RULES.filter((entry) => applyRule(entry.name, text) !== text).map((entry) => entry.name);
	// A structural rule (private-tag/pem) can change the text without any
	// single `RULES` entry showing it; say so rather than inventing a name.
	if (rules.length === 0) rules.push("structural");
	return { ok: false, rules };
}

/**
 * What a registry persists bytes through. `putIfAbsent` inserts only when
 * the digest is not already stored and reports whether it inserted;
 * `read` returns the stored bytes or null when absent. Drivers must copy
 * bytes on the way in and out so stored content cannot mutate underneath
 * the registry.
 */
export interface WorkbookDriver {
	putIfAbsent(digest: string, bytes: Uint8Array): Promise<boolean>;
	read(digest: string): Promise<Uint8Array | null>;
	listDigests(): Promise<string[]>;
}

/** The always-available in-memory driver: same contract, no database. */
export class InMemoryWorkbookDriver implements WorkbookDriver {
	readonly #rows = new Map<string, Uint8Array>();

	async putIfAbsent(digest: string, bytes: Uint8Array): Promise<boolean> {
		if (this.#rows.has(digest)) return false;
		this.#rows.set(digest, new Uint8Array(bytes));
		return true;
	}

	async read(digest: string): Promise<Uint8Array | null> {
		const stored = this.#rows.get(digest);
		return stored === undefined ? null : new Uint8Array(stored);
	}

	async listDigests(): Promise<string[]> {
		return [...this.#rows.keys()].sort();
	}
}

/**
 * The production driver over the `workbooks` table created by
 * `migrations/0042-workbooks.sql` (plain Postgres, no hypertable). Inserts
 * use `ON CONFLICT DO NOTHING`, so a duplicate put never replaces stored
 * bytes; there is deliberately no update or delete statement anywhere in
 * this driver (immutability, controller-only rollback).
 */
export class PostgresWorkbookDriver implements WorkbookDriver {
	readonly #sql: SQL;

	constructor(url: string) {
		this.#sql = new SQL(url);
	}

	async close(): Promise<void> {
		await this.#sql.close();
	}

	async putIfAbsent(digest: string, bytes: Uint8Array): Promise<boolean> {
		try {
			const rows = (await this.#sql.unsafe(
				`INSERT INTO workbooks (digest, bytes) VALUES ($1, $2) ON CONFLICT (digest) DO NOTHING RETURNING digest`,
				[digest, Buffer.from(bytes)] as Array<string | Buffer | null>,
			)) as Array<{ digest: string }>;
			return rows.length > 0;
		} catch (error) {
			throw new WorkbookError("io", `could not store workbook ${digest}`, { cause: error });
		}
	}

	async read(digest: string): Promise<Uint8Array | null> {
		try {
			const rows = (await this.#sql.unsafe(`SELECT bytes FROM workbooks WHERE digest = $1`, [digest])) as Array<{ bytes: Uint8Array }>;
			if (rows.length === 0) return null;
			const stored = rows[0] as { bytes: Uint8Array };
			return stored.bytes instanceof Uint8Array ? new Uint8Array(stored.bytes) : new Uint8Array(stored.bytes as unknown as ArrayBuffer);
		} catch (error) {
			throw new WorkbookError("io", `could not read workbook ${digest}`, { cause: error });
		}
	}

	async listDigests(): Promise<string[]> {
		try {
			const rows = (await this.#sql.unsafe(`SELECT digest FROM workbooks ORDER BY digest`)) as Array<{ digest: string }>;
			return rows.map((row) => row.digest);
		} catch (error) {
			throw new WorkbookError("io", "could not list workbooks", { cause: error });
		}
	}
}

/**
 * The workbook store facade: `put_workbook`, `get_workbook` and
 * `list_workbooks` over a {@link WorkbookDriver}. Every refusal is a typed
 * {@link WorkbookError}; reads verify the digest before returning, so wrong
 * bytes are never served. Camel-case aliases are the same operations in
 * this package's naming style.
 */
export class WorkbookRegistry {
	readonly #driver: WorkbookDriver;

	constructor(driver: WorkbookDriver) {
		this.#driver = driver;
	}

	/**
	 * Store `bytes` under `digest`. Refuses (`WorkbookError`, nothing stored)
	 * when `digest` is not the SHA-256 of `bytes` (rule `digest_mismatch`)
	 * or when the memory-governance redaction scan would alter the content
	 * (rule `redaction_refused`, with the firing rule names in the message).
	 * Putting a digest that already holds the same bytes is idempotent and
	 * returns the digest.
	 */
	async putWorkbook(digest: string, bytes: Uint8Array): Promise<string> {
		assertWorkbookDigest(digest);
		if (!(bytes instanceof Uint8Array)) {
			throw new WorkbookError("io", "put_workbook takes a Uint8Array");
		}
		if (workbookDigest(bytes) !== digest) {
			throw new WorkbookError(
				"digest_mismatch",
				`workbook digest ${digest} is not the SHA-256 of the bytes offered; refused and nothing stored`,
			);
		}
		const scan = scanWorkbook(bytes);
		if (!scan.ok) {
			throw new WorkbookError(
				"redaction_refused",
				`workbook ${digest} refused by the memory-governance redaction scan (${scan.rules.join(", ")}); put already-clean content`,
			);
		}
		await this.#driver.putIfAbsent(digest, bytes);
		// A digest already holding different bytes is corruption, not an
		// idempotent hit: verify the stored bytes still name this digest.
		const stored = await this.#driver.read(digest);
		if (stored === null || workbookDigest(stored) !== digest) {
			throw new WorkbookError("corrupt", `workbook ${digest} does not match its digest after put; refusing to report success`);
		}
		return digest;
	}

	/**
	 * The bytes stored under `digest`, verified against it. Refuses typed
	 * when the digest is malformed (`bad_digest`), unknown (`not_found` —
	 * nothing is served) or no longer matches the stored bytes (`corrupt`,
	 * the bytes are not returned).
	 */
	async getWorkbook(digest: string): Promise<Uint8Array> {
		assertWorkbookDigest(digest);
		const stored = await this.#driver.read(digest);
		if (stored === null) {
			throw new WorkbookError("not_found", `no workbook is stored under digest ${digest}`);
		}
		if (workbookDigest(stored) !== digest) {
			throw new WorkbookError(
				"corrupt",
				`workbook ${digest} does not match its digest on read; refusing to serve its bytes (restore it from the archive or re-put a clean copy)`,
			);
		}
		return stored;
	}

	/** The registered digests, ascending. Listing only: no versions, no supersession (E1 deferred). */
	async listWorkbooks(): Promise<string[]> {
		return this.#driver.listDigests();
	}

	/** {@link putWorkbook} under the assignment's name. */
	async put_workbook(digest: string, bytes: Uint8Array): Promise<string> {
		return this.putWorkbook(digest, bytes);
	}

	/** {@link getWorkbook} under the assignment's name. */
	async get_workbook(digest: string): Promise<Uint8Array> {
		return this.getWorkbook(digest);
	}

	/** {@link listWorkbooks} under the assignment's name. */
	async list_workbooks(): Promise<string[]> {
		return this.listWorkbooks();
	}
}
