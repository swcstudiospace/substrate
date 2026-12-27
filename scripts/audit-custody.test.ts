import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

	test("prunableSegments is empty at or under the bound", () => {
		segment(1, 10);
		expect(prunableSegments(listSegments(auditPath), 8)).toEqual([]);
	});

	test("refuses to prune a segment its successor does not chain to", async () => {
		segment(1, 10);
		segment(11, 20);
		writeFileSync(join(root, "mcp-audit.jsonl.11-20.jsonl"), `${JSON.stringify({ seq: 11, hash: "hash-11", prev: "forked" })}\n`);
		await expect(pruneSegments(auditPath, fakeStore(), 1, false, () => {})).rejects.toThrow("does not chain");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
	});

	test("refuses to prune a segment whose tip does not match its name", async () => {
		segment(1, 9);
		renameSync(join(root, "mcp-audit.jsonl.1-9.jsonl"), join(root, "mcp-audit.jsonl.1-10.jsonl"));
		segment(11, 20);
		const store = fakeStore();
		await expect(pruneSegments(auditPath, store, 1, false, () => {})).rejects.toThrow("name last seq");
		expect(existsSync(join(root, "mcp-audit.jsonl.1-10.jsonl"))).toBe(true);
		expect(store.anchors.size).toBe(0);
	});
});

describe("verifyChain", () => {
	/** A real sealed chain of `count` records, split into segments of `per` with the rest active. */
	function sealedChain(count: number, per: number): void {
		let prev: string | null = null;
		let lines: string[] = [];
		let first = 1;
		for (let seq = 1; seq <= count; seq += 1) {
			const sealed = sealRecord({
				seq,
				ts: "2026-12-27T00:00:00.000Z",
				surface: "test",
				tool: "t",
				transport: "internal",
				decision: "allowed",
				mode: "fail-open",
				reason: null,
				graph_id: null,
				node_id: null,
				session_id: null,
				actor: null,
				arg_keys: [],
				arg_digest: null,
				prev,
			});
			prev = sealed.hash;
			lines.push(JSON.stringify(sealed));
			if (seq % per === 0) {
				writeFileSync(join(root, `mcp-audit.jsonl.${first}-${seq}.jsonl`), `${lines.join("\n")}\n`);
				lines = [];
				first = seq + 1;
			}
		}
		writeFileSync(auditPath, lines.length > 0 ? `${lines.join("\n")}\n` : "");
		writeFileSync(`${auditPath}.checkpoint`, `${JSON.stringify({ seq: count, hash: prev, ts: "2026-12-27T00:00:00.000Z" })}\n`);
	}

	test("a healthy chain still verifies after its oldest segments are pruned", async () => {
		sealedChain(32, 10);
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {});
		expect(await verifyChain(auditPath, store)).toEqual([]);
		expect(await pruneSegments(auditPath, store, 1, false, () => {})).toBe(2);
		expect(await verifyChain(auditPath, store)).toEqual([]);
	});

	test("a pruned chain whose boundary has no anchor fails", async () => {
		sealedChain(32, 10);
		const store = fakeStore();
		await anchorChain(auditPath, store, () => {});
		await pruneSegments(auditPath, store, 1, false, () => {});
		store.anchors.delete(20);
		const failures = await verifyChain(auditPath, store);
		expect(failures.some((failure) => failure.includes("pruned boundary: no anchor for seq 20"))).toBe(true);
	});
});
