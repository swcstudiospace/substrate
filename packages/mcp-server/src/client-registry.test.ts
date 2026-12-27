import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readClientSurfaces } from "./client-registry.ts";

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
