/**
 * Binary artefact store (Substrate 40 F12, SPE-51530): content-addressed bytes an agent hands to another through the fabric, scoped like memory.
 *
 * Bytes live in the existing `LocalBlobStore` (sha256-addressed, digest re-checked on every read, atomic fsynced writes). What this adds is the
 * reference: a manifest per (scope, digest) holding the name, media type, size, owner and time, so two scopes can hold the same bytes without
 * either learning the other has them, and a read is answered from the caller's scope only. A manifest is one small file written atomically
 * (temp + rename), so a crash leaves a whole manifest or none. Bytes without a manifest are unreachable. v1 is a single call capped at 4 MiB,
 * local disk only; there is no chunked upload and no remote store.
 *
 * The scope gate, the flag and the ledger note are the service's; this module is the storage and the input rules, and tests against a temp dir.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertDigest, BlobStoreError, LocalBlobStore } from "./blob-store.ts";
import type { ParseOutcome } from "./repo-scope.ts";

export const ARTEFACT_MAX_BYTES_DEFAULT = 4 * 1024 * 1024;
export const ARTEFACT_LIST_MAX = 200;
const NAME_MAX = 128;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;

export interface ArtefactSettings {
	enabled: boolean;
	/** Absolute directory; required when enabled. */
	dir: string | null;
	maxBytes: number;
	/** Per-scope total of distinct artefact bytes; null is unlimited. */
	quotaBytes: number | null;
}

export interface ArtefactManifest {
	scope: string;
	digest: string;
	name: string;
	media_type: string;
	bytes: number;
	owner: string;
	created_at: string;
}

/** `SUBSTRATE_ARTEFACTS` (off unless exactly `on`), `SUBSTRATE_ARTEFACT_DIR`, `SUBSTRATE_ARTEFACT_MAX_BYTES`, `SUBSTRATE_ARTEFACT_QUOTA_BYTES`. */
export function parseArtefactSettings(env: Record<string, string | undefined>): ParseOutcome<ArtefactSettings> {
	const enabled = (env.SUBSTRATE_ARTEFACTS?.trim().toLowerCase() ?? "") === "on";
	const dir = env.SUBSTRATE_ARTEFACT_DIR?.trim() || null;
	const number = (name: string, fallback: number | null): ParseOutcome<number | null> => {
		const raw = env[name]?.trim();
		if (raw === undefined || raw === "") return { ok: true, value: fallback };
		const parsed = Number(raw);
		if (!Number.isSafeInteger(parsed) || parsed < 1) return { ok: false, problem: `${name} must be a positive integer number of bytes` };
		return { ok: true, value: parsed };
	};
	const max = number("SUBSTRATE_ARTEFACT_MAX_BYTES", ARTEFACT_MAX_BYTES_DEFAULT);
	if (!max.ok) return max;
	const quota = number("SUBSTRATE_ARTEFACT_QUOTA_BYTES", null);
	if (!quota.ok) return quota;
	if (enabled && (dir === null || !dir.startsWith("/"))) return { ok: false, problem: "SUBSTRATE_ARTEFACTS=on needs SUBSTRATE_ARTEFACT_DIR set to an absolute directory" };
	return { ok: true, value: { enabled, dir, maxBytes: max.value ?? ARTEFACT_MAX_BYTES_DEFAULT, quotaBytes: quota.value } };
}

export interface PutInput {
	name?: unknown;
	media_type?: unknown;
	content_base64?: unknown;
}

function hasControlChar(text: string): boolean {
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0;
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

/** Validates a put and decodes its bytes. The decoded size is checked against the cap before anything is stored. */
export function parsePut(input: PutInput, maxBytes: number): ParseOutcome<{ name: string; media_type: string; bytes: Uint8Array }> {
	if (typeof input.name !== "string" || input.name.length === 0 || input.name.length > NAME_MAX || hasControlChar(input.name)) {
		return { ok: false, problem: `name must be 1-${NAME_MAX} printable characters` };
	}
	if (typeof input.media_type !== "string" || !MEDIA_TYPE.test(input.media_type)) return { ok: false, problem: "media_type must look like type/subtype, lower-case (for example application/pdf)" };
	if (typeof input.content_base64 !== "string" || input.content_base64.length === 0) return { ok: false, problem: "content_base64 is missing" };
	// Bound the work before decoding: base64 expands by 4/3, so anything beyond that is over the cap whatever it decodes to.
	if (input.content_base64.length > Math.ceil((maxBytes * 4) / 3) + 4) return { ok: false, problem: `the artefact is over the ${maxBytes}-byte limit` };
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input.content_base64) || input.content_base64.length % 4 !== 0) return { ok: false, problem: "content_base64 is not valid base64" };
	const bytes = Buffer.from(input.content_base64, "base64");
	if (bytes.byteLength === 0) return { ok: false, problem: "content_base64 decodes to no bytes" };
	if (bytes.byteLength > maxBytes) return { ok: false, problem: `the artefact is ${bytes.byteLength} bytes; the limit is ${maxBytes}` };
	return { ok: true, value: { name: input.name, media_type: input.media_type, bytes } };
}

export type PutOutcome = { ok: true; manifest: ArtefactManifest; deduped: boolean } | { ok: false; error: "artefact-quota"; problem: string };

export class ArtefactStore {
	readonly #blobs: LocalBlobStore;
	readonly #refs: string;
	readonly #quota: number | null;

	constructor(dir: string, options: { maxBytes: number; quotaBytes: number | null }) {
		this.#blobs = new LocalBlobStore(join(dir, "blobs"), { maxBytes: options.maxBytes });
		this.#refs = join(dir, "refs");
		this.#quota = options.quotaBytes;
	}

	#key(scope: string, digest: string): string {
		return `${createHash("sha256").update(scope).digest("hex").slice(0, 24)}.${digest}.json`;
	}

	#prefix(scope: string): string {
		return `${createHash("sha256").update(scope).digest("hex").slice(0, 24)}.`;
	}

	async #readManifest(file: string): Promise<ArtefactManifest | null> {
		try {
			return JSON.parse(await readFile(join(this.#refs, file), "utf8")) as ArtefactManifest;
		} catch {
			return null;
		}
	}

	/** Every manifest of `scope`, newest first. The scope in the manifest is re-checked, so a prefix collision can never leak another scope's row. */
	async list(scope: string, limit = ARTEFACT_LIST_MAX): Promise<ArtefactManifest[]> {
		let files: string[];
		try {
			files = (await readdir(this.#refs)).filter((file) => file.startsWith(this.#prefix(scope)) && file.endsWith(".json"));
		} catch {
			return [];
		}
		const rows: ArtefactManifest[] = [];
		for (const file of files) {
			const row = await this.#readManifest(file);
			if (row !== null && row.scope === scope) rows.push(row);
		}
		return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, Math.max(1, Math.min(limit, ARTEFACT_LIST_MAX)));
	}

	/** Stores the bytes and a manifest for (scope, digest). The same bytes again in the same scope is a dedupe: the first manifest stands and nothing is added to the quota. */
	async put(scope: string, owner: string, input: { name: string; media_type: string; bytes: Uint8Array }, now: Date): Promise<PutOutcome> {
		const existing = await this.list(scope, ARTEFACT_LIST_MAX);
		const digestHint = new Bun.CryptoHasher("sha256").update(input.bytes).digest("hex");
		const prior = existing.find((row) => row.digest === digestHint);
		if (prior !== undefined) return { ok: true, manifest: prior, deduped: true };
		if (this.#quota !== null) {
			const used = existing.reduce((sum, row) => sum + row.bytes, 0);
			if (used + input.bytes.byteLength > this.#quota) return { ok: false, error: "artefact-quota", problem: `this scope holds ${used} of its ${this.#quota} artefact bytes; ${input.bytes.byteLength} more does not fit` };
		}
		const digest = await this.#blobs.put(input.bytes);
		const manifest: ArtefactManifest = { scope, digest, name: input.name, media_type: input.media_type, bytes: input.bytes.byteLength, owner, created_at: now.toISOString() };
		await mkdir(this.#refs, { recursive: true, mode: 0o700 });
		const temp = join(this.#refs, `.tmp-${randomBytes(8).toString("hex")}`);
		try {
			await writeFile(temp, JSON.stringify(manifest), { mode: 0o600 });
			await rename(temp, join(this.#refs, this.#key(scope, digest)));
		} catch (error) {
			await unlink(temp).catch(() => undefined);
			throw error;
		}
		return { ok: true, manifest, deduped: false };
	}

	/**
	 * The manifest and bytes of (scope, digest), or null when this scope holds no such artefact: a digest another scope holds is the same null, so a read
	 * never confirms another scope's content. The bytes are re-verified against the digest by the blob store; a tampered blob throws `corrupt`.
	 */
	async get(scope: string, digest: string): Promise<{ manifest: ArtefactManifest; bytes: Uint8Array } | null> {
		assertDigest(digest);
		const manifest = await this.#readManifest(this.#key(scope, digest));
		if (manifest === null || manifest.scope !== scope) return null;
		const bytes = await this.#blobs.get(digest);
		return bytes === null ? null : { manifest, bytes };
	}
}

export { BlobStoreError };
