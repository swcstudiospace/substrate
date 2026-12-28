/** CF-CORE-06 roadmap number reservation, CF-CORE-07 record freshness reconciliation and CF-CORE-08 capture triage. */
import { z } from "zod";
import { parseRoadmapPart, parseStatePart } from "../../../planning/position.ts";
import type { IsoTime, RoadmapReservation, RecordDrift, Seed, Sha256, StatusClaim } from "../../catalogue/core.ts";
import { action, creation, feature, query, type Actor, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, allRecords, Empty, Id, past, RepoName, sha256Sync, Sha256Hex, Short, SurfaceName, Text } from "./shared.ts";
import { gitRepoSource, type RepoSourceFactory } from "./repo.ts";

const ROADMAP = "CF-CORE-06";
const DRIFT = "CF-CORE-07";
const SEEDS = "CF-CORE-08";
const ROADMAP_PATH = ".planning/ROADMAP.md";
const STATE_PATH = ".planning/STATE.md";
const PHASES_DIR = ".planning/phases";

const normal = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, " ");

// --- CF-CORE-06 ---

export interface ReservationData extends Pick<RoadmapReservation, "project" | "phaseNumber" | "title"> {
	readonly holder: { readonly surface: string; readonly sessionId: string };
	readonly expiresAt: IsoTime;
	readonly commit?: string;
	readonly conflictTitle?: string;
}

interface BaseRoadmap {
	readonly commit: string;
	/** Phase number to title, from the list, the sections and the progress table. */
	readonly titles: Map<number, string>;
}

async function baseRoadmap(source: RepoSourceFactory, context: ServerContext, project: string): Promise<BaseRoadmap | null> {
	const repo = source(context.deps);
	const commit = await repo.baseHead(project);
	const text = commit === null ? null : await repo.read(project, commit, ROADMAP_PATH);
	if (commit === null || text === null) return null;
	const parsed = parseRoadmapPart(text);
	if (!parsed.ok) return null;
	const titles = new Map<number, string>();
	for (const entry of [...parsed.part.rows, ...parsed.part.phases]) titles.set(Number(entry.number), entry.name ?? "");
	return { commit, titles };
}

const NO_ROADMAP = "the base branch roadmap cannot be read; use the local roadmap and mark the number unreserved";

const ReservationInput = z.strictObject({
	repo: RepoName,
	phaseNumber: z.number().int().min(1).max(100_000),
	title: Short,
	sessionId: Id,
	/** Server only: the surface the number is held for. */
	holderSurface: SurfaceName.optional(),
	ttlSeconds: z.number().int().min(60).max(30 * 86_400).default(7 * 86_400),
});
type ReservationInput = z.infer<typeof ReservationInput>;

const holds = (data: ReservationData, surface: string, sessionId: string): boolean => data.holder.surface === surface && data.holder.sessionId === sessionId;

function reservationModule(source: RepoSourceFactory): FeatureModule {
	const reservations = (context: ServerContext, project: string) => allRecords<ReservationData>(context, ROADMAP, { keyPrefix: `${project}|` });
	/** The base roadmap's entry for this reservation's number, or a refusal. */
	const onBase = async (context: ServerContext & { record: FeatureRecord<ReservationData> }): Promise<{ error: string } | { title: string | undefined; commit: string }> => {
		const base = await baseRoadmap(source, context, context.record.data.project);
		return base === null ? { error: NO_ROADMAP } : { title: base.titles.get(context.record.data.phaseNumber), commit: base.commit };
	};
	return feature<ReservationData>({
		id: ROADMAP,
		// A claim of a number: a create of one another surface holds is refused, not replayed.
		read: (actor, record) => actor.isOperator || actor.surface === record.data.holder.surface,
		create: creation<ReservationData, ReservationInput>({
			role: "surface",
			input: ReservationInput,
			key: (input) => `${input.repo}|${input.phaseNumber}`,
			repo: (input) => input.repo,
			async guard(context) {
				const { input, actor } = context;
				if (actor.isServer) return null;
				if (input.holderSurface !== undefined) return "only the server reserves a number for another surface";
				const found = await nextNumber(source, context, actor.surface, input);
				if (found === null) return NO_ROADMAP;
				return found.phaseNumber === input.phaseNumber ? null : `ask \`next\`: the number for this phase is ${found.phaseNumber}`;
			},
			data: ({ input, actor, deps }) => ({
				project: input.repo,
				phaseNumber: input.phaseNumber,
				title: input.title,
				holder: { surface: input.holderSurface ?? actor.surface, sessionId: input.sessionId },
				expiresAt: addSeconds(deps.now(), input.ttlSeconds),
			}),
			/** A new number for a conflicted title releases the old one. */
			async effect(context) {
				for (const record of await reservations(context, context.record.data.project)) {
					if (record.state === "conflicted") await context.features.act(ROADMAP, record.key, "supersede", {});
				}
			},
			event: "core.roadmap.reserved",
		}),
		actions: {
			commit: action<ReservationData, Record<string, never>>({
				from: ["reserved"],
				to: "committed",
				role: "surface",
				input: Empty,
				async guard(context) {
					const base = await onBase(context);
					if ("error" in base) return base.error;
					if (base.title === undefined) return "the base branch roadmap does not contain this number";
					return normal(base.title) === normal(context.record.data.title) ? null : "the base branch holds this number under another title";
				},
				async data(context) {
					const base = await onBase(context);
					return { ...context.record.data, ...("commit" in base ? { commit: base.commit } : {}) };
				},
			}),
			conflict: action<ReservationData, Record<string, never>>({
				from: ["reserved"],
				to: "conflicted",
				role: "surface",
				input: Empty,
				event: "core.roadmap.conflict",
				async guard(context) {
					const base = await onBase(context);
					if ("error" in base) return base.error;
					return base.title !== undefined && normal(base.title) !== normal(context.record.data.title) ? null : "the base branch does not hold this number under another title";
				},
				async data(context) {
					const base = await onBase(context);
					return { ...context.record.data, ...("title" in base && base.title !== undefined ? { conflictTitle: base.title } : {}) };
				},
			}),
			release: action<ReservationData, { sessionId?: string | undefined }>({
				from: ["reserved"],
				to: "released",
				role: "surface",
				input: z.strictObject({ sessionId: Id.optional() }),
				guard(context) {
					const { record, actor, input } = context;
					if (actor.isServer) return past(context, record.data.expiresAt) ? null : "the reservation has not expired";
					return actor.isOperator || holds(record.data, actor.surface, input.sessionId ?? "") ? null : "only the holder releases a reservation";
				},
			}),
			supersede: action<ReservationData, Record<string, never>>({
				from: ["conflicted"],
				to: "released",
				role: "surface",
				input: Empty,
				async guard(context) {
					const { data } = context.record;
					const replacement = (await reservations(context, data.project)).find(
						(other) => (other.state === "reserved" || other.state === "committed") && other.data.phaseNumber > data.phaseNumber && holds(other.data, data.holder.surface, data.holder.sessionId) && normal(other.data.title) === normal(data.title),
					);
					return replacement === undefined ? "no new number has been reserved for this phase" : null;
				},
			}),
		},
		queries: {
			next: query<{ repo: string; title: string; sessionId: string }>({
				role: "surface",
				input: z.strictObject({ repo: RepoName, title: Short, sessionId: Id }),
				async run(context) {
					const found = await nextNumber(source, context, context.actor.surface, context.input);
					return found === null ? { available: false, reason: NO_ROADMAP } : { available: true, ...found };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			async run(context) {
				for (const record of await allRecords<ReservationData>(context, ROADMAP, { state: ["reserved", "conflicted"] })) {
					if (record.state === "conflicted") await context.features.act(ROADMAP, record.key, "supersede", {});
					else if (!(await context.features.act(ROADMAP, record.key, "commit", {})).ok && !(await context.features.act(ROADMAP, record.key, "conflict", {})).ok) {
						await context.features.act(ROADMAP, record.key, "release", {});
					}
				}
			},
		},
	});
}

/** The number this session already holds for the title, else the next one nobody holds; null without a roadmap. Writes nothing. */
async function nextNumber(
	source: RepoSourceFactory,
	context: ServerContext,
	surface: string,
	input: { repo: string; title: string; sessionId: string },
): Promise<{ phaseNumber: number; held: boolean } | null> {
	const base = await baseRoadmap(source, context, input.repo);
	if (base === null) return null;
	const reserved = await allRecords<ReservationData>(context, ROADMAP, { keyPrefix: `${input.repo}|` });
	const mine = reserved.find((record) => (record.state === "reserved" || record.state === "committed") && holds(record.data, surface, input.sessionId) && normal(record.data.title) === normal(input.title));
	if (mine !== undefined) return { phaseNumber: mine.data.phaseNumber, held: true };
	return { phaseNumber: Math.floor(Math.max(0, ...base.titles.keys(), ...reserved.map((record) => record.data.phaseNumber))) + 1, held: false };
}

// --- CF-CORE-07 ---

export interface DriftData extends Pick<RecordDrift, "project" | "phase" | "claims"> {
	readonly claimsDigest: string;
	readonly fields: readonly string[];
	readonly patch?: string;
	readonly proposedDigest?: string;
	readonly acceptedDigest?: string;
	readonly by?: string;
	readonly why?: string;
}

const COMPLETE = /^(passed|complete|completed|shipped|done|verified)/i;
const INCOMPLETE = /(human_needed|gaps_found|failed|pending|planned|planning|executing|in progress|not started|blocked|discuss|verification|incomplete)/i;

const verdictOf = (status: string): boolean | null => (COMPLETE.test(status.trim()) ? true : INCOMPLETE.test(status) ? false : null);

const disagreement = (claims: readonly StatusClaim[]): boolean => {
	const verdicts = new Set(claims.map((claim) => verdictOf(claim.status)).filter((verdict) => verdict !== null));
	return verdicts.size > 1;
};

const digestOf = (claims: readonly StatusClaim[]): string => sha256Sync(JSON.stringify(claims.map((claim) => [claim.source, claim.status]).sort()));

/** What the base branch's records say about one phase; null when they cannot be read. */
async function readClaims(source: RepoSourceFactory, context: ServerContext, project: string, phase: number): Promise<StatusClaim[] | null> {
	const repo = source(context.deps);
	const head = await repo.baseHead(project);
	if (head === null) return null;
	const [roadmap, state, files] = await Promise.all([repo.read(project, head, ROADMAP_PATH), repo.read(project, head, STATE_PATH), repo.list(project, head, PHASES_DIR)]);
	if (roadmap === null || files === null) return null;
	const claims: StatusClaim[] = [];
	const claim = async (sourceName: string, status: string | null, path: string): Promise<void> => {
		if (status === null || status === "") return;
		claims.push({ source: sourceName, status, observedAt: ((await repo.committedAt(project, head, path)) ?? context.deps.now().toISOString()) as IsoTime });
	};
	const parsed = parseRoadmapPart(roadmap);
	if (!parsed.ok) return null;
	const entry = parsed.part.phases.find((item) => Number(item.number) === phase);
	const row = parsed.part.rows.find((item) => Number(item.number) === phase);
	await claim("roadmap", entry?.status ?? (entry?.checked === true ? "complete" : entry?.checked === false ? "not started" : (row?.status ?? null)), ROADMAP_PATH);
	if (state !== null) {
		const current = parseStatePart(state);
		if (current.ok && current.part.phase !== null && Number(current.part.phase.number) === phase) await claim("state", current.part.status, STATE_PATH);
	}
	const verification = files.find((path) => path.endsWith("-VERIFICATION.md") && Number(/\/0*(\d+)[^/]*-VERIFICATION\.md$/.exec(path)?.[1]) === phase);
	if (verification !== undefined) {
		const text = await repo.read(project, head, verification);
		await claim("verification", /^status:\s*(\S+)/m.exec(text ?? "")?.[1] ?? null, verification);
	}
	return claims;
}

const UNVERIFIED = "the records cannot be read, so the status is unverified";
const Disputed = z.strictObject({ repo: RepoName, phase: z.number().int().min(1).max(100_000) });

/** `claimsDigest` is what `check` answered: the record is opened only while the records still say that. */
const DriftInput = z.strictObject({ repo: RepoName, phase: z.number().int().min(1).max(100_000), claimsDigest: Sha256Hex });
type DriftInput = z.infer<typeof DriftInput>;

function driftModule(source: RepoSourceFactory): FeatureModule {
	const current = (context: ServerContext & { record: FeatureRecord<DriftData> }) => readClaims(source, context, context.record.data.project, Number(context.record.data.phase));
	const latestOf = async (context: ServerContext, repo: string, phase: number) => (await context.features.list<DriftData>(DRIFT, { keyPrefix: `${repo}|${phase}|`, limit: 1 }))[0];
	return feature<DriftData>({
		id: DRIFT,
		read: "surface",
		create: creation<DriftData, DriftInput>({
			role: "surface",
			input: DriftInput,
			key: (input) => `${input.repo}|${input.phase}|${input.claimsDigest}`,
			repo: (input) => input.repo,
			async guard(context) {
				const claims = await readClaims(source, context, context.input.repo, context.input.phase);
				if (claims === null) return UNVERIFIED;
				return digestOf(claims) === context.input.claimsDigest ? null : "the records changed since they were checked; check again";
			},
			async data(context) {
				const claims = (await readClaims(source, context, context.input.repo, context.input.phase)) ?? [];
				return { project: context.input.repo, phase: String(context.input.phase), claims, claimsDigest: context.input.claimsDigest, fields: [] };
			},
			async effect(context) {
				await context.features.act(DRIFT, context.record.key, "diverge", {});
			},
		}),
		actions: {
			diverge: action<DriftData, Record<string, never>>({
				from: ["consistent", "resolved"],
				to: "divergent",
				role: "surface",
				input: Empty,
				event: "core.records.divergent",
				async guard(context) {
					const claims = await current(context);
					if (claims === null) return UNVERIFIED;
					if (!disagreement(claims)) return "the records agree";
					return context.record.data.acceptedDigest === digestOf(claims) ? "the accepted patch has not been followed by a new edit" : null;
				},
				async data(context) {
					const claims = (await current(context)) ?? context.record.data.claims;
					const { patch: _p, proposedDigest: _d, by: _b, why: _w, ...rest } = context.record.data;
					return { ...rest, claims, claimsDigest: digestOf(claims), fields: claims.map((claim) => claim.source) };
				},
			}),
			propose: action<DriftData, Record<string, never>>({
				from: ["divergent"],
				to: "proposed",
				role: "surface",
				input: Empty,
				async guard(context) {
					const claims = await current(context);
					if (claims === null) return UNVERIFIED;
					return claims.some((claim) => claim.source === "verification" && verdictOf(claim.status) !== null) ? null : "no record is backed by verification evidence";
				},
				async data(context) {
					const claims = (await current(context)) ?? context.record.data.claims;
					const evidence = claims.filter((claim) => claim.source === "verification").sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0];
					const others = claims.filter((claim) => claim.source !== evidence?.source && verdictOf(claim.status) !== verdictOf(evidence?.status ?? "")).map((claim) => claim.source);
					return { ...context.record.data, claims, patch: `set ${others.join(" and ")} to ${evidence?.status}`, proposedDigest: digestOf(claims) };
				},
			}),
			accept: action<DriftData, Record<string, never>>({
				from: ["proposed"],
				to: "resolved",
				role: "operator",
				input: Empty,
				event: "core.records.resolved",
				async guard(context) {
					const claims = await current(context);
					if (claims === null) return UNVERIFIED;
					return digestOf(claims) === context.record.data.proposedDigest ? null : "the patch is stale: the records changed after it was proposed";
				},
				data: ({ record, actor }) => ({ ...record.data, by: actor.surface, ...(record.data.proposedDigest === undefined ? {} : { acceptedDigest: record.data.proposedDigest }) }),
			}),
			waive: action<DriftData, { why: string }>({
				from: ["proposed"],
				to: "waived",
				role: "operator",
				input: z.strictObject({ why: Short }),
				data: ({ record, actor, input }) => ({ ...record.data, by: actor.surface, why: input.why }),
			}),
		},
		queries: {
			check: query<z.infer<typeof Disputed>>({
				role: "surface",
				input: Disputed,
				async run(context) {
					const { repo, phase } = context.input;
					const claims = await readClaims(source, context, repo, phase);
					if (claims === null) return { status: "unverified", reason: UNVERIFIED };
					const claimsDigest = digestOf(claims);
					const latest = await latestOf(context, repo, phase);
					const current = latest !== undefined && latest.data.claimsDigest === claimsDigest;
					const status = current ? latest.state : disagreement(claims) ? "divergent" : "consistent";
					return { status, claims, claimsDigest, ...(latest === undefined ? {} : { key: latest.key }) };
				},
			}),
			"may-advance": query<z.infer<typeof Disputed>>({
				role: "surface",
				input: Disputed,
				async run(context) {
					const { repo, phase } = context.input;
					const claims = await readClaims(source, context, repo, phase);
					if (claims === null) return { advance: false, status: "unverified", reason: UNVERIFIED };
					const latest = await latestOf(context, repo, phase);
					if (latest?.state === "divergent" || latest?.state === "proposed") return { advance: false, status: latest.state };
					const settled = latest !== undefined && (latest.state === "waived" || latest.state === "resolved") && latest.data.claimsDigest === digestOf(claims);
					return disagreement(claims) && !settled ? { advance: false, status: "divergent" } : { advance: true, status: latest?.state ?? "consistent" };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			async run(context) {
				for (const record of await allRecords<DriftData>(context, DRIFT, { state: ["consistent", "resolved"] })) await context.features.act(DRIFT, record.key, "diverge", {});
			},
		},
	});
}

// --- CF-CORE-08 ---

export interface SeedData extends Pick<Seed, "project" | "textDigest" | "kind"> {
	readonly text: string;
	/** Digest of the text with case and spacing ignored: what "an equal digest" compares. */
	readonly sameAs: string;
	readonly claimedBy?: string;
	readonly until?: IsoTime;
	readonly planRef?: string;
	readonly why?: string;
	readonly of?: string;
}

const SeedInput = z.strictObject({ repo: RepoName, text: Text, kind: z.enum(["note", "backlog", "seed"]).default("note") });
type SeedInput = z.infer<typeof SeedInput>;

async function earlierTwin(context: ServerContext, record: FeatureRecord<SeedData>): Promise<FeatureRecord<SeedData> | undefined> {
	const all = await allRecords<SeedData>(context, SEEDS, { keyPrefix: `${record.data.project}|` });
	const first = (other: FeatureRecord<SeedData>): boolean => other.createdAt < record.createdAt || (other.createdAt === record.createdAt && (other.state !== "captured" || other.key < record.key));
	return all.find((other) => other.key !== record.key && other.state !== "duplicate" && other.data.sameAs === record.data.sameAs && first(other));
}

const claimant = (record: FeatureRecord<SeedData>, actor: Actor): string | null => (record.data.claimedBy === actor.surface || actor.isOperator ? null : "only the triager holding the claim may close it");

const seeds = feature<SeedData>({
	id: SEEDS,
	read: "surface",
	create: creation<SeedData, SeedInput>({
		role: "surface",
		input: SeedInput,
		key: (input) => `${input.repo}|${sha256Sync(input.text)}`,
		repo: (input) => input.repo,
		data: ({ input }) => ({ project: input.repo, textDigest: sha256Sync(input.text) as Sha256, kind: input.kind, text: input.text, sameAs: sha256Sync(normal(input.text)) }),
		async effect(context) {
			if ((await earlierTwin(context, context.record)) !== undefined) await context.features.act(SEEDS, context.record.key, "duplicate", {});
		},
		event: "core.seed.captured",
	}),
	actions: {
		claim: action<SeedData, { ttlSeconds: number }>({
			from: ["captured"],
			to: "claimed",
			role: "surface",
			input: z.strictObject({ ttlSeconds: z.number().int().min(60).max(7 * 86_400).default(3600) }),
			data: (context) => ({ ...context.record.data, claimedBy: context.actor.surface, until: addSeconds(context.deps.now(), context.input.ttlSeconds) }),
		}),
		promote: action<SeedData, { planRef: string }>({
			from: ["claimed"],
			to: "promoted",
			role: "operator",
			input: z.strictObject({ planRef: Short }),
			data: ({ record, input }) => ({ ...record.data, planRef: input.planRef }),
			event: "core.seed.promoted",
		}),
		dismiss: action<SeedData, { why: string }>({
			from: ["claimed"],
			to: "dismissed",
			role: "surface",
			input: z.strictObject({ why: Short }),
			guard: ({ record, actor }) => claimant(record, actor),
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
		}),
		expire: action<SeedData, Record<string, never>>({
			from: ["claimed"],
			to: "captured",
			role: "server",
			input: Empty,
			guard: (context) => (context.record.data.until !== undefined && past(context, context.record.data.until) ? null : "the claim has not expired"),
			data({ record }) {
				const { claimedBy: _c, until: _u, ...rest } = record.data;
				return rest;
			},
		}),
		duplicate: action<SeedData, Record<string, never>>({
			from: ["captured"],
			to: "duplicate",
			role: "surface",
			input: Empty,
			guard: async (context) => ((await earlierTwin(context, context.record)) === undefined ? "no earlier seed has an equal digest" : null),
			async data(context) {
				const twin = await earlierTwin(context, context.record);
				return { ...context.record.data, ...(twin === undefined ? {} : { of: twin.key }) };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await allRecords<SeedData>(context, SEEDS, { state: "claimed" })) await context.features.act(SEEDS, record.key, "expire", {});
		},
	},
});

export function planningModules(source: RepoSourceFactory = gitRepoSource()): readonly FeatureModule[] {
	return [reservationModule(source), driftModule(source), seeds];
}
