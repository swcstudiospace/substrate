import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "@substrate/audit";
import { createRpc, HOUR_MS, merkleRootHex } from "@substrate/ledger";
import { eventHash, sha256Hex } from "../../../event.ts";
import { divergencesOffThread } from "./audit-verify.ts";
import { blindCommitment } from "./privacy.ts";
import { HOUR0, OMP, OPERATOR, PUBKEY, World } from "./testkit.ts";
import { type Bundle, bundleDigestOf, verifyBundle } from "./verify-bundle.ts";

async function withAudit(run: (path: string, log: AuditLog) => Promise<void>): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "ledger-audit-"));
	try {
		const path = join(dir, "audit.jsonl");
		await run(path, new AuditLog({ path }));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const record = { surface: "omp", tool: "graph_claim", decision: "allowed", mode: "fail-closed" } as const;

describe("CF-LEDGER-07", () => {
	test("Given a rewritten audit entry before a committed head, then divergence is detected.", async () => {
		await withAudit(async (path, log) => {
			for (let i = 0; i < 3; i++) await log.append(record);
			const world = new World();
			const harness = world.start(["CF-LEDGER-07"], { config: { audit: { path } } });
			await harness.sweep();
			world.anchor(world.now - (world.now % HOUR_MS));
			await harness.sweep();
			expect((await harness.features.list("CF-LEDGER-07"))[0]?.state).toBe("anchored");
			writeFileSync(path, readFileSync(path, "utf8").replace("graph_claim", "graph_steal"));
			world.now += 24 * HOUR_MS;
			await harness.sweep();
			expect((await harness.features.list("CF-LEDGER-07"))[0]?.state).toBe("diverged");
		});
	});

	test("Given no new audit records in an hour, then no duplicate commitment is made.", async () => {
		await withAudit(async (path, log) => {
			await log.append(record);
			const world = new World();
			const harness = world.start(["CF-LEDGER-07"], { config: { audit: { path } } });
			await harness.sweep();
			world.now += HOUR_MS;
			await harness.sweep();
			expect(await harness.features.list("CF-LEDGER-07")).toHaveLength(1);
			expect(world.events.filter((event) => event.payload["action"] === "audit.head")).toHaveLength(1);
		});
	});

	test("a verdict the next verification clears never diverges the head", async () => {
		await withAudit(async (path, log) => {
			await log.append(record);
			let verdict: string | null = "record 1 was rewritten";
			const world = new World();
			const harness = world.start(["CF-LEDGER-07"], { config: { audit: { path } }, ports: { auditDivergences: async (_path, heads) => heads.map(() => verdict) } });
			const committedHour = world.now - (world.now % HOUR_MS);
			await harness.sweep();
			verdict = null;
			world.now += 24 * HOUR_MS;
			await harness.sweep();
			world.anchor(committedHour);
			await harness.sweep();
			expect((await harness.features.list("CF-LEDGER-07"))[0]?.state).toBe("anchored");
		});
	});

	test("the sweep commits the checkpoint's head without reading the chain's files", async () => {
		await withAudit(async (path) => {
			const hash = "a".repeat(64);
			writeFileSync(`${path}.checkpoint`, JSON.stringify({ seq: 3, hash, ts: new Date(HOUR0).toISOString() }));
			// A directory under a segment's name: any walk of the chain throws on it.
			mkdirSync(`${path}.1-2.jsonl`);
			const harness = new World().start(["CF-LEDGER-07"], { config: { audit: { path } }, ports: { auditDivergences: async (_path, heads) => heads.map(() => null) } });
			await harness.sweep();
			expect(await harness.features.list("CF-LEDGER-07")).toMatchObject([{ state: "committed", data: { seq: 3, headHash: hash } }]);
		});
	});

	test("sweeps walk the chain once a day, however many heads they commit", async () => {
		await withAudit(async (path, log) => {
			const walked: number[] = [];
			const world = new World();
			const harness = world.start(["CF-LEDGER-07"], {
				config: { audit: { path } },
				ports: {
					auditDivergences: async (_path, heads) => {
						walked.push(heads.length);
						return heads.map(() => null);
					},
				},
			});
			for (let i = 0; i < 4; i++) {
				await log.append(record);
				await harness.sweep();
				world.now += HOUR_MS;
			}
			expect(walked).toEqual([1]);
			world.now += 24 * HOUR_MS;
			await harness.sweep();
			expect(walked).toEqual([1, 4]);
		});
	});

	test("a reviewed known break does not refuse a head or diverge it", async () => {
		await withAudit(async (path, log) => {
			for (let i = 0; i < 3; i++) await log.append(record);
			const [first = "", ...rest] = readFileSync(path, "utf8").split("\n");
			const torn = '{"seq":';
			writeFileSync(path, [first, torn, ...rest].join("\n"));
			const { seq, hash } = JSON.parse(rest[1] ?? "") as { seq: number; hash: string };
			const breaksPath = `${path}.breaks.json`;
			const after = (JSON.parse(first) as { hash: string }).hash;
			writeFileSync(breaksPath, JSON.stringify([{ kind: "torn", after, sha256: sha256Hex(torn), seq: 1, note: "test" }]));

			const unlisted = new World().start(["CF-LEDGER-07"], { config: { audit: { path } } });
			expect((await unlisted.create(OPERATOR, "CF-LEDGER-07", { seq, head_hash: hash })).ok).toBe(false);

			const world = new World();
			const harness = world.start(["CF-LEDGER-07"], { config: { audit: { path } }, ports: { auditDivergences: (file, heads) => divergencesOffThread(file, heads, breaksPath) } });
			expect((await harness.create(OPERATOR, "CF-LEDGER-07", { seq, head_hash: hash })).ok).toBe(true);
			world.anchor(world.now - (world.now % HOUR_MS));
			await harness.sweep();
			world.now += 24 * HOUR_MS;
			await harness.sweep();
			expect((await harness.features.list("CF-LEDGER-07"))[0]?.state).toBe("anchored");
		});
	});
});

async function exported(world: World): Promise<Bundle> {
	world.receipt("c-1");
	world.add();
	world.receipt("c-2");
	world.anchor();
	const harness = world.start(["CF-LEDGER-08", "CF-LEDGER-13"]);
	const digest = await harness.query(OMP, "CF-LEDGER-13", "digest", { session_id: "s-1" });
	const bundleDigest = digest.ok ? (digest.result as { bundleDigest: string }).bundleDigest : "";
	await harness.create(OMP, "CF-LEDGER-13", { session_id: "s-1", bundle_digest: bundleDigest });
	const stored = await harness.features.get<Bundle>("CF-LEDGER-13", bundleDigest);
	expect(stored?.state).toBe("complete");
	if (stored === null) throw new Error("no bundle");
	return JSON.parse(JSON.stringify(stored.data)) as Bundle;
}

describe("CF-LEDGER-13", () => {
	test("Given a bundle and a public RPC, then verification needs no server access.", async () => {
		const world = new World();
		const bundle = await exported(world);
		const rpc = createRpc({ url: "https://api.devnet.solana.com", timeoutMs: 1000, attempts: 1, backoffMs: 0, fetchImpl: world.ports().fetch });
		expect(await verifyBundle(bundle, [PUBKEY], bundle.bundleDigest, rpc)).toEqual({ ok: true, problems: [], chain: "checked" });
		expect((await verifyBundle(bundle, ["11111111111111111111111111111111"], bundle.bundleDigest, rpc)).ok).toBe(false);
		world.chainDown = true;
		expect(await verifyBundle(bundle, [PUBKEY], bundle.bundleDigest, rpc)).toEqual({ ok: true, problems: [], chain: "recorded" });
	});

	test("Given one receipt removed from the bundle, then the chain check fails.", async () => {
		const bundle = await exported(new World());
		const first = bundle.receipts[0];
		const cut = { ...bundle, receipts: bundle.receipts.slice(1) };
		expect((await verifyBundle(cut, [PUBKEY], bundle.bundleDigest)).ok).toBe(false);
		const rewoven = { ...cut, chain: bundle.chain.filter((entry) => entry.id !== first?.eventId), events: bundle.events.slice(1) };
		expect((await verifyBundle(rewoven, [PUBKEY], bundle.bundleDigest)).ok).toBe(false);
	});

	test("a middle receipt cut out with the chain relinked and its commitments recomputed is rejected", async () => {
		const world = new World();
		world.receipt("c-a");
		world.receipt("c-b");
		const bundle = await exported(world);
		const [before, removed, after] = bundle.chain;
		if (before === undefined || removed === undefined || after === undefined) throw new Error("short chain");
		const chain = bundle.chain.filter((entry) => entry !== removed).map((entry) => (entry === after ? { ...entry, prev: before.hash } : entry));
		const forged = {
			...bundle,
			chain,
			count: chain.length,
			tip: chain.at(-1)?.hash ?? "",
			bundleDigest: bundleDigestOf(bundle.sessionId, chain),
			events: bundle.events.filter((event) => event.id !== removed.id),
			receipts: bundle.receipts.filter((receipt) => receipt.eventId !== removed.id),
		};
		expect((await verifyBundle(forged, [PUBKEY], bundle.bundleDigest)).problems).toEqual([
			"the bundle digest is not the expected one",
			`the chain does not link ${after.id} as its event does`,
		]);
	});

	test("a truncated chain or a receipt without a proof fails even with a recomputed digest", async () => {
		const bundle = await exported(new World());
		const chain = bundle.chain.slice(1);
		const receipts = bundle.receipts.slice(1);
		const truncated = { ...bundle, chain, receipts, events: bundle.events.slice(1), count: chain.length, bundleDigest: bundleDigestOf(bundle.sessionId, chain) };
		expect((await verifyBundle(truncated, [PUBKEY], truncated.bundleDigest)).problems).toContain("the chain does not start at the session's first event");
		expect((await verifyBundle({ ...bundle, proofs: bundle.proofs.slice(1) }, [PUBKEY], bundle.bundleDigest)).ok).toBe(false);
	});
});

describe("CF-LEDGER-14", () => {
	test("forgetting the memory entry erases the stored content", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-14"]);
		const written = world.add({ payload: { entry_id: "m1", payload_commitment: blindCommitment(sha256Hex("s"), "secret") } });
		await harness.observe(written);
		await harness.act(OMP, "CF-LEDGER-14", written.id, "store", { salt: sha256Hex("s"), content: "secret" });
		await harness.observe(world.add({ payload: { action: "memory.forget", entry_ids: ["m1"] } }));
		const record = await harness.features.get("CF-LEDGER-14", written.id);
		expect(record?.state).toBe("erased");
		expect(JSON.stringify(record)).not.toContain("secret");
	});

	const salt = sha256Hex("random salt");
	const content = "pin 4821";
	const sealed = async (world: World) => {
		const written = world.add({ payload: { payload_commitment: blindCommitment(salt, content) } });
		world.anchor();
		const harness = world.start(["CF-LEDGER-14"]);
		await harness.create(OMP, "CF-LEDGER-14", { event_id: written.id, session_id: "s-1" });
		await harness.act(OMP, "CF-LEDGER-14", written.id, "store", { salt, content });
		await harness.act(OPERATOR, "CF-LEDGER-14", written.id, "erase");
		return { written, harness };
	};

	test("Given an erased payload, then the session chain and anchored root still verify.", async () => {
		const world = new World();
		const { written } = await sealed(world);
		const [stored] = world.events;
		expect(stored).toEqual(written);
		if (stored === undefined) return;
		const { hash, ...body } = stored;
		expect(eventHash(body)).toBe(hash);
		expect(merkleRootHex((world.hours.get(HOUR0) ?? []).map((leaf) => leaf.hash))).toBe(world.anchors.get(HOUR0)?.root ?? "");
	});

	test("Given the erased content is guessed, then it cannot be confirmed from the ledger.", async () => {
		const world = new World();
		const { written, harness } = await sealed(world);
		const stored = await harness.features.get("CF-LEDGER-14", written.id);
		expect(stored?.state).toBe("erased");
		const everything = JSON.stringify([world.events, stored, harness.emitted]);
		expect(everything).not.toContain(salt);
		expect(everything).not.toContain(content);
		expect(written.payload["payload_commitment"]).not.toBe(sha256Hex(content));
	});
});
