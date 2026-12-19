import { describe, expect, test } from "bun:test";
import { grantedSkills, LEND_ANY_SKILL, lendAllowed, lentContentSha256, parseSkillLendGrant, parseSkillLendSeed, type SkillLendGrant } from "./skill-lending.ts";

const AT = "2026-12-19T00:00:00.000Z";
const grant = (over: Partial<SkillLendGrant> = {}): SkillLendGrant => ({ owner: "omp", skill: "lease-fencing", borrower: "muse", granted_by: "claude-code", granted_at: AT, ...over });

describe("parseSkillLendGrant", () => {
	test("an owner, a borrower, a card name or *, and who/when", () => {
		expect(parseSkillLendGrant({ ...grant() })).toEqual({ ok: true, value: grant() });
		expect(parseSkillLendGrant({ ...grant({ skill: LEND_ANY_SKILL }) })).toMatchObject({ ok: true });
	});
	test("a non-surface, self-lending, a bad skill name, a non-surface grantor and a missing stamp are refused", () => {
		for (const bad of [{ ...grant(), owner: "nobody" }, { ...grant(), borrower: "omp" }, { ...grant(), skill: "Lease Fencing" }, { ...grant(), skill: "" }, { ...grant(), granted_by: "" }, { ...grant(), granted_by: "someone" }, { ...grant(), granted_at: "never" }]) {
			expect(parseSkillLendGrant(bad).ok).toBe(false);
		}
	});
});

describe("parseSkillLendSeed", () => {
	test("unset is empty, a good array parses, every malformed shape is refused", () => {
		expect(parseSkillLendSeed(undefined)).toEqual({ ok: true, value: [] });
		expect(parseSkillLendSeed(JSON.stringify([grant()]))).toEqual({ ok: true, value: [grant()] });
		for (const raw of ["{", "{}", "[1]", JSON.stringify([{ ...grant(), skill: "BAD" }])]) expect(parseSkillLendSeed(raw).ok).toBe(false);
	});
});

describe("lendAllowed and grantedSkills", () => {
	test("closed until granted: owner, borrower and skill must match, or the grant is for *", () => {
		const grants = [grant(), grant({ owner: "hermes", skill: LEND_ANY_SKILL })];
		expect(lendAllowed(grants, "muse", "omp", "lease-fencing")).toBe(true);
		expect(lendAllowed(grants, "muse", "omp", "other")).toBe(false);
		expect(lendAllowed(grants, "muse", "hermes", "anything")).toBe(true);
		expect(lendAllowed(grants, "cursor", "omp", "lease-fencing")).toBe(false);
		expect(lendAllowed([], "muse", "omp", "lease-fencing")).toBe(false);
	});
	test("the listing names only the granted skills, in the owner's order", () => {
		expect(grantedSkills([grant()], "muse", "omp", ["a", "lease-fencing", "b"])).toEqual(["lease-fencing"]);
		expect(grantedSkills([grant({ skill: LEND_ANY_SKILL })], "muse", "omp", ["a", "b"])).toEqual(["a", "b"]);
		expect(grantedSkills([], "muse", "omp", ["a"])).toEqual([]);
	});
});

test("the content fingerprint is stable and changes with the text", () => {
	expect(lentContentSha256("x")).toBe(lentContentSha256("x"));
	expect(lentContentSha256("x")).not.toBe(lentContentSha256("y"));
	expect(lentContentSha256("x")).toHaveLength(64);
});
