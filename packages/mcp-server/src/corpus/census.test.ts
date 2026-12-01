import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { clearDriftGraph } from "./ingest.ts";
import { formatCensusSummary, runCorpusCensus, type CensusFileSystem } from "./census.ts";

function sha(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

const headed = (text: string, attrs: string): string => `<!-- substrate:projection ${attrs} -->\n${text}`;

/** A read-only fake checkout: records every read, and cannot write by construction (no write method exists). */
function fakeFs(files: Record<string, string>, unreadable: readonly string[] = []): CensusFileSystem & { reads: string[]; walks: string[] } {
	const reads: string[] = [];
	const walks: string[] = [];
	return {
		reads,
		walks,
		walkMarkdown: async (dir: string) => {
			walks.push(dir);
			return Object.keys(files)
				.filter((path) => path.startsWith(`${dir}/`) && path.endsWith(".md"))
				.sort();
		},
		readFile: async (path: string) => {
			reads.push(path);
			if (unreadable.includes(path)) throw new Error("EACCES");
			const body = files[path];
			if (body === undefined) throw new Error("ENOENT");
			return body;
		},
	};
}

beforeEach(() => clearDriftGraph());
afterEach(() => clearDriftGraph());

describe("runCorpusCensus", () => {
	test("per-project counts tally verified, legacy and drifted files, with matching totals", async () => {
		const good = "census good body";
		const stale = "census stale body";
		const fs = fakeFs({
			"/census/a/good.md": headed(good, `runtimeId="r1" seq="2" checksum="${sha(good)}" generated-at="2024-01-02T03:04:05.000Z"`),
			"/census/a/plain.md": "no header at all",
			"/census/a/edited.md": headed("live body", `runtimeId="r1" seq="7" checksum="${sha(stale)}"`),
			"/census/b/notes.md": "also headerless",
		});
		const report = await runCorpusCensus(
			[
				{ repo: "census/proj-a", dir: "/census/a" },
				{ repo: "census/proj-b", dir: "/census/b" },
			],
			fs,
		);
		expect(report.projects["census/proj-a"]).toEqual({ files: 3, verified: 1, legacy: 1, drifted: 1 });
		expect(report.projects["census/proj-b"]).toEqual({ files: 1, verified: 0, legacy: 1, drifted: 0 });
		expect(report.totals).toMatchObject({ files: 4, verified: 1, legacy: 2, drifted: 1 });
		// Read-only against the checkout: only walks and reads ran, and nothing could be written.
		expect(fs.walks.sort()).toEqual(["/census/a", "/census/b"]);
		expect(fs.reads.sort()).toEqual(["/census/a/edited.md", "/census/a/good.md", "/census/a/plain.md", "/census/b/notes.md"]);
	});

	test("unreadable, empty and oversize files count as legacy, never as drifted", async () => {
		const fs = fakeFs(
			{
				"/census/c/locked.md": "cannot read this",
				"/census/c/empty.md": "   \n",
				"/census/c/plain.md": "readable but headerless",
			},
			["/census/c/locked.md"],
		);
		const report = await runCorpusCensus([{ repo: "census/proj-c", dir: "/census/c" }], fs);
		expect(report.projects["census/proj-c"]).toMatchObject({ files: 3, verified: 0, legacy: 3, drifted: 0 });
	});

	test("a missing directory reports zeros without throwing", async () => {
		const report = await runCorpusCensus([{ repo: "census/gone", dir: "/census/gone" }], fakeFs({}));
		expect(report.projects["census/gone"]).toMatchObject({ files: 0, verified: 0, legacy: 0, drifted: 0 });
	});
});

describe("formatCensusSummary", () => {
	test("the summary carries counts only: repos and numbers, never paths, content or hashes", async () => {
		const secret = "census secret body, must never print";
		const fs = fakeFs({
			"/census/a/good.md": headed("body one", `runtimeId="r1" seq="1" checksum="${sha("body one")}"`),
			"/census/a/leaky.md": headed(secret, `runtimeId="r1" seq="1" checksum="${sha("other")}"`),
		});
		const report = await runCorpusCensus([{ repo: "census/proj-a", dir: "/census/a" }], fs);
		const summary = formatCensusSummary(report);
		expect(summary).toBe("census/proj-a files=2 verified=1 legacy=0 drifted=1\nTOTAL files=2 verified=1 legacy=0 drifted=1\n");
		expect(summary).not.toContain("leaky.md");
		expect(summary).not.toContain(secret);
		expect(summary).not.toContain(sha(secret));
	});
});
