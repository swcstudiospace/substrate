/**
 * SI Redeploy W6: the verifier core — canonicalisation, strict envelope
 * parsing, descriptor + skill checks (pinned to the Cosmo kernel modules'
 * rules), and the hash chain the verifier writes and reads.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	EnvelopeParseError,
	GENESIS_HASH,
	InMemoryVerifierChainStore,
	JsonlVerifierChainStore,
	canonicaliseJson,
	checkSkillArtefact,
	checkToolCall,
	hashOfValue,
	parseEnvelope,
	parseSkillEntry,
	parseToolDescriptor,
	recordCallReceipt,
	recordVerifiedCall,
	sha256Hex,
	verifyVerifierChain,
	type RecordCallInput,
	type VerifierChainStore,
} from "./toolcall-verifier.ts";

const NOW = "2026-12-29T00:00:00.000Z";

function input(overrides: Partial<RecordCallInput> = {}): RecordCallInput {
	return {
		principal: "muse",
		kind: "tool",
		name: "docs_search",
		decision: "allow",
		call: { tool: "docs_search", arguments: { query: "iceberg" } },
		response: { hits: 3 },
		recorded_at: NOW,
		...overrides,
	};
}

describe("canonicaliseJson", () => {
	test("object key order does not change the canonical form", () => {
		expect(canonicaliseJson({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
		expect(hashOfValue({ a: 1, b: 2 })).toBe(hashOfValue({ b: 2, a: 1 }));
	});
	test("arrays keep order; strings and numbers are plain", () => {
		expect(canonicaliseJson([1, "x", true, null])).toBe('[1,"x",true,null]');
		expect(canonicaliseJson(-0)).toBe("0");
		expect(canonicaliseJson(1.5)).toBe("1.5");
	});
	test("non-finite numbers and unsupported types are refused", () => {
		expect(() => canonicaliseJson(Number.POSITIVE_INFINITY)).toThrow();
		expect(() => canonicaliseJson(undefined)).toThrow();
	});
});

describe("parseEnvelope", () => {
	test("parses and canonicalises an envelope", () => {
		const value = parseEnvelope('{"b":[1,2],"a":"x"}');
		expect(canonicaliseJson(value)).toBe('{"a":"x","b":[1,2]}');
	});
	test("a repeated key is refused, as the kernel evidence module refuses it", () => {
		expect(() => parseEnvelope('{"a":1,"a":2}')).toThrow(EnvelopeParseError);
		expect(() => parseEnvelope('{"a":{"k":1,"k":2}}')).toThrow(EnvelopeParseError);
	});
	test("trailing data and bad escapes are refused", () => {
		expect(() => parseEnvelope('{"a":1} {"b":2}')).toThrow(EnvelopeParseError);
		expect(() => parseEnvelope('{"a":"\\q"}')).toThrow(EnvelopeParseError);
	});
	test("unicode escapes, including surrogate pairs, unescape", () => {
		expect(parseEnvelope('{"a":"\\u00e9\\ud83d\\ude00"}')).toEqual({ a: "é😀" });
	});
});

describe("tool descriptor + call check (kernel core/tool_call twin)", () => {
	const descriptor = parseToolDescriptor({
		name: "docs_search",
		class: "read",
		decision: "allow",
		required: ["query"],
		types: { query: "string", limit: "integer" },
	});
	if (descriptor === null) throw new Error("the well-formed descriptor must parse");
	test("a well-formed descriptor parses", () => {
		expect(descriptor).not.toBeNull();
	});
	test("invalid descriptors are refused: bad class, bad decision, oversized name", () => {
		expect(parseToolDescriptor({ name: "x", class: "root", decision: "allow" })).toBeNull();
		expect(parseToolDescriptor({ name: "x", class: "read", decision: "maybe" })).toBeNull();
		expect(parseToolDescriptor({ name: "n".repeat(129), class: "read", decision: "allow" })).toBeNull();
	});
	test("a successful call has its arguments checked and carries the decision", () => {
		expect(checkToolCall(descriptor, "docs_search", { query: "x", limit: 5 })).toEqual({
			verdict: "verified",
			decision: "allow",
		});
	});
	test("the gate fails with the first check: mismatch, then missing, then kind", () => {
		expect(checkToolCall(descriptor, "other_tool", { query: "x" })).toMatchObject({ verdict: "refused", reason: "tool-mismatch" });
		expect(checkToolCall(descriptor, "docs_search", {})).toMatchObject({ verdict: "refused", reason: "missing-argument", detail: "query" });
		expect(checkToolCall(descriptor, "docs_search", { query: "x", limit: 1.5 })).toMatchObject({
			verdict: "refused",
			reason: "argument-kind",
			detail: "limit",
		});
		expect(checkToolCall(descriptor, "docs_search", "not-an-object")).toMatchObject({ verdict: "refused", reason: "arguments-not-object" });
	});
});

describe("skill entry + artefact check (kernel core/skill_call twin)", () => {
	const file = new TextEncoder().encode('{"name":"demo"}');
	const entry = parseSkillEntry({ id: "demo", path: "demo/SKILL.json", bytes: file.length, sha256: sha256Hex(file) });
	if (entry === null) throw new Error("the well-formed entry must parse");
	test("a well-formed entry parses; the path must be <id>/SKILL.json", () => {
		expect(entry).not.toBeNull();
		expect(parseSkillEntry({ id: "demo", path: "elsewhere/SKILL.json", bytes: 1, sha256: "0".repeat(64) })).toBeNull();
		expect(parseSkillEntry({ id: "demo", path: "demo/SKILL.json", bytes: 1, sha256: "zz" })).toBeNull();
	});
	test("load checks the length and then the digest", () => {
		expect(checkSkillArtefact(entry, file)).toEqual({ verdict: "verified" });
		expect(checkSkillArtefact(entry, new Uint8Array([1, 2, 3]))).toEqual({ verdict: "refused", reason: "length" });
		const sameLength = new TextEncoder().encode('{"name":"evil"}');
		expect(sameLength.length).toBe(file.length);
		expect(checkSkillArtefact(entry, sameLength)).toEqual({ verdict: "refused", reason: "digest" });
	});
});

describe("the verifier chain (SUBSTRATE-404: writer/reader)", () => {
	test("entries link from genesis and verify whole", async () => {
		const store = new InMemoryVerifierChainStore();
		const first = await recordVerifiedCall(store, input());
		const second = await recordVerifiedCall(store, input({ name: "docs_get", call: { tool: "docs_get", arguments: { id: "a" } } }));
		expect(first.seq).toBe(0);
		expect(first.prev_hash).toBe(GENESIS_HASH);
		expect(second.prev_hash).toBe(first.entry_hash);
		expect(await verifyVerifierChain(store)).toEqual({ verdict: "verified", count: 2 });
	});
	test("an edited response hash breaks the chain at its seq", async () => {
		const store = new InMemoryVerifierChainStore();
		await recordVerifiedCall(store, input());
		const victim = (await recordVerifiedCall(store, input())).entry_hash;
		expect(victim).toHaveLength(64);
		const first = store.entries[0];
		if (first === undefined) throw new Error("the first entry must exist");
		store.entries[0] = { ...first, response_hash: "f".repeat(64) };
		expect(await verifyVerifierChain(store)).toEqual({ verdict: "broken", at_seq: 0, reason: "hash-mismatch" });
	});
	test("a removed entry breaks the chain as a sequence gap", async () => {
		const store = new InMemoryVerifierChainStore();
		await recordVerifiedCall(store, input());
		await recordVerifiedCall(store, input());
		await recordVerifiedCall(store, input());
		store.entries.splice(1, 1);
		const verdict = await verifyVerifierChain(store);
		expect(verdict.verdict).toBe("broken");
	});
	test("the JSONL store persists the chain across readers", async () => {
		const dir = mkdtempSync(join(tmpdir(), "w6-verifier-"));
		try {
			const path = join(dir, "chain.jsonl");
			const writer = new JsonlVerifierChainStore(path);
			await recordVerifiedCall(writer, input());
			await recordVerifiedCall(writer, input());
			const reader = new JsonlVerifierChainStore(path);
			expect(await verifyVerifierChain(reader)).toEqual({ verdict: "verified", count: 2 });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("wiring (memory-receipts pattern)", () => {
	test("off makes no store call", async () => {
		const store = new InMemoryVerifierChainStore();
		expect(await recordCallReceipt(undefined, input())).toEqual({ outcome: "off", receipt: null });
		expect(await recordCallReceipt({ enabled: false, store }, input())).toEqual({ outcome: "off", receipt: null });
		expect(store.entries).toHaveLength(0);
	});
	test("a failing store answers failed, never a silent record", async () => {
		const broken: VerifierChainStore = {
			async append() {
				throw new Error("store down");
			},
			async list() {
				return [];
			},
		};
		expect(await recordCallReceipt({ enabled: true, store: broken }, input())).toMatchObject({ outcome: "failed", receipt: null });
	});
	test("on records and returns the receipt", async () => {
		const store = new InMemoryVerifierChainStore();
		const { outcome, receipt } = await recordCallReceipt({ enabled: true, store }, input());
		expect(outcome).toBe("recorded");
		expect(receipt?.entry_hash).toHaveLength(64);
		expect(receipt?.call_hash).toBe(hashOfValue(input().call));
	});
});

describe("review-fix hardening", () => {
	test("a __proto__ key is an own property, never a prototype", () => {
		const value = parseEnvelope('{"__proto__":{"polluted":true},"a":1}') as Record<string, unknown>;
		expect(Object.hasOwn(value, "__proto__")).toBe(true);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		expect(canonicaliseJson(value)).toBe('{"__proto__":{"polluted":true},"a":1}');
		expect(() => parseEnvelope('{"__proto__":1,"__proto__":2}')).toThrow(EnvelopeParseError);
	});
	test("nesting and size are bounded", () => {
		const deep = "[".repeat(200) + "]".repeat(200);
		expect(() => parseEnvelope(deep)).toThrow(EnvelopeParseError);
		expect(() => parseEnvelope('{"a":"' + "x".repeat(1_100_000) + '"}')).toThrow(EnvelopeParseError);
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		expect(() => canonicaliseJson(cyclic)).toThrow();
	});
	test("unpaired surrogate escapes are refused; pairs unescape", () => {
		expect(() => parseEnvelope('{"a":"\\ud83d"}')).toThrow(EnvelopeParseError);
		expect(() => parseEnvelope('{"a":"\\ude00"}')).toThrow(EnvelopeParseError);
		expect(parseEnvelope('{"a":"\\ud83d\\ude00"}')).toEqual({ a: "😀" });
	});
	test("descriptor names are labels on both sides; required names never repeat", () => {
		expect(parseToolDescriptor({ name: "t", class: "read", decision: "allow", required: ["a", "a"] })).toBeNull();
		expect(parseToolDescriptor({ name: "t", class: "read", decision: "allow", types: { "": "string" } })).toBeNull();
		expect(parseToolDescriptor({ name: "t", class: "read", decision: "allow", types: { ok: "string" } })).not.toBeNull();
	});
	test("a malformed entry is a named break, not a throw", async () => {
		const store = new InMemoryVerifierChainStore();
		await recordVerifiedCall(store, input());
		store.entries.push({ seq: 1 } as never);
		expect(await verifyVerifierChain(store)).toEqual({ verdict: "broken", at_seq: 1, reason: "malformed" });
	});
	test("the writer refuses to extend a broken chain", async () => {
		const store = new InMemoryVerifierChainStore();
		const first = await recordVerifiedCall(store, input());
		store.entries[0] = { ...first, decision: "deny" };
		await expect(recordVerifiedCall(store, input())).rejects.toThrow();
	});
	test("a truncation shows against an expected head", async () => {
		const store = new InMemoryVerifierChainStore();
		await recordVerifiedCall(store, input());
		const head = await recordVerifiedCall(store, input());
		store.entries.pop();
		expect(await verifyVerifierChain(store, { count: 2, head_hash: head.entry_hash })).toEqual({
			verdict: "broken",
			at_seq: 1,
			reason: "head-mismatch",
		});
		expect(await verifyVerifierChain(store)).toEqual({ verdict: "verified", count: 1 });
	});
	test("a JSONL line with a repeated key fails the read closed", async () => {
		const dir = mkdtempSync(join(tmpdir(), "w6-verifier-"));
		try {
			const path = join(dir, "chain.jsonl");
			const store = new JsonlVerifierChainStore(path);
			const entry = await recordVerifiedCall(store, input());
			const { appendFileSync } = await import("node:fs");
			appendFileSync(path, `{"seq":1,"seq":2,"entry_hash":"${entry.entry_hash}"}\n`, "utf8");
			await expect(store.list()).rejects.toThrow();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	test("a failed record names the error kind, never content", async () => {
		const broken: VerifierChainStore = {
			async append() {
				throw new Error("store down");
			},
			async list() {
				return [];
			},
		};
		const result = await recordCallReceipt({ enabled: true, store: broken }, input());
		expect(result.outcome).toBe("failed");
		expect(result.error).toBe("Error");
	});
});

describe("review round 2 hardening", () => {
	test("concurrent records on one store do not fork the chain", async () => {
		const store = new InMemoryVerifierChainStore();
		const receipts = await Promise.all(Array.from({ length: 8 }, (_, i) => recordVerifiedCall(store, input({ name: `tool_${i}` }))));
		expect(receipts.map((r) => r.seq).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		expect(await verifyVerifierChain(store)).toEqual({ verdict: "verified", count: 8 });
	});
	test("a travelling skill id is refused", () => {
		const sha = "0".repeat(64);
		expect(parseSkillEntry({ id: "../evil", path: "../evil/SKILL.json", bytes: 1, sha256: sha })).toBeNull();
		expect(parseSkillEntry({ id: "a/b", path: "a/b/SKILL.json", bytes: 1, sha256: sha })).toBeNull();
	});
	test("a __proto__ typed member survives descriptor parsing", () => {
		const descriptor = parseToolDescriptor({ name: "t", class: "read", decision: "allow", types: { ["__proto__"]: "string" } });
		expect(descriptor).not.toBeNull();
		expect(Object.hasOwn(descriptor?.types as object, "__proto__")).toBe(true);
	});
	test("a damaged JSONL chain verifies as a named break, not a throw", async () => {
		const dir = mkdtempSync(join(tmpdir(), "w6-verifier-"));
		try {
			const path = join(dir, "chain.jsonl");
			const store = new JsonlVerifierChainStore(path);
			await recordVerifiedCall(store, input());
			const { appendFileSync } = await import("node:fs");
			appendFileSync(path, "not json at all\n", "utf8");
			expect(await verifyVerifierChain(store)).toEqual({ verdict: "broken", at_seq: 0, reason: "malformed" });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	test("canonicaliseJson refuses class instances and Maps, accepts parsed values", () => {
		expect(() => canonicaliseJson(new Date(0))).toThrow();
		expect(() => canonicaliseJson(new Map())).toThrow();
		expect(canonicaliseJson(parseEnvelope('{"a":[1,2]}'))).toBe('{"a":[1,2]}');
	});
	test("a non-zero number token that underflows to 0 is refused", () => {
		expect(() => parseEnvelope('{"a":1e-1000}')).toThrow(EnvelopeParseError);
		expect(parseEnvelope('{"a":0}')).toEqual({ a: 0 });
		expect(parseEnvelope('{"a":1e3}')).toEqual({ a: 1000 });
	});
});

describe("review round 3 hardening", () => {
	test("two JSONL store instances on one path are one chain", async () => {
		const dir = mkdtempSync(join(tmpdir(), "w6-verifier-"));
		try {
			const path = join(dir, "chain.jsonl");
			const a = new JsonlVerifierChainStore(path);
			const b = new JsonlVerifierChainStore(path);
			const receipts = await Promise.all([
				recordVerifiedCall(a, input({ name: "one" })),
				recordVerifiedCall(b, input({ name: "two" })),
				recordVerifiedCall(a, input({ name: "three" })),
			]);
			expect(receipts.map((r) => r.seq).sort((x, y) => x - y)).toEqual([0, 1, 2]);
			expect(await verifyVerifierChain(new JsonlVerifierChainStore(path))).toEqual({ verdict: "verified", count: 3 });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
