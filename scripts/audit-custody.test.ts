import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AuditRecord, sealRecord } from "../packages/audit/src/record.ts";
import { anchorChain, candidateBreaks, listSegments, prunableSegments, pruneSegments, readTip, verifyChain, type AnchorStore } from "./audit-custody.ts";

let root: string;
let auditPath: string;
let breaksPath: string;

function record(seq: number): string {
	return `${JSON.stringify({ seq, hash: `hash-${seq}`, prev: seq === 1 ? "genesis" : `hash-${seq - 1}` })}\n`;
}

function segment(first: number, last: number): void {
	let body = "";
	for (let seq = first; seq <= last; seq += 1) body += record(seq);
	writeFileSync(join(root, `mcp-audit.jsonl.${first}-${last}.jsonl`), body);
}

function fakeStore(): AnchorStore & { anchors: Map<number, string> } {
	const anchors = new Map<number, string>();
	const breaks = new Set<string>();
	return {
		anchors,
		async anchoredBreaks() {
			return [...breaks];
		},
		async putBreak(key) {
			breaks.add(key);
		},
		async ensureSchema() {},
		async anchorFor(seq: number) {
			return anchors.get(seq) ?? null;
		},
		async latestAnchorAtOrBefore(seq: number) {
			let best: number | null = null;
			for (const key of anchors.keys()) if (key <= seq && (best === null || key > best)) best = key;
			if (best === null) return null;
			const hash = anchors.get(best);
			return hash === undefined ? null : { seq: best, hash };
		},
		async putAnchor(tip, _segment) {
			anchors.set(tip.seq, tip.hash);
		},
	};
}

/** A real hashed chain 1..32: segments 1-10, 11-20, 21-30, the active file 31-32, checkpointed at 32. Returns hash by seq. */
function sealedChain(): string[] {
	const lines: string[] = [];
	const hashes: string[] = [];
	let prev: string | null = null;
	for (let seq = 1; seq <= 32; seq += 1) {
		const sealed = sealRecord({
			seq, ts: "2026-12-27T00:00:00.000Z", surface: "omp", tool: "memory_write", transport: "mcp", decision: "allowed", mode: "fail-closed",
			reason: null, graph_id: null, node_id: null, session_id: null, actor: null, arg_keys: [], arg_digest: null, prev,
		});
		lines.push(`${JSON.stringify(sealed)}\n`);
		hashes[seq] = sealed.hash;
		prev = sealed.hash;
	}
	for (const [first, last] of [[1, 10], [11, 20], [21, 30]] as const) writeFileSync(join(root, `mcp-audit.jsonl.${first}-${last}.jsonl`), lines.slice(first - 1, last).join(""));
	writeFileSync(auditPath, lines.slice(30).join(""));
	writeFileSync(`${auditPath}.checkpoint`, `${JSON.stringify({ seq: 32, hash: prev, ts: "2026-12-27T00:00:00.000Z" })}\n`);
	return hashes;
}

/** Replace segment 1-10's tip with a record whose hash was never sealed. */
function alterFirstTip(): void {
	const path = join(root, "mcp-audit.jsonl.1-10.jsonl");
	const lines = readFileSync(path, "utf8").trimEnd().split("\n");
	const tip = JSON.parse(lines[lines.length - 1] ?? "{}") as Record<string, unknown>;
	lines[lines.length - 1] = JSON.stringify({ ...tip, hash: "altered" });
	writeFileSync(path, `${lines.join("\n")}\n`);
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "audit-custody-"));
	auditPath = join(root, "mcp-audit.jsonl");
	breaksPath = join(root, "audit-known-breaks.json");
	writeFileSync(auditPath, record(31) + record(32));
	writeFileSync(`${auditPath}.checkpoint`, `${JSON.stringify({ seq: 32, hash: "hash-32", ts: "2026-12-27T00:00:00.000Z" })}\n`);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("listSegments + readTip", () => {
	test("lists closed segments in sequence order and reads their tips", () => {
		segment(11, 20);
		segment(1, 10);
		segment(21, 30);
		const segments = listSegments(auditPath);
		expect(segments.map((s) => s.firstSeq)).toEqual([1, 11, 21]);
		const first = segments[0];
		if (first === undefined) throw new Error("expected a first segment");
		expect(readTip(first.path)).toEqual({ seq: 10, hash: "hash-10" });
		expect(readTip(auditPath)).toEqual({ seq: 32, hash: "hash-32" });
	});
});

describe("anchorChain", () => {
	test("anchors the head and every segment tip, once each", async () => {
		const hashes = sealedChain();
		const store = fakeStore();
		const written = await anchorChain(auditPath, store, () => {}, breaksPath);
		expect(written).toBe(4);
		expect(store.anchors.get(32)).toBe(hashes[32]);
		expect(store.anchors.get(10)).toBe(hashes[10]);
		expect(await anchorChain(auditPath, store, () => {}, breaksPath)).toBe(0);
	});

	test("refuses to anchor a chain that does not verify, and anchors nothing", async () => {
		sealedChain();
		alterFirstTip();
		const store = fakeStore();
		await expect(anchorChain(auditPath, store, () => {}, breaksPath)).rejects.toThrow("refusing to anchor an unverified chain");
		expect(store.anchors.size).toBe(0);
	});

	test("refuses a tip that differs from its existing anchor rather than overwriting it", async () => {
		sealedChain();
		const store = fakeStore();
		store.anchors.set(10, "anchored-earlier");
		await expect(anchorChain(auditPath, store, () => {}, breaksPath)).rejects.toThrow("tip differs from its existing anchor");
		expect(store.anchors.get(10)).toBe("anchored-earlier");
	});

	test("refuses a segment whose first record is not the first seq its name claims", async () => {
		const hashes = sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		// The chain verifies (it opens at seq 2 from an anchored seq 1), but the file named 1-10 holds 2..10.
		const path = join(root, "mcp-audit.jsonl.1-10.jsonl");
		writeFileSync(path, readFileSync(path, "utf8").split("\n").slice(1).join("\n"));
		store.anchors.set(1, hashes[1] ?? "");
		await expect(anchorChain(auditPath, store, () => {}, breaksPath)).rejects.toThrow("first record seq 2 != name first seq 1");
	});
});

describe("pruneSegments", () => {
	test("keeps the newest N and prunes the rest behind their anchors", async () => {
		sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		const pruned = await pruneSegments(auditPath, store, 2, false, () => {}, breaksPath);
		expect(pruned).toBe(1);
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(false);
		expect(listSegments(auditPath).map((s) => s.firstSeq)).toEqual([11, 21]);
	});

	test("a dry run reports and deletes nothing", async () => {
		sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		const lines: string[] = [];
		await pruneSegments(auditPath, store, 1, true, (line) => lines.push(line), breaksPath);
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
		expect(lines.some((line) => line.includes("would be pruned"))).toBe(true);
	});

	test("refuses to prune a tip with no anchor, and writes none itself", async () => {
		sealedChain();
		const store = fakeStore();
		await expect(pruneSegments(auditPath, store, 2, false, () => {}, breaksPath)).rejects.toThrow("has no anchor");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
		expect(store.anchors.size).toBe(0);
	});

	test("refuses to prune a chain that does not verify", async () => {
		sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		alterFirstTip();
		await expect(pruneSegments(auditPath, store, 2, false, () => {}, breaksPath)).rejects.toThrow("refusing to prune an unverified chain");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
	});

	test("refuses to prune a segment whose tip differs from its existing anchor", async () => {
		sealedChain();
		const store = fakeStore();
		store.anchors.set(10, "anchored-earlier");
		await expect(pruneSegments(auditPath, store, 2, false, () => {}, breaksPath)).rejects.toThrow("differs from its existing anchor");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
	});

	test("refuses to prune when the next file opens with a torn line, even a listed one", async () => {
		sealedChain();
		const next = join(root, "mcp-audit.jsonl.11-20.jsonl");
		writeFileSync(next, `{"seq":11,"ts\n${readFileSync(next, "utf8")}`);
		await listCandidates();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		await expect(pruneSegments(auditPath, store, 2, false, () => {}, breaksPath)).rejects.toThrow("does not open from this segment's tip");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
	});

	test("prunableSegments is empty at or under the bound", () => {
		segment(1, 10);
		expect(prunableSegments(listSegments(auditPath), 8)).toEqual([]);
	});
});

describe("verifyChain", () => {
	test("a pruned chain verifies from the pruned tip's anchor", async () => {
		sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		expect(await verifyChain(auditPath, store, breaksPath)).toEqual([]);
		expect(await pruneSegments(auditPath, store, 2, false, () => {}, breaksPath)).toBe(1);
		expect(await verifyChain(auditPath, store, breaksPath)).toEqual([]);
	});

	test("a pruned chain whose opening link has no matching anchor fails", async () => {
		sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		await pruneSegments(auditPath, store, 2, false, () => {}, breaksPath);
		store.anchors.set(10, "not-the-tip");
		expect(await verifyChain(auditPath, store, breaksPath)).toEqual(["chain opens at seq 11 with a prev that differs from the pruned tip's anchor"]);
		store.anchors.delete(10);
		expect(await verifyChain(auditPath, store, breaksPath)).toEqual(["chain opens at seq 11 but the pruned tip at seq 10 has no anchor"]);
	});
});

/**
 * A sealed chain damaged the way a crash and a second writer damage one, all in the active file:
 * a torn line after seq 31, then a second writer's seq 32 forked from 31 after the first one's.
 */
function damagedChain(): void {
	sealedChain();
	const [first, last] = readFileSync(auditPath, "utf8").trimEnd().split("\n") as [string, string];
	const { hash: _hash, ...unsealed } = JSON.parse(last) as AuditRecord;
	const fork = sealRecord({ ...unsealed, ts: "2026-12-28T00:00:00.000Z", prev: (JSON.parse(first) as AuditRecord).hash });
	writeFileSync(auditPath, `${first}\n{"seq":32,"ts\0\0\n${last}\n${JSON.stringify(fork)}\n`);
	writeFileSync(`${auditPath}.checkpoint`, `${JSON.stringify({ seq: 32, hash: fork.hash, ts: fork.ts })}\n`);
}

async function listCandidates(): Promise<void> {
	writeFileSync(breaksPath, JSON.stringify(await candidateBreaks(auditPath)));
}

describe("known breaks", () => {
	test("a torn line and a fork anchor once listed, and the file is left as it was", async () => {
		damagedChain();
		const before = readFileSync(auditPath, "utf8");
		await listCandidates();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		expect((await store.anchoredBreaks()).map((key) => key.split(":")[0]).sort()).toEqual(["link", "torn"]);
		expect(await verifyChain(auditPath, store, breaksPath)).toEqual([]);
		expect(readFileSync(auditPath, "utf8")).toBe(before);
	});

	test("an unlisted break refuses", async () => {
		damagedChain();
		await expect(anchorChain(auditPath, fakeStore(), () => {}, breaksPath)).rejects.toThrow("refusing to anchor an unverified chain");
	});

	test("a tampered record at a listed break refuses", async () => {
		damagedChain();
		await listCandidates();
		writeFileSync(auditPath, readFileSync(auditPath, "utf8").replace('"2026-12-28T00:00:00.000Z"', '"2026-12-28T00:00:00.001Z"'));
		await expect(anchorChain(auditPath, fakeStore(), () => {}, breaksPath)).rejects.toThrow("hash does not match contents");
	});

	test("a deleted torn line refuses", async () => {
		damagedChain();
		await listCandidates();
		writeFileSync(auditPath, readFileSync(auditPath, "utf8").split("\n").filter((line) => !line.includes("\0")).join("\n"));
		await expect(anchorChain(auditPath, fakeStore(), () => {}, breaksPath)).rejects.toThrow("listed break not found: torn at seq 31");
	});

	test("lowering an anchored entry's seq does not hide its removed line", async () => {
		damagedChain();
		await listCandidates();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		const entries = JSON.parse(readFileSync(breaksPath, "utf8")) as { kind: string; seq: number }[];
		writeFileSync(breaksPath, JSON.stringify(entries.map((entry) => (entry.kind === "torn" ? { ...entry, seq: 0 } : entry))));
		writeFileSync(auditPath, readFileSync(auditPath, "utf8").split("\n").filter((line) => !line.includes("\0")).join("\n"));
		expect((await verifyChain(auditPath, store, breaksPath)).join()).toContain("no longer listed");
	});

	test("an entry removed after anchoring refuses", async () => {
		damagedChain();
		await listCandidates();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {}, breaksPath);
		writeFileSync(breaksPath, "[]");
		await expect(anchorChain(auditPath, store, () => {}, breaksPath)).rejects.toThrow("no longer listed");
		expect((await verifyChain(auditPath, store, breaksPath)).join()).toContain("no longer listed");
	});
});
