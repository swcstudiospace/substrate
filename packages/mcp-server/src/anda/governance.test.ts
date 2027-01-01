import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { merkleRootHex } from "@substrate/ledger";
import {
	applySupersessionPlan,
	capsuleAnchorRecord,
	capsuleHourRoot,
	capsuleLeaf,
	commitmentObserveInput,
	planSupersession,
	skillCandidates,
	teachableObserveInput,
	type SupersessionLocalAssertion,
	type SupersessionNexusAssertion,
} from "./governance.ts";
import type { ForgetInput, NexusPort, NexusResult, ReviseInput } from "./port.ts";

const DIGEST = "a".repeat(64);
const DIGEST2 = "0123456789abcdef".repeat(4);

function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

// ---------------------------------------------------------------------------
// F9: planSupersession
// ---------------------------------------------------------------------------

const LOCAL: SupersessionLocalAssertion[] = [
	{ assertionId: "gone", text: "old truth", superseded: true },
	{ assertionId: "drifted", text: "new wording", superseded: false },
	{ assertionId: "same", text: "unchanged", superseded: false },
	{ assertionId: "unheld", text: "local only", superseded: false },
	{ assertionId: "already-gone", text: "superseded and absent", superseded: true },
];
const NEXUS: SupersessionNexusAssertion[] = [
	{ assertionId: "gone", text: "old truth" },
	{ assertionId: "drifted", text: "old wording" },
	{ assertionId: "same", text: "unchanged" },
	{ assertionId: "stray", text: "nexus only" },
];

describe("planSupersession", () => {
	test("partitions every id exactly: revise, dry-run forget, in-sync, missing, orphans", () => {
		const plan = planSupersession(LOCAL, NEXUS);
		expect(plan.revise).toEqual([
			{
				assertionId: "drifted",
				text: "new wording",
				idempotencyKey: `supersede:drifted:${sha256Hex("new wording").slice(0, 16)}`,
			},
		]);
		expect(plan.forgetDryRun).toEqual([{ assertionId: "gone", dryRun: true }]);
		// "already-gone" is superseded and absent from the nexus: desired state already holds.
		expect(plan.inSync).toEqual(["already-gone", "same"]);
		expect(plan.missing).toEqual(["unheld"]);
		expect(plan.orphans).toEqual(["stray"]);
	});

	test("a plan never arms a real forget, and orphans are never planned for forgetting", () => {
		const plan = planSupersession(LOCAL, NEXUS);
		expect(plan.forgetDryRun.every((item) => item.dryRun === true)).toBe(true);
		expect(plan.forgetDryRun.map((item) => item.assertionId)).not.toContain("stray");
	});

	test("order is deterministic by assertionId regardless of input order", () => {
		const local: SupersessionLocalAssertion[] = [
			{ assertionId: "zeta", text: "z2", superseded: false },
			{ assertionId: "alpha", text: "a2", superseded: false },
			{ assertionId: "mid", text: "m", superseded: true },
		];
		const nexus: SupersessionNexusAssertion[] = [
			{ assertionId: "alpha", text: "a1" },
			{ assertionId: "zeta", text: "z1" },
			{ assertionId: "mid", text: "m" },
			{ assertionId: "y-orphan", text: "y" },
			{ assertionId: "b-orphan", text: "b" },
		];
		const plan = planSupersession(local, nexus);
		expect(plan.revise.map((item) => item.assertionId)).toEqual(["alpha", "zeta"]);
		expect(plan.orphans).toEqual(["b-orphan", "y-orphan"]);
		expect(planSupersession([...local].reverse(), [...nexus].reverse())).toEqual(plan);
	});

	test("the same text re-planned yields the same revise idempotency key; new text yields a new key", () => {
		const nexus: SupersessionNexusAssertion[] = [{ assertionId: "x", text: "before" }];
		const first = planSupersession([{ assertionId: "x", text: "after", superseded: false }], nexus);
		const again = planSupersession([{ assertionId: "x", text: "after", superseded: false }], nexus);
		const changed = planSupersession([{ assertionId: "x", text: "later still", superseded: false }], nexus);
		expect(first.revise[0]?.idempotencyKey).toBe(again.revise[0]?.idempotencyKey);
		expect(changed.revise[0]?.idempotencyKey).not.toBe(first.revise[0]?.idempotencyKey);
	});

	test("duplicate ids keep their first entry per side; invalid entries are skipped", () => {
		const local = [
			{ assertionId: "dup", text: "first", superseded: false },
			{ assertionId: "dup", text: "second", superseded: false },
			{ assertionId: "", text: "no id", superseded: false },
			{ assertionId: "notext", text: 42, superseded: false },
			null,
		] as unknown as SupersessionLocalAssertion[];
		const nexus = [
			{ assertionId: "dup", text: "first" },
			{ assertionId: "dup", text: "second" },
		] as SupersessionNexusAssertion[];
		const plan = planSupersession(local, nexus);
		expect(plan.inSync).toEqual(["dup"]);
		expect(plan.revise).toEqual([]);
		expect(plan.missing).toEqual([]);
	});

	test("empty or non-array input diffs to an empty plan", () => {
		const empty = { revise: [], forgetDryRun: [], inSync: [], missing: [], orphans: [] };
		expect(planSupersession([], [])).toEqual(empty);
		expect(planSupersession(null as never, undefined as never)).toEqual(empty);
	});
});

// ---------------------------------------------------------------------------
// F9: applySupersessionPlan
// ---------------------------------------------------------------------------

interface PortHarness {
	port: NexusPort;
	revised: ReviseInput[];
	forgotten: ForgetInput[];
}

function portHarness(patch: Partial<NexusPort> = {}): PortHarness {
	const revised: ReviseInput[] = [];
	const forgotten: ForgetInput[] = [];
	const port: NexusPort = {
		configured: true,
		health: async () => ({ ok: true, value: { version: "fake", spaces: 1, latencyMs: 0 } }),
		executeKip: async () => ({ ok: true, value: "" }),
		observe: async () => ({ ok: true, value: { receiptId: "r1", formed: 1 } }),
		recall: async () => ({ ok: true, value: { hits: [], briefing: null } }),
		revise: async (input) => {
			revised.push(input);
			return { ok: true, value: { revised: true } };
		},
		forget: async (input) => {
			forgotten.push(input);
			return { ok: true, value: { forgotten: !input.dryRun, dryRun: input.dryRun } };
		},
		probe: async () => ({ ok: true, value: { known: false } }),
		attention: async () => ({ ok: true, value: [] }),
		maintain: async (_space, scope) => ({
			ok: true,
			value: { scope, formedSinceLast: 0, corrections: 0, commitmentsDue: 0, archived: 0 },
		}),
		exportDigest: async () => ({ ok: true, value: { digest: "", bytes: 0 } }),
		exactRead: async () => ({ ok: false, reason: "not-configured" }),
		...patch,
	};
	return { port, revised, forgotten };
}

describe("applySupersessionPlan", () => {
	test("binds the space, revises then forgets, and keeps forgets dry without confirmation", async () => {
		const h = portHarness();
		const plan = planSupersession(LOCAL, NEXUS);
		const applied = await applySupersessionPlan(h.port, "sub-test", plan);
		const expectedRevised: ReviseInput[] = [
			{
				space: "sub-test",
				assertionId: "drifted",
				text: "new wording",
				idempotencyKey: `supersede:drifted:${sha256Hex("new wording").slice(0, 16)}`,
			},
		];
		expect(h.revised).toEqual(expectedRevised);
		expect(h.forgotten).toEqual([{ space: "sub-test", assertionId: "gone", dryRun: true }]);
		expect(applied.revise).toEqual([{ assertionId: "drifted", result: { ok: true, value: { revised: true } } }]);
		expect(applied.forget).toEqual([
			{ assertionId: "gone", dryRun: true, result: { ok: true, value: { forgotten: false, dryRun: true } } },
		]);
	});

	test("{ confirmForget: true } is the only way a forget runs for real; the orphan stays untouched", async () => {
		const h = portHarness();
		const applied = await applySupersessionPlan(h.port, "sub-test", planSupersession(LOCAL, NEXUS), { confirmForget: true });
		expect(h.forgotten).toEqual([{ space: "sub-test", assertionId: "gone", dryRun: false }]);
		expect(h.forgotten.map((input) => input.assertionId)).not.toContain("stray");
		expect(applied.forget[0]).toEqual({
			assertionId: "gone",
			dryRun: false,
			result: { ok: true, value: { forgotten: true, dryRun: false } },
		});
	});

	test("per-item refusals are collected and execution continues past them", async () => {
		const h = portHarness({
			revise: async (input): Promise<NexusResult<{ revised: boolean }>> =>
				input.assertionId === "drifted" ? { ok: false, reason: "timeout" } : { ok: true, value: { revised: true } },
		});
		const applied = await applySupersessionPlan(h.port, "sub-test", planSupersession(LOCAL, NEXUS));
		expect(applied.revise).toEqual([{ assertionId: "drifted", result: { ok: false, reason: "timeout" } }]);
		expect(applied.forget).toHaveLength(1);
		expect(h.forgotten).toHaveLength(1);
	});

	test("a throwing port method settles that item unavailable; apply never rejects", async () => {
		const h = portHarness({
			revise: async () => {
				throw new Error("socket gone");
			},
			forget: async () => {
				throw new Error("socket gone");
			},
		});
		const applied = await applySupersessionPlan(h.port, "sub-test", planSupersession(LOCAL, NEXUS), { confirmForget: true });
		expect(applied.revise).toEqual([{ assertionId: "drifted", result: { ok: false, reason: "unavailable" } }]);
		expect(applied.forget).toEqual([{ assertionId: "gone", dryRun: false, result: { ok: false, reason: "unavailable" } }]);
	});

	test("an empty space refuses every item as input-refused with zero port calls", async () => {
		const h = portHarness();
		const applied = await applySupersessionPlan(h.port, "", planSupersession(LOCAL, NEXUS), { confirmForget: true });
		expect(h.revised).toEqual([]);
		expect(h.forgotten).toEqual([]);
		expect(applied.revise).toEqual([{ assertionId: "drifted", result: { ok: false, reason: "input-refused" } }]);
		expect(applied.forget).toEqual([{ assertionId: "gone", dryRun: false, result: { ok: false, reason: "input-refused" } }]);
	});
});

// ---------------------------------------------------------------------------
// F10: capsule anchoring
// ---------------------------------------------------------------------------

describe("capsuleLeaf", () => {
	test("formats the v1 leaf and lowercases the digest", () => {
		expect(capsuleLeaf("sub-alpha", DIGEST2.toUpperCase(), 4096)).toBe(`anda-capsule:v1:sub-alpha:${DIGEST2}:4096`);
		expect(capsuleLeaf("sub-shared", DIGEST, 0)).toBe(`anda-capsule:v1:sub-shared:${DIGEST}:0`);
	});

	test("a digest that is not exactly 64 hex characters throws TypeError", () => {
		expect(() => capsuleLeaf("sub-alpha", "a".repeat(63), 1)).toThrow(TypeError);
		expect(() => capsuleLeaf("sub-alpha", "a".repeat(65), 1)).toThrow(TypeError);
		expect(() => capsuleLeaf("sub-alpha", `g${"a".repeat(63)}`, 1)).toThrow(TypeError);
		expect(() => capsuleLeaf("sub-alpha", "", 1)).toThrow(TypeError);
	});

	test("a space that would break colon-delimited parsing, or bad bytes, throws TypeError", () => {
		expect(() => capsuleLeaf("sub:alpha", DIGEST, 1)).toThrow(TypeError);
		expect(() => capsuleLeaf("sub alpha", DIGEST, 1)).toThrow(TypeError);
		expect(() => capsuleLeaf("", DIGEST, 1)).toThrow(TypeError);
		expect(() => capsuleLeaf("sub-alpha", DIGEST, -1)).toThrow(TypeError);
		expect(() => capsuleLeaf("sub-alpha", DIGEST, 1.5)).toThrow(TypeError);
	});
});

describe("capsuleHourRoot", () => {
	test("is merkleRootHex over the SHA-256 of each leaf's UTF-8 bytes, deterministically", () => {
		const leaves = [capsuleLeaf("sub-alpha", DIGEST, 10), capsuleLeaf("sub-beta", DIGEST2, 20)];
		const expected = merkleRootHex(leaves.map(sha256Hex));
		expect(capsuleHourRoot(leaves)).toBe(expected);
		expect(capsuleHourRoot(leaves)).toBe(capsuleHourRoot([...leaves]));
	});

	test("order matters: swapping leaves changes the root", () => {
		const a = capsuleLeaf("sub-alpha", DIGEST, 10);
		const b = capsuleLeaf("sub-beta", DIGEST2, 20);
		expect(capsuleHourRoot([a, b])).not.toBe(capsuleHourRoot([b, a]));
	});

	test("a single leaf's root is its RFC 6962 leaf hash, not the bare SHA-256 of the leaf", () => {
		const leaf = capsuleLeaf("sub-alpha", DIGEST, 10);
		expect(capsuleHourRoot([leaf])).toBe(merkleRootHex([sha256Hex(leaf)]));
		expect(capsuleHourRoot([leaf])).not.toBe(sha256Hex(leaf));
	});

	test("an empty hour has no root: the ledger's empty-input error propagates", () => {
		expect(() => capsuleHourRoot([])).toThrow(/empty/);
		expect(() => capsuleHourRoot([42] as never)).toThrow(TypeError);
	});
});

describe("capsuleAnchorRecord", () => {
	test("buckets an instant into its UTC hour and carries the leaf facts", () => {
		const record = capsuleAnchorRecord("sub-alpha", DIGEST2.toUpperCase(), 99, Date.UTC(2026, 0, 1, 12, 34, 56));
		expect(record).toEqual({
			hour: "2026-01-01T12:00:00.000Z",
			leaf: `anda-capsule:v1:sub-alpha:${DIGEST2}:99`,
			digestHex: DIGEST2,
			bytes: 99,
		});
	});

	test("an instant exactly on the hour belongs to that hour; one ms before belongs to the previous", () => {
		expect(capsuleAnchorRecord("sub-alpha", DIGEST, 1, Date.UTC(2026, 0, 1, 12, 0, 0, 0)).hour).toBe("2026-01-01T12:00:00.000Z");
		expect(capsuleAnchorRecord("sub-alpha", DIGEST, 1, Date.UTC(2026, 0, 1, 11, 59, 59, 999)).hour).toBe("2026-01-01T11:00:00.000Z");
	});

	test("a non-finite instant names no hour and throws TypeError", () => {
		expect(() => capsuleAnchorRecord("sub-alpha", DIGEST, 1, Number.NaN)).toThrow(TypeError);
		expect(() => capsuleAnchorRecord("sub-alpha", "nope", 1, 0)).toThrow(TypeError);
	});
});

// ---------------------------------------------------------------------------
// F11: skillCandidates
// ---------------------------------------------------------------------------

describe("skillCandidates", () => {
	test("keeps only successes >= 3, scores, sorts score-desc/name-asc, and never promotes", () => {
		const candidates = skillCandidates({
			procedures: [
				{ name: "weak", successes: 9, failures: 9 },
				{ name: "strong", successes: 8, failures: 2 },
				{ name: "barely", successes: 3, failures: 0 },
				{ name: "unproven-yet", successes: 2, failures: 0 },
				{ name: "perfect", successes: 4, failures: 0 },
			],
		});
		expect(candidates).toEqual([
			{ name: "barely", status: "unproven", successes: 3, failures: 0, score: 1 },
			{ name: "perfect", status: "unproven", successes: 4, failures: 0, score: 1 },
			{ name: "strong", status: "unproven", successes: 8, failures: 2, score: 0.8 },
			{ name: "weak", status: "unproven", successes: 9, failures: 9, score: 0.5 },
		]);
	});

	test("every candidate's status is the literal 'unproven', however strong the record", () => {
		const [candidate] = skillCandidates({ procedures: [{ name: "flawless", successes: 10_000, failures: 0 }] });
		expect(candidate?.status).toBe("unproven");
	});

	test("caps at 10 candidates, best first", () => {
		const procedures = Array.from({ length: 12 }, (_, i) => ({
			name: `proc-${String(i).padStart(2, "0")}`,
			successes: 3 + i,
			failures: i === 0 ? 0 : 1,
		}));
		const candidates = skillCandidates({ procedures });
		expect(candidates).toHaveLength(10);
		expect(candidates[0]?.name).toBe("proc-00");
		expect(candidates[0]?.score).toBe(1);
	});

	test("repeated names are one procedure: counts sum before the threshold and score", () => {
		const candidates = skillCandidates({
			procedures: [
				{ name: "split", successes: 2, failures: 1 },
				{ name: "split", successes: 2, failures: 1 },
			],
		});
		expect(candidates).toEqual([{ name: "split", status: "unproven", successes: 4, failures: 2, score: 4 / 6 }]);
	});

	test("invalid rows are skipped and invalid input yields no candidates", () => {
		expect(skillCandidates(null as never)).toEqual([]);
		expect(skillCandidates({} as never)).toEqual([]);
		expect(
			skillCandidates({
				procedures: [
					{ name: "", successes: 5, failures: 0 },
					{ name: "neg", successes: -1, failures: 0 },
					{ name: "frac", successes: 3.5, failures: 0 },
					{ name: "nan", successes: Number.NaN, failures: 0 },
					null,
				] as never,
			}),
		).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// F12: teachables and commitments
// ---------------------------------------------------------------------------

describe("teachableObserveInput", () => {
	test("forms the insight observation in the surface's own space, replaying under teachable:<id>", () => {
		expect(teachableObserveInput({ id: "lesson-7", title: "Lock ordering", text: "Take locks in id order.", surface: "omp" })).toEqual({
			space: "sub-omp",
			text: "insight Lock ordering: Take locks in id order.",
			actor: "omp",
			idempotencyKey: "teachable:lesson-7",
		});
	});

	test("text is a single line, capped at 20,000 chars with the body truncated", () => {
		const input = teachableObserveInput({ id: "l1", title: "T\nT", text: `one\ntwo\r\n${"x".repeat(30_000)}`, surface: "omp" });
		expect(input?.text).not.toContain("\n");
		expect(input?.text).not.toContain("\r");
		expect(input?.text.length).toBe(20_000);
		expect(input?.text.startsWith("insight T T: one two ")).toBe(true);
	});

	test("null on an invalid surface, empty text, or empty id — never a fallback space", () => {
		expect(teachableObserveInput({ id: "l1", title: "T", text: "body", surface: "Bad Surface!" })).toBeNull();
		expect(teachableObserveInput({ id: "l1", title: "T", text: "body", surface: "" })).toBeNull();
		expect(teachableObserveInput({ id: "l1", title: "T", text: "   ", surface: "omp" })).toBeNull();
		expect(teachableObserveInput({ id: " ", title: "T", text: "body", surface: "omp" })).toBeNull();
		expect(teachableObserveInput(null as never)).toBeNull();
	});
});

describe("commitmentObserveInput", () => {
	test("forms the commitment with its due time, replaying under commitment:<id>", () => {
		expect(
			commitmentObserveInput({ id: "c-3", text: "Ship the capsule anchor", ownerSurface: "grok", dueAtIso: "2026-12-31T00:00:00.000Z" }),
		).toEqual({
			space: "sub-grok",
			text: "commitment: Ship the capsule anchor (due 2026-12-31T00:00:00.000Z)",
			actor: "grok",
			idempotencyKey: "commitment:c-3",
		});
	});

	test("a null due time adds no due suffix", () => {
		const input = commitmentObserveInput({ id: "c-4", text: "Watch the queue", ownerSurface: "grok", dueAtIso: null });
		expect(input?.text).toBe("commitment: Watch the queue");
	});

	test("null on an invalid surface, empty text, empty id, or an unparseable due time", () => {
		expect(commitmentObserveInput({ id: "c-1", text: "x", ownerSurface: "No Spaces!", dueAtIso: null })).toBeNull();
		expect(commitmentObserveInput({ id: "c-1", text: "", ownerSurface: "grok", dueAtIso: null })).toBeNull();
		expect(commitmentObserveInput({ id: "", text: "x", ownerSurface: "grok", dueAtIso: null })).toBeNull();
		expect(commitmentObserveInput({ id: "c-1", text: "x", ownerSurface: "grok", dueAtIso: "next tuesday-ish" })).toBeNull();
		expect(commitmentObserveInput({ id: "c-1", text: "x", ownerSurface: "grok", dueAtIso: 42 as never })).toBeNull();
	});
});
