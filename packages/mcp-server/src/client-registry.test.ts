import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ClientRegistryFile, describeClients, readClientRegistry, readClientSurfaces } from "./client-registry.ts";

const dir = mkdtempSync(join(tmpdir(), "client-registry-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function registry(name: string, content: string): string {
	const path = join(dir, name);
	writeFileSync(path, content);
	return path;
}

describe("readClientSurfaces", () => {
	test("lists each surface once, sorted, without not-installed or dormant entries", () => {
		const path = registry(
			"ok.json",
			JSON.stringify({
				clients: [
					{ surface: "omp", state: "live" },
					{ surface: "codex", state: "after-phase-19" },
					{ surface: "omp", state: "not-installed" },
					{ surface: "duet", state: "not-installed" },
					{ surface: "substrate", state: "dormant:24" },
				],
			}),
		);
		expect(readClientSurfaces(path)).toEqual(["codex", "omp"]);
	});

	test("is null, never empty, when the registry gives no answer", () => {
		expect(readClientSurfaces(join(dir, "absent.json"))).toBeNull();
		expect(readClientSurfaces(registry("syntax.json", "{"))).toBeNull();
		expect(readClientSurfaces(registry("shape.json", "{}"))).toBeNull();
		expect(readClientSurfaces(registry("entry.json", '{"clients":[{"surface":"omp"}]}'))).toBeNull();
		expect(readClientSurfaces(registry("none.json", '{"clients":[]}'))).toBeNull();
	});
});

describe("readClientRegistry / describeClients (GAP-T06)", () => {
	const FILE: ClientRegistryFile = {
		version: 3,
		clients: [
			{ id: "a", surface: "muse", state: "live", evidence: "served", delivery_kind: "loopback-http" },
			{ id: "b", surface: "omp", state: "live", evidence: null, delivery_kind: null },
			{ id: "c", surface: "delta", state: "dormant:172", evidence: "installed, serving gated off", delivery_kind: "external-credential" },
			{ id: "d", surface: "gone", state: "not-installed", evidence: null, delivery_kind: "none" },
		],
	};

	test("describeClients returns every row with counts by verbatim state", () => {
		const report = describeClients(FILE);
		expect(report.version).toBe(3);
		expect(report.total).toBe(4);
		expect(report.counts_by_state).toEqual({ live: 2, "dormant:172": 1, "not-installed": 1 });
		expect(report.clients.map((client) => client.id)).toEqual(["c", "d", "a", "b"]);
	});

	test("the state filter is verbatim and the totals still describe the whole file", () => {
		const live = describeClients(FILE, "live");
		expect(live.clients.map((client) => client.id)).toEqual(["a", "b"]);
		expect(live.total).toBe(4);
		expect(describeClients(FILE, "dormant").clients).toEqual([]);
		expect(describeClients(FILE, "dormant:172").clients.map((client) => client.id)).toEqual(["c"]);
	});

	test("readClientRegistry parses a file, and an unreadable or malformed one is null, never empty", async () => {
		const path = `/tmp/substrate-clients-${process.pid}.json`;
		await Bun.write(path, JSON.stringify({ version: 3, clients: [{ id: "x", surface: "muse", state: "live", evidence: "e", delivery: { kind: "loopback-http", note: "n" } }] }));
		expect(readClientRegistry(path)).toEqual({ version: 3, clients: [{ id: "x", surface: "muse", state: "live", evidence: "e", delivery_kind: "loopback-http" }] });
		expect(readClientRegistry("/nonexistent/clients.json")).toBeNull();
		await Bun.write(path, JSON.stringify({ clients: [{ surface: "muse" }] }));
		expect(readClientRegistry(path)).toBeNull();
		await Bun.write(path, "not json");
		expect(readClientRegistry(path)).toBeNull();
	});
});
