/** CF-SKILLS-04 refused drafts, 05 decline notices, 06 held miner writes. */
import { z } from "zod";
import { canonicalJson } from "../../../event.ts";
import { redact, scanSkillFiles } from "../../../redact.ts";
import { ProposeRefused } from "../../../skills/propose.ts";
import type { Surface } from "../../../types.ts";
import type { SkillDeclineNotice, SkillDeclineResponse, SkillHeldRuling, SkillHeldWrite, SkillRefusedDraft, SkillRepairAttempt } from "../../catalogue/skills.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import { DAY_MS, HOUR_MS, Library, type LibraryPort, messageOf, NONE, type None, Note, PrNumber, registryRows, sha256, SkillName, Slug, wrongLibrary } from "./shared.ts";

export const REFUSED = "CF-SKILLS-04";
export const DECLINE = "CF-SKILLS-05";
export const HELD = "CF-SKILLS-06";

/** A draft's files may not be larger than this; a bigger one stays with its proposer. */
const DRAFT_BYTES = 200_000;
const Files = z
	.record(z.string().min(1).max(200), z.string().max(DRAFT_BYTES))
	.refine((files) => Object.keys(files).length <= 100 && Buffer.byteLength(JSON.stringify(files)) <= DRAFT_BYTES, "the files are too large to hold");

/** `proposeSkill` as the surface itself would call it: the pull request, or the refusal. Other failures throw. */
async function propose(deps: FeatureDeps, surface: Surface, name: string, files: Record<string, string>, rationale: string): Promise<{ prNumber: number } | { refused: string }> {
	try {
		const result = await deps.substrate.proposeSkill({ name, files, rationale }, { surface, isOperator: false });
		if ((result.status === "opened" || result.status === "existing") && result.pr_number !== undefined) return { prNumber: result.pr_number };
		return { refused: `the proposal answered ${result.status}` };
	} catch (cause) {
		if (cause instanceof ProposeRefused) return { refused: redact(cause.message).slice(0, 300) };
		throw cause;
	}
}

// ── CF-SKILLS-04 ────────────────────────────────────────────────────────────

export const LEASE_MS = HOUR_MS;
export const REPAIR_ATTEMPTS = 3;
export const DRAFT_RETENTION_MS = 14 * DAY_MS;

export interface RefusedData extends SkillRefusedDraft {
	readonly error: string;
	readonly history: readonly SkillRepairAttempt[];
	readonly lease: { readonly session: string; readonly by: Surface; readonly until: string } | null;
	readonly prNumber: number | null;
}

interface Park {
	name: string;
	files: Record<string, string>;
	rules: string[];
	error: string;
}

const draftSha = (files: Readonly<Record<string, string>>): string => sha256(canonicalJson(files));

const refusedModule: FeatureModule = feature<RefusedData>({
	id: REFUSED,
	create: creation<RefusedData, Park>({
		role: "surface",
		input: z.strictObject({ name: SkillName, files: Files, rules: z.array(z.string().max(100)).max(50).default([]), error: z.string().max(500).default("") }),
		key: (input, actor) => `${actor.surface}|${input.name}|${draftSha(input.files)}`,
		data: ({ input, actor }) => ({
			name: input.name,
			surface: actor.surface,
			contentSha256: draftSha(input.files),
			files: scanSkillFiles(input.files).files,
			rules: input.rules,
			attempts: 0,
			error: input.error,
			history: [],
			lease: null,
			prNumber: null,
		}),
		event: "skills.refusal.parked",
	}),
	actions: {
		claim: action<RefusedData, { session: string }>({
			from: ["parked"],
			to: "claimed",
			role: "owner",
			input: z.strictObject({ session: Slug }),
			data: ({ record, input, actor, deps }) => ({ ...record.data, lease: { session: input.session, by: actor.surface, until: new Date(deps.now().getTime() + LEASE_MS).toISOString() } }),
		}),
		release_lease: action<RefusedData, None>({
			from: ["claimed"],
			to: "parked",
			role: "server",
			input: NONE,
			guard: ({ record, deps }) => (record.data.lease && Date.parse(record.data.lease.until) > deps.now().getTime() ? "the lease is live" : null),
			data: ({ record }) => ({ ...record.data, lease: null }),
		}),
		repair: action<RefusedData, { session: string; files: Record<string, string> }>({
			from: ["claimed"],
			to: "claimed",
			role: "owner",
			input: z.strictObject({ session: Slug, files: Files }),
			guard: ({ record, input, deps }) => {
				const lease = record.data.lease;
				if (lease?.session !== input.session || Date.parse(lease.until) <= deps.now().getTime()) return "another session holds this draft, or the lease has expired";
				return record.data.attempts >= REPAIR_ATTEMPTS ? "no attempts remain" : null;
			},
			data: async ({ record, input, actor, deps }) => {
				const outcome = await propose(deps, record.data.surface as Surface, record.data.name, input.files, `repair of a refused draft: ${record.data.error}`.slice(0, 500));
				const opened = "prNumber" in outcome;
				const attempt: SkillRepairAttempt = { previousSha256: record.data.contentSha256, contentSha256: draftSha(input.files), by: actor.surface, outcome: opened ? "opened" : "refused" };
				return {
					...record.data,
					contentSha256: attempt.contentSha256,
					files: scanSkillFiles(input.files).files,
					attempts: record.data.attempts + 1,
					history: [...record.data.history, attempt],
					error: opened ? "" : outcome.refused,
					prNumber: opened ? outcome.prNumber : null,
				};
			},
			effect: async ({ features, moved }) => {
				if (moved.data.prNumber !== null) await features.act(REFUSED, moved.key, "repaired");
				else if (moved.data.attempts >= REPAIR_ATTEMPTS) await features.act(REFUSED, moved.key, "exhaust");
			},
		}),
		repaired: action<RefusedData, None>({
			from: ["claimed"],
			to: "reproposed",
			role: "server",
			input: NONE,
			guard: ({ record }) => (record.data.prNumber === null ? "no pull request carries the repair" : null),
			data: ({ record }) => ({ ...record.data, lease: null }),
			event: "skills.refusal.repaired",
		}),
		exhaust: action<RefusedData, None>({
			from: ["claimed"],
			to: "abandoned",
			role: "server",
			input: NONE,
			guard: ({ record }) => (record.data.attempts >= REPAIR_ATTEMPTS ? null : "attempts remain"),
			event: "skills.refusal.abandoned",
		}),
		expire_retention: action<RefusedData, None>({
			from: ["parked"],
			to: "abandoned",
			role: "server",
			input: NONE,
			guard: ({ record, deps }) => (deps.now().getTime() - Date.parse(record.createdAt) < DRAFT_RETENTION_MS ? "the retention window has not passed" : null),
			event: "skills.refusal.abandoned",
		}),
		drop: action<RefusedData, None>({
			from: ["parked", "claimed"],
			to: "abandoned",
			role: "operator",
			input: NONE,
			event: "skills.refusal.abandoned",
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			for await (const record of walkRecords<RefusedData>(context, REFUSED, { state: ["parked", "claimed"] })) {
				if (record.data.prNumber !== null) await context.features.act(REFUSED, record.key, "repaired");
				else if (record.state === "claimed") await context.features.act(REFUSED, record.key, "release_lease");
				else await context.features.act(REFUSED, record.key, "expire_retention");
			}
		},
	},
});

// ── CF-SKILLS-05 ────────────────────────────────────────────────────────────

export const NOTICE_RETENTION_MS = 30 * DAY_MS;

export interface DeclineData extends SkillDeclineNotice {
	readonly response: SkillDeclineResponse | null;
}

function declineModule(library: LibraryPort): FeatureModule {
	const rowOf = async (deps: FeatureDeps, name: string, prNumber: number) => (await registryRows(deps)).find((row) => row.name === name && row.pr_number === prNumber);
	/** A decline, or a pull request closed without merging: what a notice is issued from. */
	const declined = async (deps: FeatureDeps, name: string, prNumber: number) => {
		const row = await rowOf(deps, name, prNumber);
		if (!row?.proposed_by) return null;
		if (row.state === "declined") return row;
		return row.state === "proposed" && (await library(deps).pr(prNumber)).state === "CLOSED" ? row : null;
	};
	const mine = ({ record, actor }: { record: { data: DeclineData }; actor: { surface: Surface; isOperator: boolean; isServer: boolean } }) =>
		actor.isOperator || (!actor.isServer && actor.surface === record.data.surface) ? null : "only the proposing surface or an operator reads and answers this notice";
	const laterRow = async (deps: FeatureDeps, data: DeclineData, prNumber: number) => {
		const row = await rowOf(deps, data.name, prNumber);
		return row && prNumber > data.prNumber && row.proposed_by === data.surface ? row : null;
	};
	const issue = async (context: ServerContext) => {
		const rows = await registryRows(context.deps).catch(() => null);
		for (const row of rows ?? []) {
			if (!row.proposed_by || (row.state !== "declined" && row.state !== "proposed")) continue;
			const key = `${context.deps.config.skills.repo}|${row.name}|${row.pr_number}`;
			if ((await context.features.get(DECLINE, key)) === null) await context.features.create(DECLINE, { library: context.deps.config.skills.repo, name: row.name, prNumber: row.pr_number });
		}
	};
	return feature<DeclineData>({
		id: DECLINE,
		read: (actor, record) => actor.isOperator || actor.surface === record.data.surface,
		create: creation<DeclineData, { library: string; name: string; prNumber: number }>({
			role: "server",
			input: z.strictObject({ library: Library, name: SkillName, prNumber: PrNumber }),
			key: (input) => `${input.library}|${input.name}|${input.prNumber}`,
			guard: async ({ deps, input }) => wrongLibrary(deps, input.library) ?? ((await declined(deps, input.name, input.prNumber)) ? null : "that proposal was not declined"),
			data: async ({ deps, input }) => {
				const row = await declined(deps, input.name, input.prNumber);
				if (!row?.proposed_by) throw new Error("the registry no longer shows the decline");
				return { name: row.name, prNumber: row.pr_number, surface: row.proposed_by, reason: row.reason, contentSha256: row.content_sha256, response: null };
			},
			event: "skills.decline.issued",
		}),
		actions: {
			see: action<DeclineData, None>({ from: ["issued"], to: "seen", role: "surface", input: NONE, guard: mine }),
			answer: action<DeclineData, SkillDeclineResponse>({
				from: ["seen"],
				to: "answered",
				role: "surface",
				input: z.strictObject({ kind: z.enum(["revised", "accepted", "disputed"]), revisedPr: PrNumber.nullable(), note: Note }),
				guard: async (context) => {
					const refusal = mine(context);
					if (refusal) return refusal;
					const { input, deps, record } = context;
					if (input.kind !== "revised") return input.revisedPr === null ? null : "only a revision cites a pull request";
					return input.revisedPr !== null && (await laterRow(deps, record.data, input.revisedPr)) ? null : "a revision cites a later pull request of this skill by the same surface";
				},
				data: ({ record, input }) => ({ ...record.data, response: input }),
				event: "skills.decline.answered",
			}),
			cite: action<DeclineData, { revisedPr: number }>({
				from: ["issued"],
				to: "answered",
				role: "server",
				input: z.strictObject({ revisedPr: PrNumber }),
				guard: async ({ deps, record, input }) => ((await laterRow(deps, record.data, input.revisedPr)) ? null : "that is not a later proposal of this skill by the same surface"),
				data: ({ record, input }) => ({ ...record.data, response: { kind: "revised", revisedPr: input.revisedPr, note: "a later proposal of the same skill" } }),
				event: "skills.decline.answered",
			}),
			expire: action<DeclineData, None>({
				from: ["issued", "seen"],
				to: "expired",
				role: "server",
				input: NONE,
				guard: ({ record, deps }) => (deps.now().getTime() - Date.parse(record.createdAt) < NOTICE_RETENTION_MS ? "the retention window has not passed" : null),
			}),
		},
		queries: {
			notices: query<None>({
				role: "surface",
				input: NONE,
				run: async (context) => {
					const found = [];
					for await (const record of walkRecords<DeclineData>(context, DECLINE, { state: ["issued", "seen"] })) {
						if (record.data.surface === context.actor.surface || context.actor.isOperator) found.push({ key: record.key, state: record.state, ...record.data });
					}
					return found;
				},
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === "skill.decline",
			handle: (_event, context) => issue(context),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				await issue(context);
				const rows = await registryRows(context.deps).catch(() => []);
				for await (const record of walkRecords<DeclineData>(context, DECLINE, { state: ["issued", "seen"] })) {
					if ((await context.features.act(DECLINE, record.key, "expire")).ok || record.state !== "issued") continue;
					const later = rows.find((row) => row.name === record.data.name && row.pr_number > record.data.prNumber && row.proposed_by === record.data.surface);
					if (later) await context.features.act(DECLINE, record.key, "cite", { revisedPr: later.pr_number });
				}
			},
		},
	});
}

// ── CF-SKILLS-06 ────────────────────────────────────────────────────────────

export interface HeldData extends SkillHeldWrite {
	readonly ruling: SkillHeldRuling | null;
	readonly error: string | null;
}

interface Hold {
	name: string;
	recordIds: string[];
	reason: string;
	files: Record<string, string>;
}

const BRIDGE: Surface = "hermes";
const isBridge = (surface: Surface): boolean => surface === BRIDGE;

/** Proposes an approved hold. A transport failure leaves it approved for the sweep. */
async function submit(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<HeldData>(HELD, key);
	if (record?.state !== "approved") return;
	let outcome: Awaited<ReturnType<typeof propose>>;
	try {
		outcome = await propose(context.deps, BRIDGE, record.data.name, record.data.files as Record<string, string>, `held miner write approved by ${record.data.ruling?.decidedBy}`);
	} catch (cause) {
		process.stderr.write(`[substrate] held skill write ${record.data.name} stays approved: ${redact(messageOf(cause))}\n`);
		return;
	}
	if ("prNumber" in outcome) await context.features.act(HELD, key, "proposed", { prNumber: outcome.prNumber });
	else await context.features.act(HELD, key, "refused", { error: outcome.refused });
}

const heldModule: FeatureModule = feature<HeldData>({
	id: HELD,
	create: creation<HeldData, Hold>({
		role: "surface",
		input: z.strictObject({ name: SkillName, recordIds: z.array(Slug).min(1).max(100), reason: Note, files: Files }),
		key: (input, actor) => `${actor.surface}|${input.name}|${sha256([...input.recordIds].sort().join(","))}`,
		guard: ({ actor }) => (isBridge(actor.surface) ? null : "only the hermes bridge reports holds"),
		data: ({ input, actor, deps }) => ({
			name: input.name,
			recordIds: [...input.recordIds].sort(),
			surface: actor.surface,
			reason: input.reason,
			files: scanSkillFiles(input.files).files,
			heldAt: deps.now().toISOString(),
			ruling: null,
			error: null,
		}),
		event: "skills.hold.reported",
	}),
	actions: {
		approve: action<HeldData, None>({
			from: ["held"],
			to: "approved",
			role: "operator",
			input: NONE,
			guard: ({ record }) => (record.data.files["SKILL.md"] === undefined ? "the held files carry no SKILL.md, so there is nothing to propose" : null),
			data: ({ record, actor }) => ({ ...record.data, error: null, ruling: { decision: "propose", decidedBy: actor.surface, prNumber: null } }),
			effect: (context) => submit(context, context.record.key),
			event: "skills.hold.ruled",
		}),
		discard: action<HeldData, None>({
			from: ["held"],
			to: "discarded",
			role: "operator",
			input: NONE,
			data: ({ record, actor }) => ({ ...record.data, ruling: { decision: "discard", decidedBy: actor.surface, prNumber: null } }),
			event: "skills.hold.ruled",
		}),
		gone: action<HeldData, None>({
			from: ["held", "approved"],
			to: "discarded",
			role: "owner",
			input: NONE,
			guard: ({ actor }) => (isBridge(actor.surface) ? null : "only the bridge knows its records are gone"),
		}),
		proposed: action<HeldData, { prNumber: number }>({
			from: ["approved"],
			to: "proposed",
			role: "server",
			input: z.strictObject({ prNumber: PrNumber }),
			data: ({ record, input }) => ({ ...record.data, ruling: record.data.ruling && { ...record.data.ruling, prNumber: input.prNumber } }),
		}),
		refused: action<HeldData, { error: string }>({
			from: ["approved"],
			to: "held",
			role: "server",
			input: z.strictObject({ error: z.string().max(500) }),
			data: ({ record, input }) => ({ ...record.data, error: input.error, ruling: null }),
		}),
	},
	queries: {
		/** What the bridge acts on: the record ids each of its holds covers, and where the hold stands. */
		rulings: query<None>({
			role: "surface",
			input: NONE,
			run: async (context) => {
				const found: { key: string; state: string; recordIds: readonly string[] }[] = [];
				if (!isBridge(context.actor.surface) && !context.actor.isOperator) return found;
				for await (const record of walkRecords<HeldData>(context, HELD)) found.push({ key: record.key, state: record.state, recordIds: record.data.recordIds });
				return found;
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			for await (const record of walkRecords(context, HELD, { state: "approved" })) await submit(context, record.key);
		},
	},
});

export function intakeModules(library: LibraryPort): readonly FeatureModule[] {
	return [refusedModule, declineModule(library), heldModule];
}
