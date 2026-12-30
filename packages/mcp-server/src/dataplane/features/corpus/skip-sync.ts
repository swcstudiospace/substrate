/** CF-CORPUS-09 skipped file removal disposition and CF-CORPUS-11 per-repository sync and freshness watch. */
import { SKIP_REASONS, type SkipReason } from "@substrate/corpus";
import { z } from "zod";
import { operatorSurfaces } from "../../../config.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { CorpusRepoFreshnessTarget, CorpusRepoSync, CorpusSkippedRemoval, CorpusSkipRuling } from "../../catalogue/corpus.ts";
import { action, creation, feature, walkLedger, walkRecords, writerOf, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { Empty, RepoName, Sha256Hex } from "../core/shared.ts";
import { activeRow, grantedTo, hostOf, NO_CORPUS, Note, operatorOnly, Path, short } from "./host.ts";

export const SKIP = "CF-CORPUS-09";
export const SYNC = "CF-CORPUS-11";

export interface SkipData extends Pick<CorpusSkippedRemoval, "repo" | "path" | "contentSha256" | "reason" | "reportedBy"> {
	readonly ruling?: Pick<CorpusSkipRuling, "ruling" | "decidedBy" | "note">;
}

const SkipInput = z.strictObject({
	repo: RepoName,
	path: Path,
	contentSha256: Sha256Hex,
	reason: z.enum(SKIP_REASONS),
	reportedBy: z.string().max(64),
});
type SkipInput = z.infer<typeof SkipInput>;

export const skipPrefix = (repo: string, path: string): string => `${short(repo, path)}|`;
export const skipKey = (repo: string, path: string, sha256: string): string => `${skipPrefix(repo, path)}${sha256}`;

const Removal = z.strictObject({ note: Note.default("") });
type Removal = z.infer<typeof Removal>;

const skip = feature<SkipData>({
	id: SKIP,
	read: "surface",
	create: creation<SkipData, SkipInput>({
		role: "server",
		input: SkipInput,
		key: (input) => skipKey(input.repo, input.path, input.contentSha256),
		repo: (input) => input.repo,
		data: ({ input }) => input,
		event: "corpus.skip.held",
	}),
	actions: {
		keep: action<SkipData, Removal>({
			from: ["held"],
			to: "kept",
			role: "operator",
			input: Removal,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record, input, actor }) => ({ ...record.data, ruling: { ruling: "keep", decidedBy: actor.surface, note: input.note } }),
		}),
		remove: action<SkipData, Removal>({
			from: ["held", "kept"],
			to: "removed",
			role: "operator",
			input: Removal,
			async guard(context) {
				if (operatorOnly(context.actor) !== null) return operatorOnly(context.actor);
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, path, contentSha256 } = context.record.data;
				const outcome = await host.tombstone(repo, path, contentSha256);
				if (outcome === "changed") return "the path holds newer content, which stays";
				return outcome === "failed" ? "the document could not be removed from the plane; try again" : null;
			},
			data: ({ record, input, actor }) => ({ ...record.data, ruling: { ruling: "remove", decidedBy: actor.surface, note: input.note } }),
			event: "corpus.skip.removed",
		}),
		resolve: action<SkipData, Record<string, never>>({
			from: ["held", "kept", "removed"],
			to: "resolved",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, path, contentSha256 } = context.record.data;
				const row = await activeRow(host, repo, path);
				if (context.record.state === "removed") return row === null ? "the path is not active" : null;
				return row !== null && row.sha256 !== contentSha256 ? null : "the manifest records no new content for the path";
			},
			event: "corpus.skip.resolved",
		}),
		rehold: action<SkipData, { reason: SkipReason; reportedBy: string }>({
			from: ["kept", "resolved"],
			to: "held",
			role: "server",
			input: z.strictObject({ reason: z.enum(SKIP_REASONS), reportedBy: z.string().max(64) }),
			async guard(context) {
				const { record, input } = context;
				if (record.state === "kept") return input.reason === record.data.reason ? "the path was kept for this reason" : null;
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const row = await activeRow(host, record.data.repo, record.data.path);
				return row?.sha256 === record.data.contentSha256 ? null : "the recorded content is not active";
			},
			data: ({ record, input }) => {
				const { ruling: _ruling, ...rest } = record.data;
				return { ...rest, reason: input.reason, reportedBy: input.reportedBy };
			},
			event: "corpus.skip.held",
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for await (const record of walkRecords<SkipData>(context, SKIP, { state: ["held", "kept", "removed"] })) await context.features.act(SKIP, record.key, "resolve", {});
		},
	},
});

/** The operator's per-repository target: a `corpus.sync.target` note whose stamped writer is an operator or the server. */
export const SYNC_TARGET_ACTION = "corpus.sync.target";
const SYNC_ACTION = "docs.sync";
export const DEFAULT_TARGET: Omit<CorpusRepoFreshnessTarget, "repo"> = { maxSilentSeconds: 86_400, maxStaleMirrorSeconds: 86_400 };

export type SyncData = CorpusRepoSync;

const SyncedRepo = z.object({ repo: z.string().max(200), mirror: z.enum(["fetched", "stale", "absent", "unfetched"]).catch("unfetched"), refreshed: z.boolean() });
const SyncPayload = z.object({
	action: z.literal(SYNC_ACTION),
	host: z.string().min(1).max(128).optional(),
	outcome: z.string().max(32),
	refused: z.number().int().min(0).catch(0),
	failed: z.number().int().min(0).catch(0),
	repositories: z.array(SyncedRepo).max(4000),
});

interface Report {
	readonly repo: string;
	readonly host: string;
	readonly at: string;
	readonly outcome: string;
	readonly mirror: CorpusRepoSync["mirror"];
	readonly refreshed: boolean;
	readonly refused: number;
	readonly failed: number;
}

/** What a stored sync note says about each repository its writer is granted; nothing from an unstamped or ungranted writer. */
function reportsOf(context: ServerContext, event: SubstrateEvent): Report[] {
	const writer = writerOf(event);
	const parsed = SyncPayload.safeParse(event.payload);
	if (writer === null || writer === "server" || !parsed.success) return [];
	const { repositories, outcome, refused, failed } = parsed.data;
	const host = parsed.data.host ?? writer;
	return repositories.filter((entry) => grantedTo(context, writer, entry.repo)).map((entry) => ({ repo: entry.repo, host, at: event.ts, outcome, mirror: entry.mirror, refreshed: entry.refreshed, refused, failed }));
}

type Target = Omit<CorpusRepoFreshnessTarget, "repo">;
type Freshness = { silent: boolean; mirrorStale: boolean; latest: Report | null };

/** Short-lived memo of ledger walks: bounded, isolated per substrate, expired on a clock that may move backwards. */
const MEMO_TTL_MS = 30_000;
const MEMO_CAP = 256;
type Memo<T> = Map<string, { readonly at: number; readonly value: T }>;
const targets = new WeakMap<object, Memo<Target>>();
const freshnesses = new WeakMap<object, Memo<Freshness>>();

async function memo<T>(caches: WeakMap<object, Memo<T>>, context: ServerContext, key: string, compute: () => Promise<T>, cacheable: (value: T) => boolean): Promise<T> {
	const substrate = context.deps.substrate;
	const cache = caches.get(substrate) ?? new Map<string, { readonly at: number; readonly value: T }>();
	caches.set(substrate, cache);
	const now = context.deps.now().getTime();
	const held = cache.get(key);
	if (held !== undefined && now >= held.at && now - held.at < MEMO_TTL_MS) return held.value;
	const value = await compute();
	if (!cacheable(value)) return value;
	cache.set(key, { at: now, value });
	if (cache.size > MEMO_CAP) {
		const oldest = cache.keys().next();
		if (!oldest.done) cache.delete(oldest.value);
	}
	return value;
}

async function targetOf(context: ServerContext, repo: string): Promise<Target> {
	return memo(targets, context, repo, async () => {
		const config = context.deps.config;
		for await (const event of walkLedger(context.deps, { action: SYNC_TARGET_ACTION })) {
			const writer = writerOf(event);
			if (writer !== "server" && !(writer !== null && operatorSurfaces(config).has(writer))) continue;
			const parsed = z.object({ repo: z.literal(repo), max_silent_seconds: z.number().int().min(60), max_stale_mirror_seconds: z.number().int().min(60) }).safeParse(event.payload);
			if (parsed.success) return { maxSilentSeconds: parsed.data.max_silent_seconds, maxStaleMirrorSeconds: parsed.data.max_stale_mirror_seconds };
		}
		return DEFAULT_TARGET;
	}, () => true);
}

/**
 * Whether one host's repository is silent past its target and how long its mirror has been reported stale. Null when the
 * ledger does not answer, so nothing is newly declared.
 */
async function freshness(context: ServerContext, repo: string, host: string): Promise<Freshness | null> {
	return memo(
		freshnesses,
		context,
		`${repo}\0${host}`,
		async () => {
			try {
				const target = await targetOf(context, repo);
				const now = context.deps.now().getTime();
				const window = Math.max(target.maxSilentSeconds, target.maxStaleMirrorSeconds) * 2000;
				let latest: Report | null = null;
				let staleSince: number | null = null;
				let decided = false;
				for await (const event of walkLedger(context.deps, { action: SYNC_ACTION, since: new Date(now - window).toISOString() })) {
					for (const report of reportsOf(context, event)) {
						if (report.repo !== repo || report.host !== host || !report.refreshed) continue;
						latest ??= report;
						if (report.mirror === "fetched") decided = true;
						else if (!decided && report.mirror !== "unfetched") staleSince = Date.parse(report.at);
					}
				}
				return {
					silent: latest === null || now - Date.parse(latest.at) > target.maxSilentSeconds * 1000,
					mirrorStale: staleSince !== null && now - staleSince > target.maxStaleMirrorSeconds * 1000,
					latest,
				};
			} catch {
				return null;
			}
		},
		(value) => value !== null,
	);
}

const SyncInput = z.strictObject({
	repo: RepoName,
	host: z.string().min(1).max(128),
	lastSyncAt: z.string().max(40),
	outcome: z.string().max(32),
	mirror: z.enum(["fetched", "stale", "absent", "unfetched"]),
	refused: z.number().int().min(0),
	failed: z.number().int().min(0),
});
type SyncInput = z.infer<typeof SyncInput>;

const syncKey = (repo: string, host: string): string => `${short(repo)}|${short(host)}`;

const sync = feature<SyncData>({
	id: SYNC,
	read: "surface",
	create: creation<SyncData, SyncInput>({
		role: "server",
		input: SyncInput,
		key: (input) => syncKey(input.repo, input.host),
		repo: (input) => input.repo,
		data: ({ input }) => input,
	}),
	actions: {
		silent: action<SyncData, Record<string, never>>({
			from: ["fresh", "mirror_stale"],
			to: "silent",
			role: "server",
			input: Empty,
			async guard(context) {
				const found = await freshness(context, context.record.data.repo, context.record.data.host);
				return found?.silent === true ? null : "a sync is within the target, or the ledger is not answering";
			},
			event: "corpus.sync.silent",
		}),
		mirrorStale: action<SyncData, Record<string, never>>({
			from: ["fresh"],
			to: "mirror_stale",
			role: "server",
			input: Empty,
			async guard(context) {
				const found = await freshness(context, context.record.data.repo, context.record.data.host);
				return found?.mirrorStale === true ? null : "the mirror has not been stale past the target";
			},
			event: "corpus.sync.mirror_stale",
		}),
		update: action<SyncData, SyncInput>({
			from: ["fresh"],
			to: "fresh",
			role: "server",
			input: SyncInput,
			guard: ({ record, input }) => (input.lastSyncAt >= record.data.lastSyncAt ? null : "a newer report is already recorded"),
			data: ({ input }) => input,
		}),
		recover: action<SyncData, SyncInput>({
			from: ["silent", "mirror_stale", "retired"],
			to: "fresh",
			role: "server",
			input: SyncInput,
			guard: ({ record, input }) => {
				if (record.state === "mirror_stale") return input.mirror === "fetched" ? null : "the mirror is not fetched";
				return input.outcome === "ok" || input.outcome === "partial" ? null : "the sync did not succeed";
			},
			data: ({ input }) => input,
			event: "corpus.sync.recovered",
		}),
		retire: action<SyncData, Record<string, never>>({
			from: ["silent"],
			to: "retired",
			role: "operator",
			input: Empty,
			guard: ({ actor }) => operatorOnly(actor),
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === SYNC_ACTION,
		async handle(event, context) {
			for (const report of reportsOf(context, event)) {
				if (!report.refreshed) continue;
				const { at, refreshed: _refreshed, ...rest } = report;
				const input = { ...rest, lastSyncAt: at };
				const key = syncKey(report.repo, report.host);
				const known = await context.features.get(SYNC, key);
				if (known === null) await context.features.create(SYNC, input);
				else await context.features.act(SYNC, key, known.state === "fresh" ? "update" : "recover", input);
			}
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<SyncData>(context, SYNC, { state: ["fresh", "mirror_stale"] })) {
				if ((await context.features.act(SYNC, record.key, "silent", {})).ok) continue;
				if (record.state === "fresh") await context.features.act(SYNC, record.key, "mirrorStale", {});
			}
		},
	},
});

export const skipSyncModules: readonly FeatureModule[] = [skip, sync];
