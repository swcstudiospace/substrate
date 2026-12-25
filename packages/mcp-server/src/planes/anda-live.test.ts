/**
 * The Anda plane against the pinned Nexus server binary itself — no fake (SPE-45774, KIP envelope
 * repair). Wave A/B's tests passed against a fake that spoke substrate's assumed dialect while the real
 * server rejected every call; this suite exists so that class of drift fails here instead: it provisions
 * a scratch database with tools/anda-provision, spawns the deployed binary
 * (`/opt/anda-sidecar/bin/anda-cognitive-nexus-server`) on an ephemeral port with an API key, and drives
 * the real plane end to end — health, observe + idempotent replay, recall, probe, revise, forget (dry
 * and real), attention, and the two honest refusals (maintain, exportDigest).
 *
 * Where the binary or the pinned anda-db checkout is unavailable (CI, a dev laptop), the suite is an
 * explicit skip — `describe.skip`, visible as skipped in the run — never a silent pass.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createAndaClient } from "./anda.ts";

const SPACE = "sub-livetest";
const API_KEY = "anda-live-test-key";

const serverBin = process.env.ANDA_NEXUS_BIN ?? "/opt/anda-sidecar/bin/anda-cognitive-nexus-server";

function pinnedCheckout(): string | null {
	if (process.env.ANDA_DB_CHECKOUT !== undefined && process.env.ANDA_DB_CHECKOUT !== "") {
		return process.env.ANDA_DB_CHECKOUT;
	}
	const cache = join(homedir(), ".cache", "substrate-anda");
	if (!existsSync(cache)) return null;
	for (const entry of readdirSync(cache)) {
		const candidate = join(cache, entry);
		if (entry.startsWith("anda-db-") && existsSync(join(candidate, "rs", "anda_cognitive_nexus_server"))) {
			return candidate;
		}
	}
	return null;
}

const checkout = pinnedCheckout();
const cargoBin = [join(homedir(), ".cargo", "bin", "cargo"), "cargo"].find((candidate) => {
	try {
		return candidate === "cargo" ? Bun.which("cargo") !== null : existsSync(candidate);
	} catch {
		return false;
	}
});
const available = existsSync(serverBin) && checkout !== null && cargoBin !== undefined;
const describeLive = available ? describe : describe.skip;

const repoRoot = join(import.meta.dir, "..", "..", "..", "..");

describeLive("anda plane against the pinned Nexus binary (live)", () => {
	let scratch = "";
	let server: ReturnType<typeof Bun.spawn> | null = null;
	let client: ReturnType<typeof createAndaClient> | null = null;

	beforeAll(async () => {
		scratch = mkdtempSync(join(tmpdir(), "anda-live-"));
		const db = join(scratch, "nexus-db");
		// Provision the test space host-side, exactly as the enable does for the production spaces.
		const provision = Bun.spawnSync(
			["bash", join(repoRoot, "tools", "anda-provision", "provision-spaces.sh"), db, SPACE],
			{
				env: { ...process.env, ANDA_DB_CHECKOUT: checkout ?? "", PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH ?? ""}` },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		if (provision.exitCode !== 0) {
			throw new Error(`provisioning failed: ${provision.stderr.toString()}`);
		}
		const port = 18_200 + Math.floor(Math.random() * 1_500);
		server = Bun.spawn([serverBin, "--addr", `127.0.0.1:${port}`, "local", "--db", db], {
			env: { ...process.env, API_KEY },
			stdout: "ignore",
			stderr: "ignore",
		});
		const url = `http://127.0.0.1:${port}`;
		const deadline = Date.now() + 30_000;
		for (;;) {
			try {
				const response = await fetch(url);
				if (response.ok) break;
			} catch {
				// not up yet
			}
			if (Date.now() > deadline) throw new Error("the pinned Nexus server did not come up in 30 s");
			await Bun.sleep(200);
		}
		client = createAndaClient({ url, apiKey: API_KEY, timeoutMs: 15_000, exactRead: true }, { fetch: (input, init) => fetch(input, init) });
	}, 300_000);

	afterAll(() => {
		server?.kill();
		if (scratch !== "") rmSync(scratch, { recursive: true, force: true });
	});

	test("health names the pinned version and counts the provisioned spaces", async () => {
		const health = await client?.health();
		expect(health?.ok).toBe(true);
		if (health === undefined || !health.ok) return;
		expect(health.value.version).toBe("0.14.2");
		expect(health.value.spaces).toBe(2);
	});

	test("observe settles with an engine receipt, and a replay returns the original", async () => {
		const first = await client?.observe({
			space: SPACE,
			text: "the live nexus remembers the harbour",
			actor: "live-test",
			idempotencyKey: "live-obs-1",
		});
		expect(first?.ok).toBe(true);
		if (first === undefined || !first.ok) return;
		expect(first.value.receiptId).toMatch(/^sub-livetest#\d+$/);
		expect(first.value.formed).toBe(1);

		const replay = await client?.observe({
			space: SPACE,
			text: "the live nexus remembers the harbour",
			actor: "live-test",
			idempotencyKey: "live-obs-1",
		});
		expect(replay).toEqual(first);
	});

	test("recall finds the observation with its forming transaction as provenance", async () => {
		const recall = await client?.recall({ space: SPACE, query: "harbour" });
		expect(recall?.ok).toBe(true);
		if (recall === undefined || !recall.ok) return;
		expect(recall.value.hits).toHaveLength(1);
		expect(recall.value.hits[0]?.text).toBe("the live nexus remembers the harbour");
		expect(recall.value.hits[0]?.provenance).toMatch(/^sub-livetest#\d+$/);
		expect(await client?.probe(SPACE, "harbour")).toEqual({ ok: true, value: { known: true } });
		expect(await client?.probe(SPACE, "uninhabited")).toEqual({ ok: true, value: { known: false } });
	});

	test("a space the nexus does not hold is space-refused", async () => {
		expect(await client?.recall({ space: "sub-ghost", query: "harbour" })).toEqual({
			ok: false,
			reason: "space-refused",
		});
	});

	test("revise corrects a concept and is refused against evidence", async () => {
		const created = await client?.executeKip(
			SPACE,
			'CREATE CONCEPT ?c { TYPE "Commitment" NAME "live commitment" SET ATTRIBUTES { summary: "ship the live proof", status: "pending", due_at: "2027-02-01T00:00:00.000Z" } }',
		);
		expect(created?.ok).toBe(true);
		if (created === undefined || !created.ok) return;
		const conceptId = (JSON.parse(created.value) as { changes: { id: string }[] }).changes[0]?.id;
		expect(conceptId).toMatch(/^C-\d+$/);
		if (conceptId === undefined) return;

		const attention = await client?.attention(SPACE);
		expect(attention?.ok).toBe(true);
		if (attention?.ok) {
			expect(attention.value).toHaveLength(1);
			expect(attention.value[0]).toEqual({
				kind: "commitment",
				id: conceptId,
				text: "ship the live proof",
				dueAt: "2027-02-01T00:00:00.000Z",
			});
		}

		expect(
			await client?.revise({ space: SPACE, assertionId: conceptId ?? "", text: "ship the live proof, revised", idempotencyKey: "live-rev-1" }),
		).toEqual({ ok: true, value: { revised: true } });

		// The observation from the earlier test is Evidence: revising it is the doctrine refusal.
		const recall = await client?.recall({ space: SPACE, query: "harbour" });
		const evidenceId = recall?.ok ? recall.value.hits[0]?.concept : undefined;
		expect(evidenceId).toMatch(/^E-\d+$/);
		expect(
			await client?.revise({ space: SPACE, assertionId: evidenceId ?? "", text: "rewritten", idempotencyKey: "live-rev-2" }),
		).toEqual({ ok: false, reason: "bad-response" });
	});

	test("forget rehearses, then removes, and a missing element is a settled false", async () => {
		const observed = await client?.observe({
			space: SPACE,
			text: "a temporary wombat memorandum",
			actor: "live-test",
			idempotencyKey: "live-obs-2",
		});
		expect(observed?.ok).toBe(true);
		const recall = await client?.recall({ space: SPACE, query: "wombat" });
		const evidenceId = recall?.ok ? recall.value.hits[0]?.concept : undefined;
		expect(evidenceId).toMatch(/^E-\d+$/);
		const id = evidenceId ?? "";

		expect(await client?.forget({ space: SPACE, assertionId: id, dryRun: true })).toEqual({
			ok: true,
			value: { forgotten: true, dryRun: true },
		});
		expect(await client?.probe(SPACE, "wombat")).toEqual({ ok: true, value: { known: true } });
		expect(await client?.forget({ space: SPACE, assertionId: id, dryRun: false })).toEqual({
			ok: true,
			value: { forgotten: true, dryRun: false },
		});
		expect(await client?.probe(SPACE, "wombat")).toEqual({ ok: true, value: { known: false } });
		expect(await client?.forget({ space: SPACE, assertionId: "E-9999", dryRun: false })).toEqual({
			ok: true,
			value: { forgotten: false, dryRun: false },
		});
	});

	test("exactRead answers an element verbatim by id, and a missing one is unavailable", async () => {
		const text = 'exact "harbour"\\ledger\nsecond line';
		await client?.observe({ space: SPACE, text, actor: "live-test", idempotencyKey: "live-obs-3" });
		const recall = await client?.recall({ space: SPACE, query: "ledger" });
		const id = recall?.ok ? (recall.value.hits[0]?.concept ?? "") : "";
		expect(await client?.exactRead(SPACE, id)).toEqual({ ok: true, value: { assertionId: id, text, concept: id } });
		expect(await client?.exactRead(SPACE, "E-9999")).toEqual({ ok: false, reason: "unavailable" });
		expect(await client?.exactRead(SPACE, "C-9999")).toEqual({ ok: false, reason: "unavailable" });
		expect(await client?.exactRead("sub-ghost", id)).toEqual({ ok: false, reason: "input-refused" });
	});

	test("maintain and exportDigest answer their honest refusals against the pinned server", async () => {
		expect(await client?.maintain(SPACE, "quick")).toEqual({ ok: false, reason: "bad-response" });
		expect(await client?.exportDigest(SPACE)).toEqual({ ok: false, reason: "bad-response" });
		const primer = await client?.executeKip(SPACE, "DESCRIBE PRIMER");
		expect(primer?.ok).toBe(true);
		if (primer?.ok) expect(primer.value).toContain('"contents"');
	});
});
