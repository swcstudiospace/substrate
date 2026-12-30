/** CF-CORPUS-06 planning digest obligations and CF-CORPUS-07 documentation gap tracking with verified closure. */
import { DIGEST_PATH } from "@substrate/corpus";
import { z } from "zod";
import type { ManifestRow } from "../../../corpus/store.ts";
import type { CorpusDocGap, CorpusGapResolution } from "../../catalogue/corpus.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { addSeconds, Empty, past, RepoName } from "../core/shared.ts";
import { activeRow, docKey, hostOf, NO_CORPUS, operatorOnly, Path, short, type CorpusHost } from "./host.ts";

export const DIGEST = "CF-CORPUS-06";
export const GAP = "CF-CORPUS-07";

const ROWS = 100_000;
const CLAIM_SECONDS = 1800;
export const DIGEST_DEADLINE_SECONDS = 86_400;

export interface DigestData {
	readonly repo: string;
	readonly sourceSha256: readonly string[];
	readonly manifestSeq: number;
	readonly digestSeq: number | null;
	readonly owedSince: string;
	readonly claimant?: string;
	readonly leaseUntil?: string;
	/** The key of an older obligation of the repository that was claimed when this one opened. */
	readonly olderClaim?: string | undefined;
	/** The digest row that closed this obligation while it was claimed: it was built from this obligation's checkout. */
	readonly claimedSeq?: number | undefined;
}

const DigestInput = z.strictObject({
	repo: RepoName,
	sourceSha256: z.array(z.string().max(64)).max(64),
	manifestSeq: z.number().int().min(0),
	digestSeq: z.number().int().min(0).nullable(),
	olderClaim: z.string().max(256).optional(),
});
type DigestInput = z.infer<typeof DigestInput>;

export const digestKey = (repo: string, manifestSeq: number): string => `${short(repo)}|${String(manifestSeq).padStart(12, "0")}`;

async function digestSeqOf(host: CorpusHost, repo: string): Promise<number | null> {
	return (await activeRow(host, repo, DIGEST_PATH))?.manifestSeq ?? null;
}

const digest = feature<DigestData>({
	id: DIGEST,
	read: "surface",
	create: creation<DigestData, DigestInput>({
		role: "server",
		input: DigestInput,
		key: (input) => digestKey(input.repo, input.manifestSeq),
		repo: (input) => input.repo,
		data: ({ input, deps }) => ({ ...input, owedSince: deps.now().toISOString() }),
	}),
	actions: {
		owe: action<DigestData, Record<string, never>>({
			from: ["current"],
			to: "owed",
			role: "server",
			input: Empty,
			guard: ({ record }) => (record.data.digestSeq === null || record.data.manifestSeq > record.data.digestSeq ? null : "the digest is newer than the planning rows"),
			event: "corpus.digest.owed",
		}),
		claim: action<DigestData, { claimant: string }>({
			from: ["owed", "overdue"],
			to: "building",
			role: "surface",
			input: z.strictObject({ claimant: z.string().min(1).max(128) }),
			lock: ({ record }) => `corpus.digest.${record.key}`,
			data: (context) => ({ ...context.record.data, claimant: context.input.claimant, leaseUntil: addSeconds(context.deps.now(), CLAIM_SECONDS) }),
		}),
		close: action<DigestData, Record<string, never>>({
			from: ["building", "owed", "overdue"],
			to: "current",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, manifestSeq, olderClaim } = context.record.data;
				const seq = await digestSeqOf(host, repo);
				if (seq === null || seq <= manifestSeq) return "no digest newer than the planning rows";
				if (olderClaim === undefined) return null;
				const older = await context.features.get<DigestData>(DIGEST, olderClaim);
				// A digest that lands while an older checkout holds a claim is that claim's build, however late it is posted.
				const olderBuild = older !== null && (older.data.claimedSeq === seq || (older.state === "building" && context.record.state !== "building"));
				return olderBuild ? "the digest was built from an older checkout" : null;
			},
			async data(context) {
				const host = hostOf(context);
				if (host === null || context.record.state !== "building") return context.record.data;
				return { ...context.record.data, claimedSeq: (await digestSeqOf(host, context.record.data.repo)) ?? undefined };
			},
			event: "corpus.digest.refreshed",
		}),
		lapse: action<DigestData, Record<string, never>>({
			from: ["building"],
			to: "owed",
			role: "server",
			input: Empty,
			guard: (context) => (context.record.data.leaseUntil !== undefined && past(context, context.record.data.leaseUntil) ? null : "the claim lease is live"),
		}),
		expire: action<DigestData, Record<string, never>>({
			from: ["owed"],
			to: "overdue",
			role: "server",
			input: Empty,
			guard: (context) => (past(context, addSeconds(new Date(context.record.data.owedSince), DIGEST_DEADLINE_SECONDS)) ? null : "the deadline has not passed"),
			event: "corpus.digest.overdue",
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			const host = hostOf(context);
			if (host === null) throw new Error(NO_CORPUS);
			const planning = new Map<string, ManifestRow[]>();
			const digests = new Map<string, number>();
			for (const row of (await host.store.activeRows(ROWS)).rows) {
				if (row.path === DIGEST_PATH) digests.set(row.repo, row.manifestSeq);
				else if (row.kind === "planning-state" || row.kind === "planning-roadmap") {
					const rows = planning.get(row.repo);
					if (rows === undefined) planning.set(row.repo, [row]);
					else rows.push(row);
				}
			}
			for (const [repo, rows] of planning) {
				const manifestSeq = Math.max(...rows.map((row) => row.manifestSeq));
				const digestSeq = digests.get(repo) ?? null;
				if (digestSeq !== null && digestSeq > manifestSeq) continue;
				const known = await context.features.get<DigestData>(DIGEST, digestKey(repo, manifestSeq));
				if (known === null) {
					const [claimed] = await context.features.list(DIGEST, { keyPrefix: `${short(repo)}|`, state: "building", limit: 1 });
					await context.features.create(DIGEST, { repo, sourceSha256: rows.map((row) => row.sha256).sort().slice(0, 64), manifestSeq, digestSeq, olderClaim: claimed?.key });
				}
				if (known === null || known.state === "current") await context.features.act(DIGEST, digestKey(repo, manifestSeq), "owe", {});
			}
			for await (const record of walkRecords<DigestData>(context, DIGEST, { state: ["building", "owed", "overdue"] })) {
				// A digest may land without a claim.
				if ((await context.features.act(DIGEST, record.key, "close", {})).ok || record.state === "overdue") continue;
				await context.features.act(DIGEST, record.key, record.state === "owed" ? "expire" : "lapse", {});
			}
		},
	},
});

export interface GapData extends CorpusDocGap {
	readonly claimant?: string;
	readonly leaseUntil?: string;
	readonly document?: Pick<CorpusGapResolution, "repo" | "path">;
	readonly resolution?: Pick<CorpusGapResolution, "verifiedScore" | "verifiedAt">;
}

const GapInput = z.strictObject({
	queryHash: z.string().min(1).max(128),
	queryText: z.string().max(400).nullable(),
	searches: z.number().int().min(0),
	best: z.number().nullable(),
	lastSeenAt: z.string().max(40),
});
type GapInput = z.infer<typeof GapInput>;

/** The score the verification search gives the claimed document, or null when the plane does not answer. */
async function searchScore(context: ServerContext, data: GapData): Promise<{ score: number | null } | null> {
	const host = hostOf(context);
	if (host === null || data.queryText === null || data.document === undefined) return null;
	const cited = await host.search(data.queryText);
	if (cited === null) return null;
	const wanted = docKey(data.document.repo, data.document.path);
	return { score: cited.find((citation) => citation.key === wanted)?.score ?? null };
}

/** Searches once and closes the gap or hands it back to the claimant. A plane that does not answer moves nothing. */
async function verify(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<GapData>(GAP, key);
	const host = hostOf(context);
	if (record?.state !== "verifying" || host === null) return;
	const found = await searchScore(context, record.data);
	if (found === null) return;
	if (found.score !== null && found.score >= host.retrievals.gapScore()) await context.features.act(GAP, key, "close", { score: found.score });
	else await context.features.act(GAP, key, "miss", {});
}

const gap = feature<GapData>({
	id: GAP,
	read: "surface",
	create: creation<GapData, GapInput>({
		role: "server",
		input: GapInput,
		key: (input) => input.queryHash,
		data: ({ input }) => input,
		event: "corpus.gap.opened",
	}),
	actions: {
		claim: action<GapData, { claimant: string }>({
			from: ["open"],
			to: "claimed",
			role: "surface",
			input: z.strictObject({ claimant: z.string().min(1).max(128) }),
			data: (context) => ({ ...context.record.data, claimant: context.actor.surface, leaseUntil: addSeconds(context.deps.now(), DIGEST_DEADLINE_SECONDS) }),
		}),
		lapse: action<GapData, Record<string, never>>({
			from: ["claimed"],
			to: "open",
			role: "server",
			input: Empty,
			guard: (context) => (context.record.data.leaseUntil !== undefined && past(context, context.record.data.leaseUntil) ? null : "the claim lease is live"),
		}),
		submit: action<GapData, { repo: string; path: string }>({
			from: ["claimed"],
			to: "verifying",
			role: "surface",
			input: z.strictObject({ repo: RepoName, path: Path }),
			async guard(context) {
				const { actor, record, input } = context;
				if (!actor.isServer && !actor.isOperator && actor.surface !== record.data.claimant) return "only the claimant submits the document";
				if (!actor.isServer && (await context.deps.substrate.scopedRepoRefusal("dataplane_act", actor.surface, input.repo, false)) !== null) return "the repository is not granted to you";
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				return (await activeRow(host, input.repo, input.path)) === null ? "the named document is not an active manifest row" : null;
			},
			data: ({ record, input }) => ({ ...record.data, document: input }),
			async effect(context) {
				await verify(context, context.moved.key);
			},
		}),
		close: action<GapData, { score: number }>({
			from: ["verifying"],
			to: "closed",
			role: "server",
			input: z.strictObject({ score: z.number() }),
			data: ({ record, input, deps }) => ({ ...record.data, resolution: { verifiedScore: input.score, verifiedAt: deps.now().toISOString() } }),
			event: "corpus.gap.closed",
		}),
		miss: action<GapData, Record<string, never>>({
			from: ["verifying"],
			to: "claimed",
			role: "server",
			input: Empty,
		}),
		dismiss: action<GapData, Record<string, never>>({
			from: ["open"],
			to: "dismissed",
			role: "operator",
			input: Empty,
			guard: ({ actor }) => operatorOnly(actor),
			event: "corpus.gap.dismissed",
		}),
		reopen: action<GapData, Record<string, never>>({
			from: ["closed"],
			to: "open",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				const closedAt = context.record.data.resolution?.verifiedAt;
				if (host === null || closedAt === undefined) return NO_CORPUS;
				const latest = await host.retrievals.latest(context.record.data.queryHash, closedAt);
				return latest !== null && (latest.best === null || latest.best < host.retrievals.gapScore()) ? null : "no later search missed";
			},
			data: ({ record }) => {
				const { claimant: _claimant, leaseUntil: _leaseUntil, document: _document, resolution: _resolution, ...rest } = record.data;
				return rest;
			},
			event: "corpus.gap.opened",
		}),
	},
	sweep: {
		everySeconds: 600,
		async run(context) {
			const host = hostOf(context);
			if (host === null) throw new Error(NO_CORPUS);
			for (const row of (await host.retrievals.gaps()) ?? []) {
				await context.features.create(GAP, { queryHash: row.queryHash, queryText: row.text, searches: row.searches, best: row.best, lastSeenAt: row.lastSeen });
			}
			for await (const record of walkRecords<GapData>(context, GAP, { state: ["claimed", "verifying", "closed"] })) {
				if (record.state === "claimed") await context.features.act(GAP, record.key, "lapse", {});
				else if (record.state === "verifying") await verify(context, record.key);
				else await context.features.act(GAP, record.key, "reopen", {});
			}
		},
	},
});

export const digestGapModules: readonly FeatureModule[] = [digest, gap];
