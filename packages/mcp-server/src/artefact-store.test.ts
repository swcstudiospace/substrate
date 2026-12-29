import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARTEFACT_INDEX_SCOPES, ARTEFACT_LIST_MAX, ArtefactStore, BlobStoreError, parseArtefactSettings, parsePut } from "./artefact-store.ts";

let dir = "";
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "artefacts-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-12-19T12:00:00.000Z");
const b64 = (text: string) => Buffer.from(text).toString("base64");
const put = (name = "a.txt", text = "hello", media = "text/plain") => {
	const parsed = parsePut({ name, media_type: media, content_base64: b64(text) }, 1024);
	if (!parsed.ok) throw new Error(parsed.problem);
	return parsed.value;
};

describe("settings", () => {
	test("off by default; on needs an absolute dir; sizes must be positive integers", () => {
		expect(parseArtefactSettings({})).toMatchObject({ ok: true, value: { enabled: false, maxBytes: 4 * 1024 * 1024, quotaBytes: null } });
		expect(parseArtefactSettings({ SUBSTRATE_ARTEFACTS: "on" }).ok).toBe(false);
		expect(parseArtefactSettings({ SUBSTRATE_ARTEFACTS: "on", SUBSTRATE_ARTEFACT_DIR: "rel" }).ok).toBe(false);
		expect(parseArtefactSettings({ SUBSTRATE_ARTEFACTS: "on", SUBSTRATE_ARTEFACT_DIR: "/data/a", SUBSTRATE_ARTEFACT_QUOTA_BYTES: "100" })).toMatchObject({ ok: true, value: { enabled: true, quotaBytes: 100 } });
		expect(parseArtefactSettings({ SUBSTRATE_ARTEFACT_MAX_BYTES: "0" }).ok).toBe(false);
		expect(parseArtefactSettings({ SUBSTRATE_ARTEFACT_MAX_BYTES: "1.5" }).ok).toBe(false);
	});
});

describe("manifests", () => {
	test("returns every manifest of a scope, past the listing's cap", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: null });
		const total = ARTEFACT_LIST_MAX + 1;
		for (let index = 0; index < total; index += 1) await store.put("repo:a/b", "omp", put(`f${index}`, `body ${index}`), NOW);
		expect(await store.list("repo:a/b")).toHaveLength(ARTEFACT_LIST_MAX);
		expect(await store.manifests("repo:a/b")).toHaveLength(total);
		expect(await store.manifests("repo:other/none")).toEqual([]);
	});
});

describe("parsePut", () => {
	test("refuses a bad name, media type, base64, empty content, and anything over the cap at the boundary", () => {
		const ok = { name: "a", media_type: "text/plain", content_base64: b64("x") };
		expect(parsePut(ok, 10).ok).toBe(true);
		for (const bad of [{ ...ok, name: "" }, { ...ok, name: "a\nb" }, { ...ok, media_type: "Text/Plain" }, { ...ok, media_type: "text" }, { ...ok, content_base64: "!!!!" }, { ...ok, content_base64: "" }, { ...ok, content_base64: 5 }]) {
			expect(parsePut(bad, 10).ok).toBe(false);
		}
		expect(parsePut({ ...ok, content_base64: b64("x".repeat(10)) }, 10).ok).toBe(true);
		expect(parsePut({ ...ok, content_base64: b64("x".repeat(11)) }, 10).ok).toBe(false);
	});
});

describe("store", () => {
	test("put then get round-trips the bytes; the same bytes again in the scope dedupes and keeps the first manifest", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: null });
		const first = await store.put("agent:omp", "omp", put("a.txt", "hello"), NOW);
		expect(first).toMatchObject({ ok: true, deduped: false, manifest: { name: "a.txt", bytes: 5, owner: "omp" } });
		const again = await store.put("agent:omp", "muse", put("renamed.txt", "hello"), new Date(NOW.getTime() + 1000));
		expect(again).toMatchObject({ ok: true, deduped: true, manifest: { name: "a.txt", owner: "omp" } });
		const got = await store.get("agent:omp", first.ok ? first.manifest.digest : "");
		expect(Buffer.from(got?.bytes ?? []).toString()).toBe("hello");
	});

	test("a scope never reads another scope's artefact, even by its digest, and the miss looks like any other", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: null });
		const stored = await store.put("agent:omp", "omp", put(), NOW);
		const digest = stored.ok ? stored.manifest.digest : "";
		expect(await store.get("agent:muse", digest)).toBeNull();
		expect(await store.get("agent:omp", "0".repeat(64))).toBeNull();
		expect(await store.list("agent:muse")).toEqual([]);
		expect((await store.list("agent:omp")).map((row) => row.digest)).toEqual([digest]);
	});

	test("a malformed digest is refused before any path is built", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: null });
		await expect(store.get("agent:omp", "../../etc/passwd")).rejects.toBeInstanceOf(BlobStoreError);
	});

	test("the quota counts distinct bytes per scope; a dedupe costs nothing and another scope has its own", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: 8 });
		expect((await store.put("agent:omp", "omp", put("a", "12345"), NOW)).ok).toBe(true);
		expect((await store.put("agent:omp", "omp", put("a2", "12345"), NOW)).ok).toBe(true);
		expect(await store.put("agent:omp", "omp", put("b", "6789"), NOW)).toMatchObject({ ok: false, error: "artefact-quota" });
		expect((await store.put("agent:muse", "muse", put("b", "6789"), NOW)).ok).toBe(true);
		expect(await store.list("agent:omp")).toHaveLength(1);
	});

	test("the store total bounds every scope together, so new scope names cannot add room; a refused put gives its reservation back", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: 8, totalBytes: 10 });
		expect((await store.put("graph:a", "omp", put("a", "12345"), NOW)).ok).toBe(true);
		expect((await store.put("graph:b", "omp", put("b", "12345"), NOW)).ok).toBe(true);
		expect(await store.put("graph:c", "omp", put("c", "x"), NOW)).toMatchObject({ ok: false, error: "artefact-quota" });
		const reopened = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: 8, totalBytes: 11 });
		expect(await reopened.put("graph:c", "omp", put("c", "xy"), NOW)).toMatchObject({ ok: false, error: "artefact-quota" });
		expect((await reopened.put("graph:c", "omp", put("c", "x"), NOW)).ok).toBe(true);
	});

	test("the list index holds a bounded number of scopes; a scope dropped from it lists its puts from disk", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: null });
		expect(await store.list("graph:first")).toEqual([]);
		for (let i = 0; i < ARTEFACT_INDEX_SCOPES; i++) await store.list(`graph:s${i}`);
		const stored = await store.put("graph:first", "omp", put("a", "late"), NOW);
		expect((await store.list("graph:first")).map((row) => row.digest)).toEqual([stored.ok ? stored.manifest.digest : ""]);
	});

	test("past the list cap the quota still counts every artefact and the dedupe still finds the first manifest", async () => {
		const count = ARTEFACT_LIST_MAX + 50;
		const first = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: count * 3 });
		for (let i = 0; i < count; i++) expect((await first.put("agent:omp", "omp", put(`n${i}`, String(i).padStart(3, "0")), new Date(NOW.getTime() + i * 1000))).ok).toBe(true);
		const reopened = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: count * 3 });
		expect(await reopened.put("agent:omp", "omp", put("over", "zzz"), NOW)).toMatchObject({ ok: false, error: "artefact-quota" });
		expect(await reopened.put("agent:omp", "muse", put("again", "000"), new Date(NOW.getTime() + 10_000_000))).toMatchObject({ ok: true, deduped: true, manifest: { name: "n0", created_at: NOW.toISOString() } });
	}, 60_000);

	test("concurrent puts of the same bytes store one manifest, and concurrent distinct puts never pass the quota", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: 10 });
		const same = await Promise.all(Array.from({ length: 5 }, (_, i) => store.put("agent:omp", "omp", put(`same${i}`, "12345"), new Date(NOW.getTime() + i * 1000))));
		expect(same.filter((outcome) => outcome.ok && !outcome.deduped)).toHaveLength(1);
		const kept = (await store.list("agent:omp"))[0];
		expect(same.every((outcome) => outcome.ok && outcome.manifest.created_at === kept?.created_at)).toBe(true);
		const distinct = await Promise.all(["aaaa", "bbbb", "cccc"].map((text) => store.put("agent:omp", "omp", put(text, text), NOW)));
		expect(distinct.filter((outcome) => outcome.ok)).toHaveLength(1);
		expect((await store.list("agent:omp")).reduce((sum, row) => sum + row.bytes, 0)).toBe(9);
	});

	test("a blob tampered on disk is refused on read, never served", async () => {
		const store = new ArtefactStore(dir, { maxBytes: 1024, quotaBytes: null });
		const stored = await store.put("agent:omp", "omp", put("a", "hello"), NOW);
		const digest = stored.ok ? stored.manifest.digest : "";
		await writeFile(join(dir, "blobs", digest.slice(0, 2), digest), "tampered");
		await expect(store.get("agent:omp", digest)).rejects.toBeInstanceOf(BlobStoreError);
	});
});
