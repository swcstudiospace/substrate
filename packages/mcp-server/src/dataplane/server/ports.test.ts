import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { ManifestRow } from "../../corpus/store.ts";
import { IndexStore } from "../../index-store.ts";
import { type CorpusHostDeps, createCorpusHost } from "./corpus-host.ts";
import { createRecallPorts, findDecisionMemo, type RecallPortsDeps } from "./recall-ports.ts";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withCorpusLock } from "../../corpus/ingest.ts";

function hostWith(references: number) {
	const deleted: string[][] = [];
	const tombstoned: string[] = [];
	const deps = {
		store: {
			rowFor: async () => ({ state: "active", sha256: "a".repeat(64), documentId: "doc-1" }) as ManifestRow,
			activeReferences: async () => references,
			markTombstoned: async (repo: string, path: string) => {
				tombstoned.push(`${repo}:${path}`);
				return true;
			},
		},
		plane: {
			deleteDocuments: async (ids: readonly string[]) => {
				deleted.push([...ids]);
				return { deleted: [...ids], failed: [] };
			},
		},
		sql: {} as SQL,
		checkouts: () => [],
		docsHolds: () => false,
		changed: async () => undefined,
	};
	return { host: createCorpusHost(deps as unknown as CorpusHostDeps), deleted, tombstoned };
}

describe("corpus host tombstone", () => {
	test("keeps a plane document another active row shares", async () => {
		const { host, deleted, tombstoned } = hostWith(2);
		expect(await host.tombstone("o/r", "a.md", "a".repeat(64))).toBe("removed");
		expect(deleted).toEqual([]);
		expect(tombstoned).toEqual(["o/r:a.md"]);
	});

	test("leaves a row that now holds other content", async () => {
		const { host, deleted, tombstoned } = hostWith(1);
		expect(await host.tombstone("o/r", "a.md", "b".repeat(64))).toBe("changed");
		expect([deleted, tombstoned]).toEqual([[], []]);
	});
});

describe("corpus host delete and resend", () => {
	test("an unheld delete waits for the ingest holding the lock and then sees its row", async () => {
		let references = 0;
		const deleted: string[] = [];
		const host = createCorpusHost({
			store: { activeReferences: async () => references },
			plane: {
				deleteDocuments: async (ids: readonly string[]) => {
					deleted.push(...ids);
					return { deleted: [...ids], failed: [] };
				},
			},
			docsHolds: () => false,
		} as unknown as CorpusHostDeps);
		const writing = Promise.withResolvers<void>();
		const ingest = withCorpusLock(async () => {
			await writing.promise;
			references = 1;
		});
		const removal = host.removeUnheld("doc-1");
		writing.resolve();
		const [, removed] = await Promise.all([ingest, removal]);
		expect([removed.held, deleted]).toEqual([true, []]);
	});

	test("a plane that returns no text is re-sent from a checkout holding the indexed bytes, and otherwise left alone", async () => {
		const directory = await mkdtemp(join(tmpdir(), "corpus-host-"));
		try {
			await Bun.write(join(directory, "a.md"), "indexed text");
			const calls: string[] = [];
			const host = createCorpusHost({
				indexBackend: false,
				checkouts: () => [directory],
				planningRoots: [],
				mirrorDir: join(directory, "mirrors"),
				plane: {
					lookupDocument: async () => "present",
					deleteDocuments: async () => {
						calls.push("delete");
						return { deleted: [], failed: [] };
					},
					insertBatch: async (documents: { text: string }[]) => {
						calls.push(`insert ${documents[0]?.text}`);
						return [{ status: "ingested" }];
					},
				},
			} as unknown as CorpusHostDeps);
			const row = { repo: "o/r", path: "a.md", documentId: "doc-1", bytes: 12, sha256: createHash("sha256").update("indexed text").digest("hex"), kind: "doc", tier: 1, source: "fs", commit: null } as unknown as ManifestRow;
			expect(await host.resend({ ...row, sha256: "0".repeat(64) })).toBe("no-text");
			expect(calls).toEqual([]);
			expect(await host.resend(row)).toBe("sent");
			expect(calls).toEqual(["delete", "insert indexed text"]);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	test("with no registry, text comes from a planning root or a mirror of the row's repository, and only as indexed", async () => {
		const directory = await mkdtemp(join(tmpdir(), "corpus-host-"));
		try {
			const root = join(directory, "checkout");
			const mirrorDir = join(directory, "mirrors");
			await Bun.write(join(root, "a.md"), "indexed text");
			const git = (cwd: string, ...args: string[]) => {
				const run = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd });
				if (run.exitCode !== 0) throw new Error(run.stderr.toString());
				return run.stdout.toString().trim();
			};
			git(root, "init", "-q");
			git(root, "remote", "add", "origin", "git@github.com:Acme/Docs.git");
			const row = { repo: "acme/docs", path: "a.md", bytes: 12, sha256: createHash("sha256").update("indexed text").digest("hex"), commit: null } as unknown as ManifestRow;
			const host = (planningRoots: string[]) => createCorpusHost({ indexBackend: false, checkouts: () => [], planningRoots, mirrorDir } as unknown as CorpusHostDeps);

			expect(await host([root]).storedText(row)).toBe("indexed text");
			expect(await host([root]).storedText({ ...row, repo: "acme/other" })).toBeNull();
			git(root, "add", "a.md");
			git(root, "commit", "-qm", "one");
			const commit = git(root, "rev-parse", "HEAD");
			await Bun.write(join(root, "a.md"), "changed text");
			expect(await host([root]).storedText({ ...row, commit: null, sha256: "0".repeat(64) })).toBeNull();
			// The checkout moved on: the indexed bytes are still the object at the row's commit, here and in a bare mirror.
			git(root, "commit", "-qam", "two");
			expect(await host([root]).storedText({ ...row, commit })).toBe("indexed text");
			git(directory, "clone", "-q", "--mirror", root, join(mirrorDir, "acme-docs"));
			git(join(mirrorDir, "acme-docs"), "remote", "set-url", "origin", "https://github.com/acme/docs.git");
			expect(await host([]).storedText({ ...row, commit })).toBe("indexed text");
			expect(await host([]).storedText(row)).toBeNull();
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	const pgUrl = process.env.SUBSTRATE_TEST_PG_URL?.trim();
	test.skipIf(!pgUrl)("the yield audit slice reads the manifest's real columns", async () => {
		const index = new IndexStore(pgUrl as string);
		const sql = new SQL(pgUrl as string);
		const repo = `ut-audit-${process.pid}-${Date.now()}/docs`;
		try {
			await index.migrate();
			await sql`insert into corpus_documents (repo, path, kind, tier, sha256, bytes, source, docs_document_id) values
				(${repo}, 'held.md', 'doc', 1, ${"a".repeat(64)}, 1, 'fs', 'doc-held'),
				(${repo}, 'unheld.md', 'doc', 1, ${"b".repeat(64)}, 1, 'fs', null)`;
			const slice = await createCorpusHost({ sql } as unknown as CorpusHostDeps).auditSlice(1_000_000);
			expect(slice.filter((found) => found.repo === repo).map((found) => [found.path, found.documentId])).toEqual([["held.md", "doc-held"]]);
		} finally {
			await sql`delete from corpus_documents where repo = ${repo}`.catch(() => undefined);
			await sql.close();
			await index.close();
		}
	});

	test("a degraded search says nothing about a gap", async () => {
		const sql = (async (strings: TemplateStringsArray) => (strings.join("").includes("not degraded") ? [] : [{ best: null, at: new Date() }])) as unknown as SQL;
		const host = createCorpusHost({ sql } as unknown as CorpusHostDeps);
		expect(await host.retrievals.latest("h", "2026-01-01T00:00:00.000Z")).toBeNull();
	});
});

describe("recall ports", () => {
	const nexus = {
		configured: true,
		executeKip: async () => ({ ok: true, value: JSON.stringify({ spaces: ["sub-shared", { id: "sub-omp" }] }) }),
	};
	const build = (over: Partial<Record<keyof RecallPortsDeps, unknown>>) => createRecallPorts({ sql: null, ledger: null, nexus, parityChecked: false, ...over } as unknown as RecallPortsDeps);

	test("the standby embedding plane starts barred while parity is checked", () => {
		const barred: unknown[] = [];
		build({ parityChecked: true, setEmbedPeerAdmitted: (plane: string, admitted: boolean) => barred.push([plane, admitted]) });
		expect(barred).toEqual([["tailnet", false]]);
	});

	test("the Nexus lists its own spaces", async () => {
		const ports = build({});
		expect(await ports.nexusSpaces?.()).toEqual(["sub-shared", "sub-omp"]);
	});

	test("every stored verdict is read, page after page, and the high water is the newest", async () => {
		const rows = Array.from({ length: 5001 }, (_, n) => ({ writer: "omp", source: "hindsight", outcome: "used", created_at: new Date(n), exact: String(n), recall_id: "r", item_key: String(n) }));
		let page = 0;
		const sql = (async (strings: TemplateStringsArray) => (strings.join("").includes("max(") ? [{ at: new Date(5000) }] : rows.slice(page++ * 5000).slice(0, 5000))) as unknown as SQL;
		const ports = build({ sql });
		expect(await ports.recallVerdictsSince?.("doc", new Date(0).toISOString())).toHaveLength(5001);
		expect(await ports.recallVerdictHighWater?.("doc")).toBe(new Date(5000).toISOString());
	});
});

describe("decision memo lookup", () => {
	const listing = (result: unknown) => async () => Response.json({ result });

	test("matches the whole memo of a successful transaction only", async () => {
		const found = await findDecisionMemo(
			listing([
				{ signature: "failed", memo: "[9] anda:v1:x", err: { InstructionError: 0 } },
				{ signature: "longer", memo: "[10] anda:v1:xy", err: null },
				{ signature: "sig", memo: "[9] anda:v1:x", err: null },
			]),
			"http://rpc",
			"signer",
			"anda:v1:x",
		);
		expect(found).toBe("sig");
	});

	test("rejects when the RPC cannot be read, so nothing is taken as unsent", async () => {
		await expect(findDecisionMemo(async () => new Response("{}", { status: 503 }), "http://rpc", "signer", "m")).rejects.toThrow();
	});
});
