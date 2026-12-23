/**
 * The FSM contract registry's publish pipeline and run gate (Substrate 40 F22, SPE-51540).
 *
 * The contract registry (`loop-contract-registry.ts`) and the conformance store (`loop-conformance.ts`) already exist and are seeded: a project's table can be pinned
 * against a contract version, and a table can be submitted and evaluated against a registered corpus. What was missing is the path between them and a loop actually
 * running. This adds three things: a publish pipeline (submit, evaluate, and pin only if the verdict passes, under a version policy that keeps a published version
 * immutable and forward-only); a status that joins a pin to the evidence behind it; and an opt-in `allowed to run` check at `graph_claim` for a repository the operator has
 * bound to a published table (`SUBSTRATE_FSM_CONTRACT_BINDINGS`), off unless `SUBSTRATE_FSM_CONTRACT` is shadow or enforce.
 *
 * Pure: the mode and bindings parse, the version policy, the publication status and the claim decision test without a service.
 */
import type { ParseOutcome } from "./repo-scope.ts";

export const FSM_MODES = ["off", "shadow", "enforce"] as const;
export type FsmMode = (typeof FSM_MODES)[number];
export const FSM_MAX_BINDINGS = 100;
export const DEFAULT_CONTRACT_ID = "loop-contract";

/** `SUBSTRATE_FSM_CONTRACT`: off unless `shadow` or `enforce` (case- and space-insensitive). */
export function parseFsmMode(raw: string | undefined): FsmMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

export interface FsmBinding {
	project: string;
	table_name: string;
	contract_id: string;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** `SUBSTRATE_FSM_CONTRACT_BINDINGS`: a JSON object keyed by repository to `{project, table_name, contract_id?}`. Every problem is reported, never skipped. */
export function parseFsmBindings(raw: string | undefined): ParseOutcome<Map<string, FsmBinding>> {
	const out = new Map<string, FsmBinding>();
	if (raw === undefined || raw.trim() === "") return { ok: true, value: out };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problem: "SUBSTRATE_FSM_CONTRACT_BINDINGS is not valid JSON" };
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, problem: "SUBSTRATE_FSM_CONTRACT_BINDINGS must be a JSON object keyed by repository" };
	const entries = Object.entries(parsed);
	if (entries.length > FSM_MAX_BINDINGS) return { ok: false, problem: `SUBSTRATE_FSM_CONTRACT_BINDINGS holds at most ${FSM_MAX_BINDINGS} repositories` };
	for (const [repo, value] of entries) {
		if (repo.trim() === "") return { ok: false, problem: "SUBSTRATE_FSM_CONTRACT_BINDINGS has an empty repository key" };
		if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: `SUBSTRATE_FSM_CONTRACT_BINDINGS.${repo} must be an object` };
		const fields = value as Record<string, unknown>;
		if (Object.keys(fields).some((key) => key !== "project" && key !== "table_name" && key !== "contract_id")) return { ok: false, problem: `SUBSTRATE_FSM_CONTRACT_BINDINGS.${repo} takes only project, table_name and contract_id` };
		const contract = fields.contract_id ?? DEFAULT_CONTRACT_ID;
		if (typeof fields.project !== "string" || !NAME.test(fields.project) || typeof fields.table_name !== "string" || !NAME.test(fields.table_name) || typeof contract !== "string" || !NAME.test(contract)) {
			return { ok: false, problem: `SUBSTRATE_FSM_CONTRACT_BINDINGS.${repo} needs a project and a table_name (letters, digits, dots, underscores, colons, hyphens)` };
		}
		out.set(repo.trim().toLowerCase(), { project: fields.project, table_name: fields.table_name, contract_id: contract });
	}
	return { ok: true, value: out };
}

/** A dotted non-negative integer version such as `1` or `1.2.3`, as its numeric parts, or null. */
export function parseTableVersion(raw: unknown): number[] | null {
	if (typeof raw !== "string" || !/^\d{1,6}(\.\d{1,6}){0,3}$/.test(raw)) return null;
	return raw.split(".").map(Number);
}

/** Compares two parsed versions (missing parts are zero): negative, zero or positive. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const diff = (a[i] ?? 0) - (b[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

export type VersionRefusal = "version_invalid" | "version_immutable" | "version_not_forward";

/**
 * Whether a table version may be published over the current pin. The same version with a different artefact digest is `version_immutable` (a silent mutation today: `pinTableVersion`
 * replaces the pin); an older version is `version_not_forward`; the same version and digest is a republish and is allowed. `current` is the pin's version and artefact digest, or null.
 */
export function versionPolicy(current: { table_version: string; digest: string } | null, next: { table_version: unknown; digest: string }): { ok: true; republish: boolean } | { ok: false; reason: VersionRefusal } {
	const wanted = parseTableVersion(next.table_version);
	if (wanted === null) return { ok: false, reason: "version_invalid" };
	if (current === null) return { ok: true, republish: false };
	const have = parseTableVersion(current.table_version);
	if (have === null) return { ok: true, republish: false };
	const order = compareVersions(wanted, have);
	if (order === 0) return current.digest === next.digest ? { ok: true, republish: true } : { ok: false, reason: "version_immutable" };
	return order < 0 ? { ok: false, reason: "version_not_forward" } : { ok: true, republish: false };
}

export type PublicationStatus = "unpublished" | "contract-stale" | "unverified-pin" | "unevaluated" | "corpus-stale" | "non-conformant" | "conformant";

export interface PinFacts {
	table_version: string;
	contract_major: number;
	digest: string;
}

/** One stored submission for the pinned table version, with whether its recomputed canonical artefact digest equals the pin's, and its newest verdict. */
export interface SubmissionFacts {
	table_version: string;
	digest_matches_pin: boolean;
	latest_verdict: { outcome: "pass" | "fail"; corpus_version: number } | null;
}

/**
 * Where a project's table stands, from the pin and the evidence behind it. `unverified-pin`: no stored submission of that version whose canonical digest is the pin's, so
 * nothing shows the pinned table was ever evaluated (a seeded pin in another dialect lands here, correctly). `corpus-stale`: the latest verdict ran against an older corpus than
 * the newest registered. Only `conformant` is allowed to run.
 */
export function publicationStatus(input: { pin: PinFacts | null; newest_contract_major: number | null; newest_corpus_version: number | null; submissions: readonly SubmissionFacts[] }): PublicationStatus {
	const { pin } = input;
	if (pin === null) return "unpublished";
	if (input.newest_contract_major !== null && pin.contract_major < input.newest_contract_major) return "contract-stale";
	const evidence = input.submissions.find((submission) => submission.table_version === pin.table_version && submission.digest_matches_pin);
	if (evidence === undefined) return "unverified-pin";
	if (evidence.latest_verdict === null) return "unevaluated";
	if (input.newest_corpus_version !== null && evidence.latest_verdict.corpus_version < input.newest_corpus_version) return "corpus-stale";
	return evidence.latest_verdict.outcome === "pass" ? "conformant" : "non-conformant";
}

export const isAllowedToRun = (status: PublicationStatus): boolean => status === "conformant";

export type ClaimDecision = { proceed: true; advisory?: { status: PublicationStatus } } | { proceed: false; status: PublicationStatus };

/** What the gate does with a status. Off and an unbound repository are handled before this; shadow never refuses. */
export function claimDecision(mode: Exclude<FsmMode, "off">, status: PublicationStatus): ClaimDecision {
	if (isAllowedToRun(status)) return { proceed: true };
	return mode === "enforce" ? { proceed: false, status } : { proceed: true, advisory: { status } };
}
