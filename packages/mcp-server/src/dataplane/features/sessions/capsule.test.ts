import { describe, expect, test } from "bun:test";
import { exportCapsule, importCapsule, type CapsuleEntry } from "../../../capsule.ts";
import { entryHashFor, type CapsuleRecord } from "../../../memory-record.ts";
import type { MemoryWriteRequest } from "../../../types.ts";
import { sha256 } from "./shared.ts";
import { archiveCapsule, type ArchiveData, type ImportData } from "./capsule.ts";
import { blobStore, clock, codex, harness, operator } from "./testkit.ts";

function record(id: string, text: string): CapsuleRecord {
	const content = { scope: "repo:app", kind: "fact" as const, subject: id, text };
	return {
		id,
		version: 1,
		supersedes: null,
		superseded_by: null,
		forgotten_by: null,
		state: "current",
		provenance: { writer: "omp", actor: "agent", trust: "agent-claimed", source_event: null, session_id: null, graph_id: null, repo: null, created: "2026-01-01T00:00:00.000Z" },
		content_hash: entryHashFor(content, "omp").v1,
		content,
	};
}

const capsule = (entries: CapsuleEntry[]) => exportCapsule(entries, { producer: "substrate-mcp", now: clock().now });

function world() {
	const time = clock();
	const store = blobStore();
	const forgotten = new Set<string>();
	const written = new Map<string, MemoryWriteRequest>();
	const sql = ((strings: TemplateStringsArray, ...values: string[]) => {
		if (strings[0]?.includes("superseded_by like")) return Promise.resolve([...forgotten].filter((id) => id > (values[1] ?? "")).map((id) => ({ id })));
		return Promise.resolve([]);
	}) as unknown;
	const writeMemory = (async (request: MemoryWriteRequest) => {
		const key = request.idempotency_key ?? "";
		const deduplicated = written.has(key);
		written.set(key, request);
		return { outcome: "accepted", verified_persisted: true, reason: "ok", remedy: "", idempotency_key: key, writer: request.writer, ...(deduplicated ? { deduplicated } : {}) };
	}) as never;
	const h = harness({ now: time.now, sql: sql as never, substrate: { sessionBlobs: () => store.blobs, writeMemory } });
	const context = { features: h.features, lock: h.lock, deps: {} } as never;
	const submit = (bytes: Uint8Array) => h.create<ImportData>(codex, "CF-SESSIONS-17", { bytes_base64: Buffer.from(bytes).toString("base64") });
	return { time, h, store, forgotten, written, context, submit };
}

describe("capsule archive", () => {
	const fetched = async (w: ReturnType<typeof world>, digest: string) => {
		const found = await w.h.query(operator, "CF-SESSIONS-16", "fetch", { digest });
		if (!found.ok) throw new Error(found.error);
		return Buffer.from((found.result as { bytes_base64: string }).bytes_base64, "base64");
	};

	test("Given an anchored hour, when the capsule is fetched later, then its bytes hash to the digest in the ledger note.", async () => {
		const w = world();
		const output = capsule([record("mem_1", "kept")]);
		expect(await archiveCapsule(w.context, output, "evt_1")).toEqual({ stored: true });
		expect(sha256(await fetched(w, output.digest))).toBe(output.digest);
	});

	test("Given a forget after storage, when swept, then the old bytes holding the text are deleted and the Merkle root is unchanged.", async () => {
		const w = world();
		const output = capsule([record("mem_1", "secret plan"), record("mem_2", "kept")]);
		await archiveCapsule(w.context, output, "evt_1");
		w.forgotten.add("mem_1");
		await w.h.sweep();
		const after = await w.h.features.get<ArchiveData>("CF-SESSIONS-16", output.digest);
		expect(after?.state).toBe("redacted");
		expect(w.store.held.has(output.digest)).toBe(false);
		const copy = importCapsule(await fetched(w, output.digest));
		if (!copy.ok) throw copy.error;
		expect(copy.capsule.manifest.root_digest).toBe(output.manifest.root_digest);
		expect([...w.store.held.values()].some((bytes) => Buffer.from(bytes).includes("secret plan"))).toBe(false);
	});

	test("Given the newest capsule passes retention, when swept, then it is kept.", async () => {
		const w = world();
		const output = capsule([record("mem_1", "kept")]);
		await archiveCapsule(w.context, output, "evt_1");
		w.time.advance(365 * 86_400);
		await w.h.sweep();
		expect((await w.h.features.get("CF-SESSIONS-16", output.digest))?.state).toBe("stored");
		expect(w.store.held.has(output.digest)).toBe(true);
	});
});

describe("capsule bytes", () => {
	test("a swept capsule is not read again while nothing in it is forgotten", async () => {
		const w = world();
		await archiveCapsule(w.context, capsule([record("mem_1", "read once")]), "evt_1");
		const get = w.store.blobs.get;
		let reads = 0;
		w.store.blobs.get = (digest) => {
			reads += 1;
			return get(digest);
		};
		w.forgotten.add("mem_elsewhere");
		await w.h.sweep();
		await w.h.sweep();
		expect(reads).toBe(1);
	});

	test("a rejected import leaves no bytes behind", async () => {
		const w = world();
		const output = capsule([record("mem_1", "never recorded")]);
		const made = await w.submit(output.bytes);
		expect(made.ok && made.record.state).toBe("rejected");
		expect(w.store.held.has(output.digest)).toBe(false);
	});

	test("one surface cannot pile up unfinished imports", async () => {
		const w = world();
		const submitted: boolean[] = [];
		for (let n = 0; n < 5; n += 1) {
			const output = capsule([record(`mem_${n}`, `pending ${n}`)]);
			await archiveCapsule(w.context, output, "evt_1");
			submitted.push((await w.submit(output.bytes)).ok);
		}
		expect(submitted).toEqual([true, true, true, true, false]);
	});
});

describe("capsule import", () => {
	const approve = async (w: ReturnType<typeof world>, key: string) => {
		await w.h.act(operator, "CF-SESSIONS-17", key, "approve");
		return w.h.features.get<ImportData>("CF-SESSIONS-17", key);
	};
	const admitted = async (w: ReturnType<typeof world>, output: ReturnType<typeof capsule>) => {
		await archiveCapsule(w.context, output, "evt_1");
		const made = await w.submit(output.bytes);
		if (!made.ok) throw new Error(made.error);
		return made.record.key;
	};

	test("Given a valid capsule with one tombstone, when imported, then live records appear with their provenance and the tombstone adds nothing.", async () => {
		const w = world();
		const tombstone = { id: "mem_2", content_hash: "a".repeat(64), tombstone: { reason: "forgotten", at: "2026-01-01T00:00:00.000Z" } };
		const done = await approve(w, await admitted(w, capsule([record("mem_1", "live"), tombstone])));
		expect(done?.data.result).toEqual({ imported: 1, skippedDuplicate: 0, skippedTombstone: 1, refused: [] });
		expect([...w.written.values()].map((write) => [write.text, write.writer])).toEqual([["live", "omp"]]);
	});

	test("Given a single edited record, when submitted, then it is rejected before any write.", async () => {
		const w = world();
		const output = capsule([record("mem_1", "original")]);
		const edited = new TextEncoder().encode(new TextDecoder().decode(output.bytes).replace("original", "tampered"));
		const made = await w.submit(edited);
		if (!made.ok) throw new Error(made.error);
		expect((await w.h.features.get("CF-SESSIONS-17", made.record.key))?.state).toBe("rejected");
		expect(w.written.size).toBe(0);
	});

	test("Given two imports of one capsule run together, when both finish, then each record exists once.", async () => {
		const w = world();
		const output = capsule([record("mem_1", "once")]);
		const key = await admitted(w, output);
		await w.submit(output.bytes);
		await Promise.all([approve(w, key), approve(w, key)]);
		expect(w.written.size).toBe(1);
		expect((await w.h.features.get("CF-SESSIONS-17", key))?.state).toBe("imported");
	});
});
