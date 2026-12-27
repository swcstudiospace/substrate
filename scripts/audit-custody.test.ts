import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sealRecord } from "../packages/audit/src/record.ts";
import { anchorChain, listSegments, prunableSegments, pruneSegments, readTip, verifyChain, type AnchorStore } from "./audit-custody.ts";

let root: string;
let auditPath: string;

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
	return {
		anchors,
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

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "audit-custody-"));
	auditPath = join(root, "mcp-audit.jsonl");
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
		segment(1, 10);
		segment(11, 20);
		const store = fakeStore();
		const written = await anchorChain(auditPath, store, () => {});
		expect(written).toBe(3);
		expect(store.anchors.get(32)).toBe("hash-32");
		expect(store.anchors.get(10)).toBe("hash-10");
		expect(await anchorChain(auditPath, store, () => {})).toBe(0);
	});

	test("refuses a segment whose first record is not the first seq its name claims", async () => {
		let body = "";
		for (let seq = 2; seq <= 10; seq += 1) body += record(seq);
		writeFileSync(join(root, "mcp-audit.jsonl.1-10.jsonl"), body);
		await expect(anchorChain(auditPath, fakeStore(), () => {})).rejects.toThrow("first record seq 2 != name first seq 1");
	});
});

describe("pruneSegments", () => {
	test("keeps the newest N and prunes the rest behind their anchors", async () => {
		segment(1, 10);
		segment(11, 20);
		segment(21, 30);
		const store = fakeStore();
		const pruned = await pruneSegments(auditPath, store, 2, false, () => {});
		expect(pruned).toBe(1);
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(false);
		expect(store.anchors.get(10)).toBe("hash-10");
		expect(listSegments(auditPath).map((s) => s.firstSeq)).toEqual([11, 21]);
	});

	test("a dry run reports and deletes nothing", async () => {
		segment(1, 10);
		segment(11, 20);
		const store = fakeStore();
		const lines: string[] = [];
		await pruneSegments(auditPath, store, 1, true, (line) => lines.push(line));
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
		expect(lines.some((line) => line.includes("would be pruned"))).toBe(true);
	});

	test("refuses to prune a segment the next chain file does not link to", async () => {
		let body = "";
		for (let seq = 1; seq <= 9; seq += 1) body += record(seq);
		writeFileSync(join(root, "mcp-audit.jsonl.1-10.jsonl"), `${body}${JSON.stringify({ seq: 10, hash: "altered", prev: "hash-9" })}\n`);
		segment(11, 20);
		const store = fakeStore();
		await expect(pruneSegments(auditPath, store, 1, false, () => {})).rejects.toThrow("does not open from this segment's tip");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
		expect(store.anchors.has(10)).toBe(false);
	});

	test("refuses to prune a segment whose tip differs from its existing anchor", async () => {
		segment(1, 10);
		segment(11, 20);
		const store = fakeStore();
		store.anchors.set(10, "anchored-earlier");
		await expect(pruneSegments(auditPath, store, 1, false, () => {})).rejects.toThrow("differs from its existing anchor");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
	});

	test("prunableSegments is empty at or under the bound", () => {
		segment(1, 10);
		expect(prunableSegments(listSegments(auditPath), 8)).toEqual([]);
	});
});

describe("verifyChain", () => {
	/** A real hashed chain 1..32: segments 1-10, 11-20, 21-30, the active file 31-32, checkpointed at 32. */
	function sealedChain(): void {
		const lines: string[] = [];
		let prev: string | null = null;
		for (let seq = 1; seq <= 32; seq += 1) {
			const sealed = sealRecord({
				seq, ts: "2026-12-27T00:00:00.000Z", surface: "omp", tool: "memory_write", transport: "mcp", decision: "allowed", mode: "fail-closed",
				reason: null, graph_id: null, node_id: null, session_id: null, actor: null, arg_keys: [], arg_digest: null, prev,
			});
			lines.push(`${JSON.stringify(sealed)}\n`);
			prev = sealed.hash;
		}
		for (const [first, last] of [[1, 10], [11, 20], [21, 30]] as const) writeFileSync(join(root, `mcp-audit.jsonl.${first}-${last}.jsonl`), lines.slice(first - 1, last).join(""));
		writeFileSync(auditPath, lines.slice(30).join(""));
		writeFileSync(`${auditPath}.checkpoint`, `${JSON.stringify({ seq: 32, hash: prev, ts: "2026-12-27T00:00:00.000Z" })}\n`);
	}

	test("a pruned chain verifies from the pruned tip's anchor", async () => {
		sealedChain();
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {});
		expect(await verifyChain(auditPath, store)).toEqual([]);
		expect(await pruneSegments(auditPath, store, 2, false, () => {})).toBe(1);
		expect(await verifyChain(auditPath, store)).toEqual([]);
	});

	test("a pruned chain whose opening link has no matching anchor fails", async () => {
		sealedChain();
		const store = fakeStore();
		await pruneSegments(auditPath, store, 2, false, () => {});
		await anchorChain(auditPath, store, () => {});
		store.anchors.set(10, "not-the-tip");
		expect(await verifyChain(auditPath, store)).toEqual(["chain opens at seq 11 with a prev that differs from the pruned tip's anchor"]);
		store.anchors.delete(10);
		expect(await verifyChain(auditPath, store)).toEqual(["chain opens at seq 11 but the pruned tip at seq 10 has no anchor"]);
	});
});
