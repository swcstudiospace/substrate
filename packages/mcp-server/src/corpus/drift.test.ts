import { describe, expect, test } from "bun:test";
import {
	CHECKSUM_PREFIX_LENGTH,
	checksumPrefix,
	detectDrift,
	fingerprintContent,
	isDriftReason,
	type DriftObserved,
	type DriftStored,
} from "./drift.ts";

const IDS = { repo: "acme/atlas", path: "docs/sync.md" };
const BODY = "sync body v2";
const DIGEST = fingerprintContent(BODY);

function stored(over: Partial<DriftStored> = {}): DriftStored {
	return { checksum: DIGEST, transitionSeq: 7, ...over };
}

function observed(over: Partial<DriftObserved> = {}): DriftObserved {
	return { content: BODY, transitionSeq: 7, ...over };
}

describe("checksum drift", () => {
	test("a recomputed digest that differs from the stored one is one checksum finding with 12-char prefixes", () => {
		const verdict = detectDrift(IDS, stored(), observed({ content: "tampered bytes" }));
		expect(verdict.class).toBe("current");
		expect(verdict.reason).toBeUndefined();
		expect(verdict.findings).toHaveLength(1);
		const [finding] = verdict.findings;
		expect(finding?.field).toBe("checksum");
		expect(finding?.ids).toEqual(IDS);
		expect(finding?.expectedPrefix).toBe(DIGEST.slice(0, 12));
		expect(finding?.actualPrefix).toBe(fingerprintContent("tampered bytes").slice(0, 12));
		expect(finding?.expectedPrefix.length).toBeLessThanOrEqual(12);
		expect(finding?.actualPrefix.length).toBeLessThanOrEqual(12);
	});

	test("identical bytes are no finding, and hex case alone is not drift", () => {
		expect(detectDrift(IDS, stored(), observed())).toEqual({ class: "current", findings: [] });
		expect(detectDrift(IDS, stored({ checksum: DIGEST.toUpperCase() }), observed()).findings).toEqual([]);
	});
});

describe("transition-seq drift", () => {
	test("an older observed sequence than the stored one is a transition-seq regression", () => {
		const verdict = detectDrift(IDS, stored({ transitionSeq: 9 }), observed({ transitionSeq: 4 }));
		expect(verdict.class).toBe("current");
		expect(verdict.findings).toEqual([{ ids: IDS, field: "transition-seq", expectedPrefix: "9", actualPrefix: "4" }]);
	});

	test("an equal or newer sequence is a match or an advance, never drift", () => {
		expect(detectDrift(IDS, stored({ transitionSeq: 4 }), observed({ transitionSeq: 4 })).findings).toEqual([]);
		expect(detectDrift(IDS, stored({ transitionSeq: 4 }), observed({ transitionSeq: 5 })).findings).toEqual([]);
	});

	test("checksum mismatch and seq regression together report both, checksum first", () => {
		const verdict = detectDrift(IDS, stored({ transitionSeq: 9 }), observed({ content: "other", transitionSeq: 3 }));
		expect(verdict.findings.map((finding) => finding.field)).toEqual(["checksum", "transition-seq"]);
	});

	test("the snakeCase and short sequence spellings compare the same as the camelCase one", () => {
		for (const key of ["transitionSeq", "transition_seq", "seq"] as const) {
			expect(detectDrift(IDS, { checksum: DIGEST, [key]: 9 }, { content: BODY, [key]: 2 }).findings).toEqual([
				{ ids: IDS, field: "transition-seq", expectedPrefix: "9", actualPrefix: "2" },
			]);
		}
	});
});

describe("legacy files", () => {
	test("no stored identity, a legacy marker, or a file without a header sequence stays legacy with no findings", () => {
		for (const input of [null, undefined, "legacy", " Legacy ", { legacy: true }] as const) {
			expect(detectDrift(IDS, input, observed())).toEqual({ class: "legacy", findings: [] });
		}
		expect(detectDrift(IDS, stored(), { content: BODY })).toEqual({ class: "legacy", findings: [] });
		expect(detectDrift(IDS, stored(), { content: BODY, transitionSeq: null })).toEqual({ class: "legacy", findings: [] });
	});
});

describe("unusable inputs answer closed reasons and never throw", () => {
	test("empty content and empty checksums are empty", () => {
		expect(detectDrift(IDS, stored(), observed({ content: "" }))).toMatchObject({ reason: "empty", findings: [] });
		expect(detectDrift(IDS, stored({ checksum: "" }), observed())).toMatchObject({ reason: "empty" });
		expect(detectDrift(IDS, stored({ checksum: "   " }), observed())).toMatchObject({ reason: "empty" });
	});

	test("a missing observation or missing bytes are unreadable", () => {
		for (const input of [null, undefined, {}, { transitionSeq: 7 }, { content: null }, { content: undefined }] as const) {
			expect(detectDrift(IDS, stored(), input)).toMatchObject({ reason: "unreadable", findings: [] });
		}
	});

	test("a future observation time is future-dated, the present is fine", () => {
		const now = 1_700_000_000_000;
		expect(detectDrift(IDS, stored(), observed({ observedAt: now + 1 }), { now })).toMatchObject({ reason: "future-dated" });
		expect(detectDrift(IDS, stored(), observed({ observedAt: now }), { now }).findings).toEqual([]);
		expect(detectDrift(IDS, stored(), observed()).class).toBe("current");
	});

	test("wrong shapes are malformed", () => {
		for (const input of [42, "nope", true, ["x"]] as const) {
			expect(detectDrift(IDS, stored(), input)).toMatchObject({ reason: "malformed" });
			expect(detectDrift(IDS, input, observed())).toMatchObject({ reason: "malformed" });
		}
		expect(detectDrift(null, stored(), observed())).toMatchObject({ reason: "malformed" });
		expect(detectDrift({ repo: "a" }, stored(), observed())).toMatchObject({ reason: "malformed" });
		expect(detectDrift(IDS, stored(), observed({ content: 42 }))).toMatchObject({ reason: "malformed" });
		expect(detectDrift(IDS, stored({ checksum: "zz-top" }), observed())).toMatchObject({ reason: "malformed" });
		expect(detectDrift(IDS, stored({ checksum: 42 }), observed())).toMatchObject({ reason: "malformed" });
		expect(detectDrift(IDS, {}, observed())).toMatchObject({ reason: "malformed" });
		expect(detectDrift(IDS, "vanguard", observed())).toMatchObject({ reason: "malformed" });
		for (const seq of [-1, 1.5, Number.NaN, "9", null] as const) {
			expect(detectDrift(IDS, stored({ transitionSeq: seq }), observed())).toMatchObject({ reason: "malformed" });
			if (seq !== null) expect(detectDrift(IDS, stored(), observed({ transitionSeq: seq }))).toMatchObject({ reason: "malformed" });
		}
		expect(detectDrift(IDS, stored(), observed({ observedAt: "soon" }))).toMatchObject({ reason: "malformed" });
	});
});

describe("redaction and helpers", () => {
	test("prefixes carry at most 12 characters", () => {
		expect(CHECKSUM_PREFIX_LENGTH).toBe(12);
		expect(checksumPrefix(DIGEST)).toBe(DIGEST.slice(0, 12));
		expect(checksumPrefix("abc")).toBe("abc");
	});

	test("a serialized verdict never carries a full hash or file content", () => {
		const other = "sensitive file bytes that must stay out of findings";
		const verdict = detectDrift(IDS, stored({ transitionSeq: 3 }), observed({ content: other, transitionSeq: 1 }));
		const serialized = JSON.stringify(verdict);
		expect(serialized).not.toContain(fingerprintContent(other));
		expect(serialized).not.toContain(DIGEST);
		expect(serialized).not.toContain(other);
	});

	test("isDriftReason pins the closed set", () => {
		for (const reason of ["empty", "unreadable", "malformed", "future-dated"] as const) expect(isDriftReason(reason)).toBe(true);
		for (const value of ["legacy", "", null, undefined, 42] as const) expect(isDriftReason(value)).toBe(false);
	});

	test("fingerprintContent is the SHA-256 hex of the bytes", () => {
		expect(fingerprintContent(BODY)).toMatch(/^[0-9a-f]{64}$/);
		expect(fingerprintContent(BODY)).toBe(fingerprintContent(BODY));
		expect(fingerprintContent(BODY)).not.toBe(fingerprintContent(`${BODY} `));
	});
});
