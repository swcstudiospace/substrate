import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArtefactStore } from "../../../artefact-store.ts";
import type { ArtefactRow } from "./common.ts";
import { omp, operator, stateOf, world } from "./testkit.ts";

const H = "CF-GOVERNANCE-14";
const dirs: string[] = [];
afterEach(async () => {
	for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const bytes = (size: number, fill = 7) => ({ name: "a.bin", media_type: "application/octet-stream", bytes: new Uint8Array(size).fill(fill) });

async function fixture() {
	const dir = await mkdtemp(join(tmpdir(), "gov-artefact-"));
	dirs.push(dir);
	const settings = { enabled: true, dir, maxBytes: 4096, quotaBytes: 1000, totalBytes: 10_000 };
	const store = new ArtefactStore(dir, settings);
	/** Every manifest put, as the uncapped walk returns them. */
	const all: (ArtefactRow & { scope: string })[] = [];
	const artefactManifests = async (scope: string) => all.filter((row) => row.scope === scope);
	// A search as any one surface shows none of another's private entries.
	const searchMemoryPage = async () => ({ entries: [], next: null });
	const w = world({ config: { artefacts: settings }, substrate: { searchMemoryPage }, ports: { artefactManifests, artefactReferences: async () => [], artefactReclaim: (scope, digest) => store.reclaim(scope, digest) } });
	const put = async (scope: string, size = 100, fill = 7) => {
		const outcome = await store.put(scope, "omp", bytes(size, fill), w.now());
		if (!outcome.ok) throw new Error(outcome.problem);
		if (!outcome.deduped) all.push(outcome.manifest);
		return outcome.manifest;
	};
	/** Takes the artefact of `agent:omp` to the point where an operator may approve it. */
	const expire = async (digest: string, createdAt: string) => {
		w.advance(91 * 86_400);
		await w.harness.create(omp, H, { scope: "agent:omp", digest, createdAt });
		await w.harness.sweep();
		w.advance(8 * 86_400);
		return `agent:omp|${digest}|${createdAt}`;
	};
	return { w, store, put, expire };
}

test("Given an expired unreferenced artefact, when approved, then its bytes return to the quota and a get answers not-found.", async () => {
	const { w, store, put, expire } = await fixture();
	const manifest = await put("agent:omp", 900);
	const key = await expire(manifest.digest, manifest.created_at);
	await w.harness.act(operator, H, key, "approve", {});
	expect(await stateOf(w, H, key)).toBe("reclaimed");
	expect(await store.get("agent:omp", manifest.digest)).toBeNull();
	expect((await store.put("agent:omp", "omp", bytes(900, 9), w.now())).ok).toBe(true);
});

test("an artefact older than the newest 200 of its scope still gets a hold record", async () => {
	const { w, put } = await fixture();
	const oldest = await put("agent:omp", 1, 0);
	for (let fill = 1; fill <= 200; fill += 1) {
		w.advance(1);
		await put("agent:omp", 1, fill);
	}
	const made = await w.harness.create(omp, H, { scope: "agent:omp", digest: oldest.digest, createdAt: oldest.created_at });
	expect(made.ok).toBe(true);
});

test("a memory entry only its writer may read still keeps the bytes it names", async () => {
	const { w, store, put, expire } = await fixture();
	const manifest = await put("agent:omp");
	w.write({ scope: "agent:codex", writer: "codex", text: `the report is ${manifest.digest}` });
	const key = await expire(manifest.digest, manifest.created_at);
	await w.harness.act(operator, H, key, "approve", {});
	expect(await stateOf(w, H, key)).toBe("retained");
	expect(await store.get("agent:omp", manifest.digest)).not.toBeNull();
});

test("Given the same bytes are held by two scopes, when one reclaims, then the other still reads them.", async () => {
	const { w, store, put, expire } = await fixture();
	const manifest = await put("agent:omp");
	await put("agent:codex");
	const key = await expire(manifest.digest, manifest.created_at);
	await w.harness.act(operator, H, key, "approve", {});
	expect(await stateOf(w, H, key)).toBe("reclaimed");
	expect((await store.get("agent:codex", manifest.digest))?.bytes).toHaveLength(100);
});

test("Given a put of the same digest races the reclaim, then the artefact is either retained or stored anew, never a manifest without a blob.", async () => {
	const { w, store, put, expire } = await fixture();
	const manifest = await put("agent:omp");
	const key = await expire(manifest.digest, manifest.created_at);
	await Promise.all([w.harness.act(operator, H, key, "approve", {}), put("agent:codex"), put("agent:omp")]);
	for (const scope of ["agent:omp", "agent:codex"]) {
		for (const listed of await store.list(scope)) expect((await store.get(scope, listed.digest))?.bytes).toHaveLength(100);
	}
});
