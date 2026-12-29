/** CF-COLLECTORS-15 to 17: source format drift, installed hook attestation and Muse brief freshness. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { EVENT_KINDS, type SubstrateEvent } from "../../../types.ts";
import type { CollectorBriefDelivery, CollectorFormatDrift, CollectorHookInstall } from "../../catalogue/collectors.ts";
import { action, creation, feature, query, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { ageSeconds, all, append, Count, Empty, Iso, Name, Reason, RepoName, reportsOf, Sha, sha256, short } from "./shared.ts";

const DRIFT = "CF-COLLECTORS-15";
const HOOK = "CF-COLLECTORS-16";
const BRIEF = "CF-COLLECTORS-17";

export const SEEN_REPORT = "collector.format.seen";
export const ATTEST_REPORT = "collector.hook.attested";
export const BRIEF_REPORT = "collector.brief.delivered";
export const SILENT_SECONDS = 86_400;
export const STALE_SECONDS = 3600;

// ── 15 format drift ──────────────────────────────────────────────────────────

export interface DriftData extends CollectorFormatDrift {
	readonly ruleVersion: number;
	/** The field names a line of this type had when the rule was set. */
	readonly expectedFields: readonly string[];
	readonly reason?: string;
}

const Fields = z.array(z.string().max(100)).max(100);
const DetectInput = z.strictObject({ collector: Name, rawType: z.string().min(1).max(100).regex(/^[^|\n]+$/), problem: z.enum(["unknown-type", "field-type", "unparsable"]), fieldNames: Fields, occurrences: Count.min(1) });
const RuleInput = z.strictObject({ ruleAction: z.enum(["map", "drop"]), kind: z.enum(EVENT_KINDS).optional() });
const AppliedInput = z.strictObject({ ruleVersion: Count, lines: Count.min(1) });
const FailedInput = z.strictObject({ ruleVersion: Count, fieldNames: Fields });

const rule = (context: { record: FeatureRecord<DriftData>; input: z.infer<typeof RuleInput> }): string | null =>
	context.input.ruleAction === "map" && context.input.kind === undefined ? "a map rule names a registered event kind" : null;
const ruled = ({ record, input }: { record: FeatureRecord<DriftData>; input: z.infer<typeof RuleInput> }): DriftData => ({
	...record.data,
	rule: input.ruleAction === "map" && input.kind !== undefined ? { action: "map", kind: input.kind } : { action: "drop" },
	ruleVersion: record.data.ruleVersion + 1,
	expectedFields: record.data.fieldNames,
});

const drift = feature<DriftData>({
	id: DRIFT,
	read: "surface",
	create: creation<DriftData, z.infer<typeof DetectInput>>({
		role: "surface",
		input: DetectInput,
		key: (input) => `${input.collector}|${short(input.rawType)}|${input.problem}`,
		event: "collectors.format.detected",
		data: ({ input }) => ({ ...input, rule: null, ruleVersion: 0, expectedFields: [] }),
	}),
	actions: {
		rule: action<DriftData, z.infer<typeof RuleInput>>({ from: ["detected", "dismissed"], to: "ruled", role: "operator", input: RuleInput, event: "collectors.format.ruled", guard: rule, data: ruled }),
		dismiss: action<DriftData, { reason: string }>({
			from: ["detected"],
			to: "dismissed",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
		applied: action<DriftData, z.infer<typeof AppliedInput>>({
			from: ["ruled"],
			to: "applied",
			role: "owner",
			input: AppliedInput,
			event: "collectors.format.applied",
			guard: ({ record, input }) => (input.ruleVersion === record.data.ruleVersion ? null : "the lines were handled under another rule version"),
		}),
		redetect: action<DriftData, z.infer<typeof FailedInput>>({
			from: ["applied"],
			to: "detected",
			role: "owner",
			input: FailedInput,
			event: "collectors.format.detected",
			guard({ record, input }) {
				if (input.ruleVersion !== record.data.ruleVersion) return "the lines were handled under another rule version";
				return record.data.expectedFields.every((name) => input.fieldNames.includes(name)) ? "the lines still carry every expected field" : null;
			},
			data: ({ record, input }) => ({ ...record.data, fieldNames: input.fieldNames, rule: null }),
		}),
	},
	queries: {
		/** How many lines one record stands for: its first count and every later report of its collector. */
		occurrences: query<{ key: string }>({
			role: "surface",
			input: z.strictObject({ key: z.string().max(256) }),
			async run(context) {
				const record = await context.features.get<DriftData>(DRIFT, context.input.key);
				if (record === null) return { occurrences: 0 };
				const { collector, rawType, problem } = record.data;
				const reports = await reportsOf(context, SEEN_REPORT, record.owner, record.createdAt, 2000);
				const later = reports.filter((event) => event.payload["collector"] === collector && event.payload["rawType"] === rawType && event.payload["problem"] === problem);
				return { occurrences: record.data.occurrences + later.reduce((sum, event) => sum + (Number(event.payload["occurrences"]) || 0), 0) };
			},
		}),
		rules: query<{ collector: string }>({
			role: "surface",
			input: z.strictObject({ collector: Name }),
			async run(context) {
				const records = await all<DriftData>(context, DRIFT, { keyPrefix: `${context.input.collector}|`, state: ["ruled", "applied"] });
				return records.map(({ key, state, data }) => ({ key, state, rawType: data.rawType, rule: data.rule, ruleVersion: data.ruleVersion, expectedFields: data.expectedFields }));
			},
		}),
	},
});

// ── 16 installed hooks ───────────────────────────────────────────────────────

export interface HookData extends CollectorHookInstall {
	readonly attestedAt: string;
}

export type HookName = CollectorHookInstall["hook"];

const packages = join(import.meta.dir, "..", "..", "..", "..", "..");
const RELEASE_FILES: Readonly<Record<HookName, string>> = {
	"git-post-commit": join(packages, "collectors", "src", "git", "post-commit"),
	"cursor-stop": join(packages, "collectors", "src", "cursor-stop.ts"),
	"muse-redactor": join(packages, "mcp-server", "src", "redact.ts"),
	"muse-post-tool-use": join(packages, "projector", "src", "muse.ts"),
};

/** The hash the running release expects of an installed hook; null when its release file cannot be read. */
export async function expectedHash(hook: HookName): Promise<string | null> {
	try {
		if (hook === "muse-post-tool-use") {
			const projector = (await import(RELEASE_FILES[hook])) as { hookSource(): string };
			return sha256(projector.hookSource());
		}
		return sha256(await readFile(RELEASE_FILES[hook]));
	} catch {
		return null;
	}
}

const AttestInput = z.strictObject({ host: Name, hook: z.enum(["git-post-commit", "muse-post-tool-use", "muse-redactor", "cursor-stop"]), target: z.string().min(1).max(512), installedSha256: Sha });

/** The record's last attestation: the newest report of the owner, else the one that created it. */
async function attestation(context: ServerContext, record: FeatureRecord<HookData>): Promise<{ sha: string; at: string }> {
	const { host, hook, target } = record.data;
	const reports = await reportsOf(context, ATTEST_REPORT, record.owner, record.createdAt, 500);
	const latest = reports.find((event) => event.payload["host"] === host && event.payload["hook"] === hook && event.payload["target"] === target);
	const sha = latest?.payload["installedSha256"];
	return latest !== undefined && typeof sha === "string" ? { sha, at: latest.ts } : { sha: record.data.installedSha256, at: record.data.attestedAt };
}

/** The server's comparison, whatever the client says of itself. null when nothing can be compared. */
async function compared(context: ServerContext, record: FeatureRecord<HookData>): Promise<{ matches: boolean; data: HookData } | null> {
	const expected = await expectedHash(record.data.hook);
	if (expected === null) return null;
	const { sha, at } = await attestation(context, record);
	return { matches: sha === expected, data: { ...record.data, installedSha256: sha, expectedSha256: expected, attestedAt: at } };
}

const fresh = async (context: ServerContext, record: FeatureRecord<HookData>): Promise<boolean> => ageSeconds(context, (await attestation(context, record)).at) < SILENT_SECONDS;

const hookMove = (from: string[], to: "current" | "drifted", event: string) =>
	action<HookData, Record<string, never>>({
		from,
		to,
		role: "server",
		input: Empty,
		event,
		async guard(context) {
			const result = await compared(context, context.record);
			if (result === null) return "the release files cannot be read";
			if (result.matches !== (to === "current")) return "the attested hash does not say so";
			return context.record.state === "silent" && !(await fresh(context, context.record)) ? "no attestation arrived" : null;
		},
		data: async (context) => (await compared(context, context.record))?.data ?? context.record.data,
	});

/** Moves a record to what its latest attestation says. */
async function assess(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<HookData>(HOOK, key);
	if (record === null || record.state === "retired") return;
	if (!(await fresh(context, record))) {
		await context.features.act(HOOK, key, "quiet", {});
		return;
	}
	const result = await compared(context, record);
	if (result === null) return;
	const target = result.matches ? "current" : "drifted";
	if (record.state !== target) await context.features.act(HOOK, key, result.matches ? "restore" : "drift", {});
}

const hookKey = (host: string, hook: string, target: string): string => `${host}|${hook}|${short(target)}`;

const hooks = feature<HookData>({
	id: HOOK,
	create: creation<HookData, z.infer<typeof AttestInput>>({
		role: "surface",
		input: AttestInput,
		key: (input) => hookKey(input.host, input.hook, input.target),
		data: async ({ input, deps }) => ({ ...input, expectedSha256: (await expectedHash(input.hook)) ?? "", attestedAt: deps.now().toISOString() }),
		effect: (context) => assess(context, context.record.key),
	}),
	actions: {
		drift: hookMove(["current", "silent"], "drifted", "collectors.hook.drifted"),
		restore: hookMove(["drifted", "silent"], "current", "collectors.hook.restored"),
		quiet: action<HookData, Record<string, never>>({
			from: ["current", "drifted"],
			to: "silent",
			role: "server",
			input: Empty,
			event: "collectors.hook.silent",
			guard: async (context) => ((await fresh(context, context.record)) ? "an attestation arrived within the window" : null),
		}),
		retire: action<HookData, Record<string, never>>({ from: ["silent"], to: "retired", role: "operator", input: Empty }),
	},
	observe: {
		wants: (event) => (event.action ?? event.payload["action"]) === ATTEST_REPORT,
		async handle(event, context) {
			const { host, hook, target } = event.payload;
			if (typeof host !== "string" || typeof hook !== "string" || typeof target !== "string") return;
			const record = await context.features.get<HookData>(HOOK, hookKey(host, hook, target));
			if (record !== null && writerOf(event) === record.owner) await assess(context, record.key);
		},
	},
	sweep: {
		everySeconds: 600,
		async run(context) {
			for (const record of await all<HookData>(context, HOOK, { state: ["current", "drifted", "silent"] })) await assess(context, record.key);
		},
	},
});

// ── 17 brief freshness ───────────────────────────────────────────────────────

export interface BriefData extends CollectorBriefDelivery {
	readonly missing?: boolean;
}

const Delivery = {
	etag: z.string().max(200).nullable(),
	quality: z.enum(["live", "degraded", "snapshot"]),
	writtenAt: Iso,
	failure: z.string().max(200).nullable(),
};
const BriefInput = z.strictObject({ host: Name, repo: RepoName, ...Delivery });
const BriefReport = z.object({ ...Delivery, host: z.string(), repo: z.string(), missing: z.boolean().optional() });

const briefKey = (host: string, repo: string): string => `${host}|${repo}`;

/** The latest report of the writer for this repository, and when a brief was last delivered. */
async function deliveries(context: ServerContext, record: FeatureRecord<BriefData>): Promise<BriefData> {
	const reports = await reportsOf(context, BRIEF_REPORT, record.owner, record.createdAt, 1000);
	const parsed = reports.flatMap((event: SubstrateEvent) => {
		const report = BriefReport.safeParse(event.payload);
		return report.success && report.data.host === record.data.host && report.data.repo === record.data.repo ? [{ ...report.data, at: event.ts }] : [];
	});
	const latest = parsed[0];
	if (latest === undefined) return record.data;
	const success = parsed.find((report) => report.failure === null && report.missing !== true);
	return {
		host: record.data.host,
		repo: record.data.repo,
		etag: latest.etag,
		quality: latest.quality,
		writtenAt: success?.writtenAt ?? record.data.writtenAt,
		lastAttemptAt: latest.at,
		failure: latest.failure,
		missing: latest.missing === true,
	};
}

const delivered = (data: BriefData, quality: "live" | "degraded"): boolean => data.failure === null && data.missing !== true && (data.quality === "live") === (quality === "live");
const aged = (context: ServerContext, data: BriefData): boolean => ageSeconds(context, data.writtenAt) >= STALE_SECONDS;

const briefMove = (from: string[], to: string, event: string | undefined, refusal: (context: ServerContext, data: BriefData) => string | null) =>
	action<BriefData, Record<string, never>>({
		from,
		to,
		role: "server",
		input: Empty,
		...(event === undefined ? {} : { event }),
		guard: async (context) => refusal(context, await deliveries(context, context.record)),
		data: (context) => deliveries(context, context.record),
	});

async function assessBrief(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<BriefData>(BRIEF, key);
	if (record === null) return;
	const data = await deliveries(context, record);
	const move = async (name: string): Promise<void> => {
		await context.features.act(BRIEF, key, name, {});
	};
	if (aged(context, data)) {
		if (record.state === "stale") {
			if (data.missing === true) await move("lose");
		} else if (record.state !== "missing") await move("age");
		return;
	}
	if (delivered(data, "live") && record.state !== "fresh") await move("recover");
	else if (delivered(data, "degraded") && (record.state === "fresh" || record.state === "stale")) await move("degrade");
}

const briefs = feature<BriefData>({
	id: BRIEF,
	create: creation<BriefData, z.infer<typeof BriefInput>>({
		role: "surface",
		input: BriefInput,
		key: (input) => briefKey(input.host, input.repo),
		repo: (input) => input.repo,
		guard: ({ input }) => (input.failure === null ? null : "nothing was delivered yet"),
		state: ({ input }) => (input.quality === "live" ? "fresh" : "degraded"),
		data: ({ input, deps }) => ({ ...input, lastAttemptAt: deps.now().toISOString() }),
		effect: async (context) => {
			if (context.record.state !== "degraded") return;
			await append(context, { surface: context.actor.surface, kind: "note", summary: `brief of ${context.input.repo} on ${context.input.host} is degraded`, repo: context.input.repo, payload: { action: "collectors.brief.degraded", feature: BRIEF, key: context.record.key } }, "server");
		},
	}),
	actions: {
		degrade: briefMove(["fresh", "stale"], "degraded", "collectors.brief.degraded", (context, data) => (delivered(data, "degraded") && !aged(context, data) ? null : "no degraded delivery is reported")),
		recover: briefMove(["degraded", "stale", "missing"], "fresh", "collectors.brief.recovered", (context, data) => (delivered(data, "live") && !aged(context, data) ? null : "no live delivery is reported")),
		age: briefMove(["fresh", "degraded"], "stale", "collectors.brief.stale", (context, data) => (aged(context, data) ? null : "the last delivery is within the window")),
		lose: briefMove(["stale"], "missing", undefined, (_context, data) => (data.missing === true ? null : "the writer has not reported the file gone")),
	},
	observe: {
		wants: (event) => (event.action ?? event.payload["action"]) === BRIEF_REPORT,
		async handle(event, context) {
			const { host, repo } = event.payload;
			if (typeof host !== "string" || typeof repo !== "string") return;
			const record = await context.features.get<BriefData>(BRIEF, briefKey(host, repo));
			if (record !== null && writerOf(event) === record.owner) await assessBrief(context, record.key);
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await all<BriefData>(context, BRIEF)) await assessBrief(context, record.key);
		},
	},
});

export const hostModules: readonly FeatureModule[] = [drift, hooks, briefs];