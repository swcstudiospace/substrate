/**
 * Cross-agent skill lending (Substrate 40 F16, SPE-51531): an agent uses a skill another surface owns, through the fabric, under the owner's
 * policy, with the use recorded.
 *
 * The lendable unit is the owner's teachables (a `fact` whose subject carries `teachable:`, the entries its agent card lists as skills). They are
 * the one skill source that is private to its owner: the card route refuses another surface's card, so there is nothing to lend until the owner
 * says so. "Invoke" means the fabric delivers the owner's redacted teachable body to the borrower; nothing runs on the owner's surface. The
 * owner's policy is a grant: it names the owner, one skill (its card name) or `*`, and the borrower. The grant overrides the owner's own
 * memory-scope privacy for that skill only, because it is the owner's explicit consent.
 *
 * Pure: the grant parse and match, and the content fingerprint, test without a service. The gates (flag, authenticated surface, grant, a live
 * teachable) and the mandatory use record are the service's. Every refusal about the owner or the skill answers the same not-found.
 */
import { createHash } from "node:crypto";
import type { ParseOutcome } from "./repo-scope.ts";
import { SURFACES, type Surface } from "./types.ts";

export const SKILL_LENDING_GRANTS_ENV = "SUBSTRATE_SKILL_LENDING_GRANTS";
/** The wildcard skill: every teachable the owner has. */
export const LEND_ANY_SKILL = "*";
export const SKILL_LEND_MAX_GRANTS = 200;
export const LEND_LIST_MAX = 100;
/** Per borrowing surface, at most this many `skill.lend-refused` notes reach the ledger in a minute; past it a refusal is still counted, not noted. */
export const SKILL_LEND_REFUSAL_NOTES_PER_MINUTE = 10;
/** Per borrowing surface, at most this many skills are delivered (each with its `skill.lent` note) in a minute; past it a borrow answers `skill-lending.rate-limited` and writes nothing. */
export const SKILL_LEND_DELIVERIES_PER_MINUTE = 30;

/** `SUBSTRATE_SKILL_LENDING` (off unless `on`, case-insensitive, surrounding whitespace ignored) and the boot seed `SUBSTRATE_SKILL_LENDING_GRANTS`. */
export interface SkillLendingSettings {
	enabled: boolean;
	seed: readonly SkillLendGrant[];
}

export interface SkillLendGrant {
	owner: Surface;
	/** A skill's card name (lower-case, letters, digits and hyphens), or `*`. */
	skill: string;
	borrower: Surface;
	granted_by: Surface;
	granted_at: string;
}

const isSurface = (value: unknown): value is Surface => typeof value === "string" && (SURFACES as readonly string[]).includes(value);
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseSkillLendGrant(input: { owner?: unknown; skill?: unknown; borrower?: unknown; granted_by?: unknown; granted_at?: unknown }): ParseOutcome<SkillLendGrant> {
	if (!isSurface(input.owner)) return { ok: false, problem: "owner must name a surface" };
	if (!isSurface(input.borrower)) return { ok: false, problem: "borrower must name a surface" };
	if (input.owner === input.borrower) return { ok: false, problem: "a surface does not lend to itself" };
	if (typeof input.skill !== "string" || (input.skill !== LEND_ANY_SKILL && !(input.skill.length <= 64 && SKILL_NAME.test(input.skill)))) {
		return { ok: false, problem: "skill must be a skill's card name (lower-case letters, digits and hyphens) or *" };
	}
	if (!isSurface(input.granted_by)) return { ok: false, problem: "granted_by must name a surface" };
	if (typeof input.granted_at !== "string" || !Number.isFinite(Date.parse(input.granted_at))) return { ok: false, problem: "granted_at must be a timestamp" };
	return { ok: true, value: { owner: input.owner, skill: input.skill, borrower: input.borrower, granted_by: input.granted_by, granted_at: input.granted_at } };
}

/** Two grants are the same grant when they name the same owner, skill and borrower; who granted it and when do not make another. */
export function sameSkillLendGrant(a: SkillLendGrant, b: SkillLendGrant): boolean {
	return a.owner === b.owner && a.skill === b.skill && a.borrower === b.borrower;
}

/** Parses `SUBSTRATE_SKILL_LENDING_GRANTS`: a JSON array of grant records. Every problem is reported, never skipped. */
export function parseSkillLendSeed(raw: string | undefined): ParseOutcome<SkillLendGrant[]> {
	if (raw === undefined || raw.trim() === "") return { ok: true, value: [] };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${SKILL_LENDING_GRANTS_ENV} is not valid JSON` };
	}
	if (!Array.isArray(parsed) || parsed.length > SKILL_LEND_MAX_GRANTS) return { ok: false, problem: `${SKILL_LENDING_GRANTS_ENV} must be a JSON array of at most ${SKILL_LEND_MAX_GRANTS} grant records` };
	const grants: SkillLendGrant[] = [];
	for (const [index, item] of parsed.entries()) {
		if (item === null || typeof item !== "object" || Array.isArray(item)) return { ok: false, problem: `${SKILL_LENDING_GRANTS_ENV}[${index}] must be an object` };
		const one = parseSkillLendGrant(item as Record<string, unknown>);
		if (!one.ok) return { ok: false, problem: `${SKILL_LENDING_GRANTS_ENV}[${index}]: ${one.problem}` };
		if (grants.some((grant) => sameSkillLendGrant(grant, one.value))) return { ok: false, problem: `${SKILL_LENDING_GRANTS_ENV}[${index}] repeats an earlier grant for the same owner, skill and borrower` };
		grants.push(one.value);
	}
	return { ok: true, value: grants };
}

/** Whether `borrower` may use `owner`'s skill named `skill`: a grant for that exact skill or for `*`. Closed until granted. */
export function lendAllowed(grants: readonly SkillLendGrant[], borrower: Surface, owner: Surface, skill: string): boolean {
	return grants.some((grant) => grant.borrower === borrower && grant.owner === owner && (grant.skill === LEND_ANY_SKILL || grant.skill === skill));
}

/** The skill names of `owner` that `borrower` holds a grant for, in the owner's own order, from the owner's card names. */
export function grantedSkills(grants: readonly SkillLendGrant[], borrower: Surface, owner: Surface, cardNames: readonly string[]): string[] {
	return cardNames.filter((name) => lendAllowed(grants, borrower, owner, name)).slice(0, LEND_LIST_MAX);
}

/** A short fingerprint of what was lent, so the use record names the content without carrying it. */
export function lentContentSha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}
