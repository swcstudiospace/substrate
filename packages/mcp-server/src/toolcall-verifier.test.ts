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
		expect(await recordCallReceipt({ enabled: true, store: broken }, input())).toEqual({ outcome: "failed", receipt: null });
	});
	test("on records and returns the receipt", async () => {
		const store = new InMemoryVerifierChainStore();
		const { outcome, receipt } = await recordCallReceipt({ enabled: true, store }, input());
		expect(outcome).toBe("recorded");
		expect(receipt?.entry_hash).toHaveLength(64);
		expect(receipt?.call_hash).toBe(hashOfValue(input().call));
	});
});
