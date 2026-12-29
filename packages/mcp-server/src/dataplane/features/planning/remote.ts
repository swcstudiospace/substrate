/** CF-PLANNING-03: planning reports from checkouts on other hosts: paths, hashes and phase ids, never document text. */
import { z } from "zod";
import { planningChangeEvent } from "../../../planning/events.ts";
import type { Surface } from "../../../types.ts";
import type { PlanningRemoteCheckout, PlanningRemoteReport } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, announce, Empty, Id, isPast, RepoName, Sha256Hex } from "./shared.ts";

const ID = "CF-PLANNING-03";
const RETENTION_SECONDS = 7 * 86_400;
/** Report keys count down from this, so listing ties on time still give the highest sequence first. */
const SEQ_MAX = 1e15;

/** Optional service capability: puts a remote checkout's session into presence, so conflicts are detected across hosts. */
export interface RemotePresencePort {
	planningRemotePresence?(surface: Surface, input: { sessionId: string; repo: string; branch: string; worktree: string; touched: readonly { phase: string; plan: string | null }[] }): Promise<void>;
}

export type RemoteData =
	| ({ readonly kind: "checkout"; readonly lastReportAt: string | null } & PlanningRemoteCheckout)
	| ({ readonly kind: "report"; readonly removed: readonly string[] } & PlanningRemoteReport);
type CheckoutData = Extract<RemoteData, { kind: "checkout" }>;
type ReportData = Extract<RemoteData, { kind: "report" }>;

const PlanningPath = z
	.string()
	.max(300)
	.regex(/^\.planning\/[A-Za-z0-9_./-]+$/);
const Input = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("register"), checkoutKey: Id, repo: RepoName, branch: Id, hostId: Id }),
	z.strictObject({
		kind: z.literal("report"),
		checkoutKey: Id,
		repo: RepoName,
		scanSeq: z.number().int().min(1).max(SEQ_MAX - 1),
		touched: z.array(z.strictObject({ phase: Id, plan: Id.nullable() })).max(256),
		documents: z.array(z.strictObject({ path: PlanningPath, sha256: Sha256Hex })).max(512),
		truncated: z.boolean(),
	}),
]);
type Input = z.infer<typeof Input>;

const reportPrefix = (checkoutKey: string): string => `report|${checkoutKey}|`;

/** The accepted report with the highest sequence: only a higher one is accepted, so it is the newest stored. */
async function latestReport(context: ServerContext, checkoutKey: string): Promise<ReportData | null> {
	const [record] = await context.features.list<RemoteData>(ID, { keyPrefix: reportPrefix(checkoutKey), limit: 1 });
	return record?.data.kind === "report" ? record.data : null;
}

const freshnessSeconds = (context: ServerContext): number => {
	const planning = context.deps.config.planning;
	return planning?.ok ? planning.settings.presenceTtlS : 300;
};

/** What changed since the previous accepted report. A truncated scan claims no removal. */
function changes(previous: ReportData | null, documents: ReportData["documents"], truncated: boolean) {
	const before = new Map((previous?.documents ?? []).map((document) => [document.path, document.sha256]));
	const added: { path: string; before: null; after: string }[] = [];
	const changed: { path: string; before: string; after: string }[] = [];
	for (const { path, sha256 } of documents) {
		const old = before.get(path);
		if (old === undefined) added.push({ path, before: null, after: sha256 });
		else if (old !== sha256) changed.push({ path, before: old, after: sha256 });
		before.delete(path);
	}
	const removed = truncated ? [] : [...before].map(([path, hash]) => ({ path, before: hash, after: null }));
	return { added, changed, removed };
}

const sessionOf = (checkoutKey: string): string => `remote-${checkoutKey}`.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 128);

/**
 * The events of the newest accepted report: the `planning.changed` event other sessions watch. Keyed and timed by the
 * report, so publishing it again stores nothing twice.
 */
async function publish(context: ServerContext, checkout: FeatureRecord<RemoteData>): Promise<void> {
	const data = checkout.data as CheckoutData;
	const [record, previousRecord] = await context.features.list<RemoteData>(ID, { keyPrefix: reportPrefix(data.checkoutKey), limit: 2 });
	if (record?.data.kind !== "report") return;
	const report = record.data;
	const previous = previousRecord?.data.kind === "report" ? previousRecord.data : null;
	const diff = changes(previous, report.documents, report.truncated);
	const event = planningChangeEvent({ repo: data.repo, sessionId: sessionOf(data.checkoutKey), diff: { complete: true, ...diff } });
	if (event !== null) {
		await context.deps.substrate.emit({ ...event, ts: record.createdAt, idempotency_key: `dataplane.remote.${Bun.hash(`${data.checkoutKey}|${report.scanSeq}`).toString(16)}` }, { writer: "server" });
	}
	await announce(context, "planning.remote.reported", data.checkoutKey, { repo: data.repo, ts: record.createdAt, dedupe: `${data.checkoutKey}|${report.scanSeq}`, payload: { scan_seq: report.scanSeq, truncated: report.truncated } });
}

/** When the newest accepted report arrived, else when the checkout was registered. */
const lastSeen = async (context: ServerContext & { record: FeatureRecord<RemoteData> }): Promise<string> => {
	const [newest] = await context.features.list<RemoteData>(ID, { keyPrefix: reportPrefix(context.record.key), limit: 1 });
	return newest?.createdAt ?? context.record.createdAt;
};

const stale = async (context: ServerContext & { record: FeatureRecord<RemoteData> }, seconds: number): Promise<boolean> =>
	isPast(context, new Date(Date.parse(await lastSeen(context)) + seconds * 1000).toISOString());

export const remoteCheckouts: FeatureModule = feature<RemoteData>({
	id: ID,
	read: "surface",
	create: creation<RemoteData, Input>({
		role: "surface",
		input: Input,
		repo: (input) => input.repo,
		key: (input) => (input.kind === "register" ? input.checkoutKey : `${reportPrefix(input.checkoutKey)}${String(SEQ_MAX - input.scanSeq).padStart(16, "0")}`),
		lock: ({ input }) => `planning-remote:${input.checkoutKey}`,
		async guard(context) {
			const { input, actor } = context;
			if (input.kind === "register") {
				if (context.deps.config.planningCheckouts?.some((configured) => configured.key === input.checkoutKey)) return "the server observes that checkout itself; register another key";
				return input.checkoutKey.includes("|") ? "the checkout key may not contain |" : null;
			}
			const checkout = await context.features.get<RemoteData>(ID, input.checkoutKey);
			if (checkout === null || checkout.data.kind !== "checkout" || checkout.repo !== input.repo) return "the checkout is not registered for this repository";
			if (checkout.owner !== actor.surface) return "only the surface that registered the checkout reports for it";
			const latest = await latestReport(context, input.checkoutKey);
			return latest !== null && input.scanSeq <= latest.scanSeq ? `scan ${input.scanSeq} is not newer than ${latest.scanSeq}; it is ignored` : null;
		},
		// A repeat by anyone but the owner is not a replay: it would answer with another surface's record.
		conflict: ({ record, actor }) => (record.owner === actor.surface ? null : "the checkout key is registered by another surface"),
		async data(context) {
			const { input } = context;
			if (input.kind === "register") return { kind: "checkout", checkoutKey: input.checkoutKey, repo: input.repo, branch: input.branch, hostId: input.hostId, lastReportAt: null };
			const previous = await latestReport(context, input.checkoutKey);
			const { removed } = changes(previous, input.documents, input.truncated);
			// After a truncated scan the documents it did not list are still known, not removed.
			const carried = input.truncated ? (previous?.documents ?? []).filter((old) => !input.documents.some((document) => document.path === old.path)) : [];
			return {
				kind: "report",
				checkoutKey: input.checkoutKey,
				scanSeq: input.scanSeq,
				touched: input.touched,
				documents: [...input.documents, ...carried].slice(0, 512),
				truncated: input.truncated,
				removed: removed.map((entry) => entry.path),
			};
		},
		async effect(context) {
			const { record } = context;
			if (record.data.kind !== "report") return;
			const checkout = await context.features.get<RemoteData>(ID, record.data.checkoutKey);
			if (checkout === null) return;
			await context.features.act(ID, checkout.key, "accept");
			const port: RemotePresencePort = context.deps.substrate;
			const data = checkout.data as CheckoutData;
			await port.planningRemotePresence?.(checkout.owner, { sessionId: sessionOf(data.checkoutKey), repo: data.repo, branch: data.branch, worktree: data.checkoutKey, touched: record.data.touched });
			await publish(context, checkout);
		},
	}),
	actions: {
		accept: action<RemoteData, object>({
			// A retired checkout resumes when its owner reports again.
			from: ["registered", "silent", "retired"],
			to: "reporting",
			role: "server",
			input: Empty,
			guard: async (context) => ((await latestReport(context, context.record.key)) === null ? "no report has been accepted" : null),
		}),
		silence: action<RemoteData, object>({
			from: ["reporting"],
			to: "silent",
			role: "server",
			input: Empty,
			guard: async (context) => ((await stale(context, freshnessSeconds(context))) ? null : "a report arrived within the freshness window"),
			event: "planning.remote.silent",
		}),
		expire: action<RemoteData, object>({
			from: ["silent"],
			to: "retired",
			role: "server",
			input: Empty,
			guard: async (context) => ((await stale(context, RETENTION_SECONDS)) ? null : "the retention period has not passed"),
			event: "planning.remote.retired",
		}),
		withdraw: action<RemoteData, object>({ from: ["reporting"], to: "retired", role: "owner", input: Empty, event: "planning.remote.retired" }),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await allRecords<RemoteData>(context, ID, { state: ["reporting", "silent"] })) {
				if (record.data.kind !== "checkout") continue;
				// A report whose event the ledger did not take is published again.
				if (record.state === "reporting") await publish(context, record);
				await context.features.act(ID, record.key, record.state === "reporting" ? "silence" : "expire");
			}
		},
	},
});
