/** CF-PLANES-11 the backend version pin and CF-PLANES-12 the mental model refresh schedule. */
import { z } from "zod";
import { type ActionContext, action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { BackendVersionObservation, MentalModelRefreshAttempt, MentalModelSchedule } from "../../catalogue/planes.ts";
import { planesPort } from "./port.ts";
import { eachIsolated, newestFirst, sharedRead, stored } from "./shared.ts";

export const VERSION_PIN = "CF-PLANES-11";
export const MENTAL_MODEL = "CF-PLANES-12";
const HOUR_MS = 3_600_000;
export const REFRESH_PERIOD_MS = 7 * 24 * HOUR_MS;
/** A probe older than this is stale. */
const PROBE_STALE_MS = 2 * HOUR_MS;
const BACKEND = "hindsight";
const none = z.object({});
const version = z.string().min(1).max(64);

export interface VersionData {
	readonly backend: "hindsight";
	readonly pinned: string | null;
	readonly observed: string | null;
	readonly accepted: { readonly version: string; readonly reason: string; readonly by: string } | null;
}

async function probed(deps: FeatureDeps): Promise<{ observed: string; pinned: string } | null> {
	const port = planesPort(deps).backendVersion;
	const pinned = port?.pinned() ?? null;
	if (port === undefined || pinned === null) return null;
	try {
		return { observed: await port.observe(), pinned };
	} catch {
		return null;
	}
}

async function probeVersionPin(context: ServerContext): Promise<void> {
	const port = planesPort(context.deps).backendVersion;
	if (port === undefined || port.pinned() === null) return;
	const reading = await probed(context.deps);
	const at = context.deps.now().toISOString();
	stored(await context.features.create(VERSION_PIN, { kind: "probe", at, failed: reading === null }));
	if (reading === null) return;
	const record = stored(await context.features.create<VersionData>(VERSION_PIN, { kind: "state" }));
	stored(await context.features.create(VERSION_PIN, { kind: "observation", version: reading.observed, at }));
	const matches = reading.observed === reading.pinned;
	if (matches) {
		if (record.state !== "matching") stored(await context.features.act(VERSION_PIN, BACKEND, "match"));
	} else if (record.state === "unobserved" || record.state === "matching" || (record.state === "accepted" && record.data.accepted?.version !== reading.observed)) {
		stored(await context.features.act(VERSION_PIN, BACKEND, "drift"));
	}
}

type VersionRecord = VersionData | BackendVersionObservation | { readonly at: string; readonly failed: boolean };

export const versionPinModule: FeatureModule = feature<VersionRecord>({
	id: VERSION_PIN,
	read: sharedRead,
	create: creation({
		role: "server",
		input: z.discriminatedUnion("kind", [
			z.object({ kind: z.literal("state") }),
			z.object({ kind: z.literal("observation"), version, at: z.iso.datetime() }),
			z.object({ kind: z.literal("probe"), at: z.iso.datetime(), failed: z.boolean() }),
		]),
		key: (input) => (input.kind === "state" ? BACKEND : input.kind === "observation" ? `~observed/${BACKEND}/${input.version}` : `~probe/${input.at}`),
		data: ({ input }): VersionRecord => {
			if (input.kind === "state") return { backend: BACKEND, pinned: null, observed: null, accepted: null };
			if (input.kind === "probe") return { at: input.at, failed: input.failed };
			return { backend: BACKEND, observed: input.version, observedAt: input.at };
		},
	}),
	actions: {
		match: action({
			from: ["unobserved", "drifted", "accepted"],
			to: "matching",
			role: "server",
			input: none,
			guard: async ({ deps }) => {
				const reading = await probed(deps);
				return reading !== null && reading.observed === reading.pinned ? null : "the backend does not answer the pinned version";
			},
			data: async ({ deps }) => {
				const reading = await probed(deps);
				return { backend: "hindsight" as const, pinned: reading?.pinned ?? null, observed: reading?.observed ?? null, accepted: null };
			},
			event: "planes.version.matched",
		}),
		drift: action({
			from: ["unobserved", "matching", "accepted"],
			to: "drifted",
			role: "server",
			input: none,
			guard: async ({ deps, record }) => {
				const reading = await probed(deps);
				return reading !== null && reading.observed !== reading.pinned && reading.observed !== (record.data as VersionData).accepted?.version ? null : "the backend does not answer an unexpected version";
			},
			data: async ({ record, deps }) => {
				const reading = await probed(deps);
				return { ...(record.data as VersionData), pinned: reading?.pinned ?? null, observed: reading?.observed ?? null, accepted: null };
			},
			event: "planes.version.drifted",
		}),
		accept: action({
			from: ["drifted"],
			to: "accepted",
			role: "operator",
			input: z.object({ version, reason: z.string().min(1).max(500) }),
			guard: async ({ deps, input }) => ((await probed(deps))?.observed === input.version ? null : "the backend does not answer that version now"),
			data: ({ record, input, actor }) => ({ ...(record.data as VersionData), observed: input.version, accepted: { version: input.version, reason: input.reason, by: actor.surface } }),
		}),
	},
	queries: {
		status: {
			role: "surface",
			input: z.object({}),
			run: async (context) => {
				const record = await context.features.get<VersionData>(VERSION_PIN, BACKEND);
				let observedAt: string | null = null;
				let failing = false;
				for await (const probe of newestFirst<{ at: string; failed: boolean }>(context, VERSION_PIN, "~probe/")) {
					if (probe.data.failed) failing = true;
					else {
						observedAt = probe.data.at;
						break;
					}
				}
				const stale = failing || observedAt === null || context.deps.now().getTime() - Date.parse(observedAt) > PROBE_STALE_MS;
				return { state: record?.state ?? "unobserved", data: record?.data ?? null, observedAt, stale };
			},
		},
	},
	sweep: { everySeconds: 600, run: probeVersionPin },
});

// ---------------------------------------------------------------------------
// CF-PLANES-12
// ---------------------------------------------------------------------------

export interface ModelData extends MentalModelSchedule {
	readonly periodStart: string;
	readonly attempt: MentalModelRefreshAttempt | null;
}

const RETRY_MS = HOUR_MS;
const REFUSED = "refresh failed: ";

const configured = (deps: FeatureDeps, data: Pick<ModelData, "bank" | "modelId">): boolean => deps.config.mentalModels.models.some((model) => model.bank === data.bank && model.id === data.modelId);

const periodOver = (deps: FeatureDeps, data: ModelData): boolean => deps.now().getTime() >= Date.parse(data.periodStart) + REFRESH_PERIOD_MS;

/** The operation id the guard got, handed to `data` through the call's own input object. */
const accepted = new WeakMap<object, string>();

/**
 * Sends the refresh; a refusal or timeout refuses the move. The server sends only what is due (a retry an hour after the
 * failed attempt); an operator may send early.
 */
async function send(context: ActionContext<ModelData, object>): Promise<string | null> {
	const { record, deps, actor, input } = context;
	const port = planesPort(deps).mentalModels;
	if (port === undefined || !configured(deps, record.data)) return "the model cannot be refreshed";
	if (actor.isServer) {
		const now = deps.now().getTime();
		if (record.state === "scheduled" && now < Date.parse(record.data.dueAt)) return "not due";
		if (record.state === "failed" && record.data.attempt !== null && now - Date.parse(record.data.attempt.at) < RETRY_MS) return "too soon to retry";
	}
	try {
		const answer = await port.refresh(record.data.bank, record.data.modelId);
		if (!("operationId" in answer)) return `${REFUSED}${answer.failure.slice(0, 100)}`;
		accepted.set(input, answer.operationId);
		return null;
	} catch {
		return `${REFUSED}timeout`;
	}
}

const attempted = (record: FeatureRecord<ModelData>, deps: FeatureDeps, operationId: string | null, failure: string | null): ModelData => ({
	...record.data,
	attempt: { modelId: record.data.modelId, at: deps.now().toISOString(), operationId, failure },
});

const sent = (from: "scheduled" | "failed") =>
	action<ModelData, Record<string, never>>({
		from: [from],
		to: "requested",
		role: "operator",
		input: z.strictObject({}),
		lock: ({ record }) => `planes:model:${record.key}`,
		guard: send,
		data: ({ record, deps, input }) => ({
			...attempted(record, deps, accepted.get(input) ?? null, null),
			periodStart: from === "scheduled" ? deps.now().toISOString() : record.data.periodStart,
		}),
		event: "planes.mental_model.requested",
	});

export const mentalModelModule: FeatureModule = feature<ModelData>({
	id: MENTAL_MODEL,
	read: sharedRead,
	create: creation({
		role: "server",
		input: z.object({ bank: z.string().min(1).max(120), modelId: z.string().min(1).max(80) }),
		key: (input) => `${input.bank}/${input.modelId}`,
		guard: ({ input, deps }) => (configured(deps, input) ? null : "the model is not configured"),
		data: ({ input, deps }) => ({ ...input, periodStart: deps.now().toISOString(), dueAt: new Date(deps.now().getTime() + REFRESH_PERIOD_MS).toISOString(), attempt: null }),
	}),
	actions: {
		request: sent("scheduled"),
		retry: sent("failed"),
		fail: action({
			from: ["scheduled", "failed"],
			to: "failed",
			// Every failed retry is a new attempt, even with the same failure: its time spaces the next one.
			repeat: "move",
			role: "server",
			input: z.object({ failure: z.string().min(1).max(100) }),
			// A period starts with its first attempt, so an overdue model that fails is retried hourly instead of rescheduled at once.
			data: ({ record, deps, input }) => ({
				...attempted(record, deps, null, input.failure),
				periodStart: record.state === "scheduled" ? deps.now().toISOString() : record.data.periodStart,
			}),
			event: "planes.mental_model.failed",
		}),
		nextPeriod: action({
			from: ["requested", "failed"],
			to: "scheduled",
			role: "server",
			input: none,
			guard: ({ record, deps }) => (periodOver(deps, record.data) ? null : "the period has not ended"),
			data: ({ record }) => ({ ...record.data, dueAt: new Date(Date.parse(record.data.periodStart) + REFRESH_PERIOD_MS).toISOString() }),
		}),
		retire: action({
			from: ["scheduled", "failed", "requested"],
			to: "retired",
			role: "server",
			input: none,
			guard: ({ record, deps }) => (configured(deps, record.data) ? "the model is still configured" : null),
		}),
		revive: action({
			from: ["retired"],
			to: "scheduled",
			role: "server",
			input: none,
			guard: ({ record, deps }) => (configured(deps, record.data) ? null : "the model is not configured"),
			data: ({ record, deps }) => ({ ...record.data, periodStart: deps.now().toISOString(), dueAt: new Date(deps.now().getTime() + REFRESH_PERIOD_MS).toISOString(), attempt: null }),
		}),
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			await eachIsolated(context.deps.config.mentalModels.models, async (model) => {
				stored(await context.features.create(MENTAL_MODEL, { bank: model.bank, modelId: model.id }));
			});
			await eachIsolated(walkRecords<ModelData>(context, MENTAL_MODEL), async (record) => {
				const act = async (name: string) => stored(await context.features.act(MENTAL_MODEL, record.key, name)).state;
				let state = record.state;
				if (!configured(context.deps, record.data)) {
					if (state !== "retired") await act("retire");
					return;
				}
				if (state === "retired") state = await act("revive");
				else if (state !== "scheduled" && periodOver(context.deps, record.data)) state = await act("nextPeriod");
				if (state !== "scheduled" && state !== "failed") return;
				const outcome = await context.features.act(MENTAL_MODEL, record.key, state === "scheduled" ? "request" : "retry");
				if (outcome.ok || outcome.code !== "dataplane.refused") return;
				const failure = outcome.error.startsWith(REFUSED) ? outcome.error.slice(REFUSED.length) : null;
				if (failure !== null) stored(await context.features.act(MENTAL_MODEL, record.key, "fail", { failure }));
			});
		},
	},
});
