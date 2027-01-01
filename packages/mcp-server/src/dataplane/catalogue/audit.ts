/**
 * Status honesty (CDP-165-03): `built` needs code, `verified` needs code and a named test or live proof.
 */
import type { FeatureSpec } from "./spec.ts";

export type Evidence = { feature: string; test?: string; proof?: string };

/** What backs each `verified` entry of the catalogue. Add the test title or live proof with the status change. */
export const CATALOGUE_EVIDENCE: readonly Evidence[] = [];

/** One line per entry whose status claims more than `implemented` and `evidence` show; empty when honest. */
export function auditStatus(
	features: readonly Pick<FeatureSpec<Record<string, unknown>>, "id" | "status">[],
	implemented: ReadonlySet<string>,
	evidence: readonly Evidence[] = CATALOGUE_EVIDENCE,
): string[] {
	const proved = new Set(evidence.filter((entry) => entry.test?.trim() || entry.proof?.trim()).map((entry) => entry.feature));
	return features.flatMap(({ id, status }) => {
		if (status !== "built" && status !== "verified") return [];
		const problems: string[] = [];
		if (!implemented.has(id)) problems.push(`${id}: ${status} without code`);
		if (status === "verified" && !proved.has(id)) problems.push(`${id}: verified without a test or proof`);
		return problems;
	});
}
