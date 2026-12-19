import { describe, expect, test } from "bun:test";
import { claimDecision, compareVersions, isAllowedToRun, parseFsmBindings, parseFsmMode, parseTableVersion, publicationStatus, versionPolicy, type SubmissionFacts } from "./fsm-contract-gate.ts";

describe("mode and bindings", () => {
	test("off unless shadow or enforce", () => {
		expect(["", "on", " SHADOW", "Enforce"].map(parseFsmMode)).toEqual(["off", "off", "shadow", "enforce"]);
	});
	test("bindings are keyed by repository, default the contract id, and every malformed shape is refused", () => {
		expect(parseFsmBindings(undefined)).toMatchObject({ ok: true });
		const ok = parseFsmBindings('{"Acme/App":{"project":"p","table_name":"t"}}');
		expect(ok.ok && ok.value.get("acme/app")).toEqual({ project: "p", table_name: "t", contract_id: "loop-contract" });
		for (const bad of ["{", "[]", '{"a":[]}', '{"a":{"project":"p"}}', '{"a":{"project":"p","table_name":"bad name"}}', '{"a":{"project":"p","table_name":"t","extra":1}}', '{"":{"project":"p","table_name":"t"}}']) {
			expect(parseFsmBindings(bad).ok).toBe(false);
		}
		const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`r${i}`, { project: "p", table_name: "t" }]));
		expect(parseFsmBindings(JSON.stringify(many)).ok).toBe(false);
	});
});

describe("version policy", () => {
	test("dotted versions parse and compare numerically with missing parts as zero", () => {
		expect(parseTableVersion("1.2")).toEqual([1, 2]);
		for (const bad of ["", "v1", "1.", "1..2", "-1", 1, "1.2.3.4.5"]) expect(parseTableVersion(bad)).toBeNull();
		expect(compareVersions([1, 10], [1, 9])).toBeGreaterThan(0);
		expect(compareVersions([1], [1, 0])).toBe(0);
	});
	test("a first publish is allowed; the same version with a different digest is immutable; an older version is not forward; a republish of the same artefact is allowed", () => {
		expect(versionPolicy(null, { table_version: "1", digest: "a" })).toEqual({ ok: true, republish: false });
		const current = { table_version: "1.1", digest: "a" };
		expect(versionPolicy(current, { table_version: "1.1", digest: "b" })).toEqual({ ok: false, reason: "version_immutable" });
		expect(versionPolicy(current, { table_version: "1.0", digest: "a" })).toEqual({ ok: false, reason: "version_not_forward" });
		expect(versionPolicy(current, { table_version: "1.1", digest: "a" })).toEqual({ ok: true, republish: true });
		expect(versionPolicy(current, { table_version: "1.2", digest: "c" })).toEqual({ ok: true, republish: false });
		expect(versionPolicy(current, { table_version: "x", digest: "a" })).toEqual({ ok: false, reason: "version_invalid" });
	});
});

describe("publication status", () => {
	const pin = { table_version: "2", contract_major: 1, digest: "d" };
	const submission = (over: Partial<SubmissionFacts> = {}): SubmissionFacts => ({ table_version: "2", digest_matches_pin: true, latest_verdict: { outcome: "pass", corpus_version: 1 }, ...over });
	const status = (over: Partial<Parameters<typeof publicationStatus>[0]> = {}) => publicationStatus({ pin, newest_contract_major: 1, newest_corpus_version: 1, submissions: [submission()], ...over });
	test("each rung, in order", () => {
		expect(status({ pin: null })).toBe("unpublished");
		expect(status({ newest_contract_major: 2 })).toBe("contract-stale");
		expect(status({ submissions: [submission({ digest_matches_pin: false })] })).toBe("unverified-pin");
		expect(status({ submissions: [submission({ table_version: "1" })] })).toBe("unverified-pin");
		expect(status({ submissions: [submission({ latest_verdict: null })] })).toBe("unevaluated");
		expect(status({ newest_corpus_version: 2 })).toBe("corpus-stale");
		expect(status({ submissions: [submission({ latest_verdict: { outcome: "fail", corpus_version: 1 } })] })).toBe("non-conformant");
		expect(status()).toBe("conformant");
	});
	test("only conformant is allowed to run; shadow never refuses and enforce refuses everything else", () => {
		expect(isAllowedToRun("conformant")).toBe(true);
		expect(isAllowedToRun("corpus-stale")).toBe(false);
		expect(claimDecision("enforce", "conformant")).toEqual({ proceed: true });
		expect(claimDecision("enforce", "unevaluated")).toEqual({ proceed: false, status: "unevaluated" });
		expect(claimDecision("shadow", "non-conformant")).toEqual({ proceed: true, advisory: { status: "non-conformant" } });
	});
});
