/** CF-SWARM-03: per-host task transitions drained, in order, into the fleet-wide history. */
import { z } from "zod";
import type { SwarmExportCursor, SwarmTransitionRecord } from "../../catalogue/swarm.ts";
import { action, creation, feature, query } from "../../engine/types.ts";
import type { FeatureDeps, FeatureRecord, ServerContext } from "../../engine/types.ts";
import { everyRecord } from "./shared.ts";

const ID = "CF-SWARM-03";
const FUTURE_SKEW_MS = 300_000;
const FINAL = new Set(["exported", "dead_lettered"]);
const OPEN = ["pending", "exporting"] as const;

export interface TransitionData extends SwarmTransitionRecord {
	readonly store: string;
	readonly exportedAt?: string;
	readonly rejected?: string;
}

const name = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const INPUT = z.object({
	host: name,
	store: name,
	taskId: z.string().min(1).max(128),
	seq: z.number().int().min(1),
	/* Contents are judged at export, so a bad row is kept and dead-lettered instead of lost at the door. */
	from: z.string().max(64),
	to: z.string().max(64),
	event: z.string().max(64),
	actor: z.string().max(128),
	at: z.string().max(40),
});
const NONE = z.object({}).strict();

const prefix = (data: Pick<TransitionData, "host" | "store">): string => `${data.host}/${data.store}/`;

function invalidity(data: TransitionData, now: Date): string | null {
	if (data.from === "" || data.to === "" || data.event === "" || data.actor === "") return "from, to, event and actor are required";
	if (data.from === data.to) return "the row does not change state";
	const at = Date.parse(data.at);
	if (Number.isNaN(at)) return "at is not a time";
	if (at > now.getTime() + FUTURE_SKEW_MS) return "at is in the future";
	return null;
}

async function reachable(deps: FeatureDeps): Promise<boolean> {
	if (deps.sql === null) return false;
	try {
		await deps.sql`select 1`;
		return true;
	} catch {
		return false;
	}
}

/** Writes the row into the fleet history; storing it again is a no-op. False when the destination does not take it. */
async function insert(deps: FeatureDeps, data: TransitionData): Promise<boolean> {
	if (deps.sql === null) return false;
	try {
		await deps.sql`
			insert into swarm_task_transitions (host, store, seq, task_id, from_state, to_state, event, actor, moved_at, exported_at)
			values (${data.host}, ${data.store}, ${data.seq}, ${data.taskId}, ${data.from}, ${data.to}, ${data.event}, ${data.actor},
				${new Date(data.at).toISOString()}::timestamptz, ${deps.now().toISOString()}::timestamptz)
			on conflict (host, store, seq) do nothing`;
		return true;
	} catch {
		return false;
	}
}

/**
 * A row is taken only after every earlier row of its host and store is exported or dead-lettered. The server takes rows
 * only from its drain, which already orders the whole stream, so it pays for the previous row's check alone.
 */
async function outOfOrder(context: Pick<ServerContext, "features" | "deps">, record: FeatureRecord<TransitionData>, isServer: boolean): Promise<string | null> {
	const { data } = record;
	const previous = await context.features.get<TransitionData>(ID, `${prefix(data)}${data.seq - 1}`);
	if (previous !== null && !FINAL.has(previous.state)) return `seq ${data.seq - 1} is not exported yet`;
	if (isServer) return null;
	const open = await everyRecord<TransitionData>(context, ID, { state: OPEN, keyPrefix: prefix(data) });
	const earlier = open.find((other) => other.data.seq < data.seq);
	return earlier === undefined ? null : `seq ${earlier.data.seq} is not exported yet`;
}

async function drain(context: ServerContext): Promise<void> {
	const { features, deps } = context;
	const open = await everyRecord<TransitionData>(context, ID, { state: OPEN });
	open.sort((a, b) => prefix(a.data).localeCompare(prefix(b.data)) || a.data.seq - b.data.seq);
	const stalled = new Set<string>();
	for (const record of open) {
		const stream = prefix(record.data);
		if (stalled.has(stream)) continue;
		if (record.state === "pending" && !(await features.act(ID, record.key, "take")).ok) {
			stalled.add(stream);
			continue;
		}
		if (invalidity(record.data, deps.now()) !== null) {
			if (!(await features.act(ID, record.key, "reject")).ok) stalled.add(stream);
		} else if (!(await features.act(ID, record.key, "commit")).ok) {
			await features.act(ID, record.key, "defer");
			stalled.add(stream);
		}
	}
}

export const transitionExport = feature<TransitionData>({
	id: ID,
	create: creation<TransitionData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		key: (input) => `${prefix(input)}${input.seq}`,
		/* A host belongs to the surface that wrote its first row, so a principal only appends under its own host name. */
		guard: async ({ input, actor, features }) => {
			if (actor.isOperator || actor.isServer) return null;
			const [first] = await features.list<TransitionData>(ID, { keyPrefix: `${input.host}/`, order: "oldest", limit: 1 });
			return first === undefined || first.owner === actor.surface ? null : `host ${input.host} belongs to another principal`;
		},
		data: ({ input }) => ({ ...input }),
	}),
	actions: {
		take: action<TransitionData, z.infer<typeof NONE>>({
			from: ["pending"],
			to: "exporting",
			role: "owner",
			input: NONE,
			guard: ({ features, deps, record, actor }) => outOfOrder({ features, deps }, record, actor.isServer),
		}),
		commit: action<TransitionData, z.infer<typeof NONE>>({
			from: ["exporting"],
			to: "exported",
			role: "owner",
			input: NONE,
			guard: async ({ record, deps }) => {
				const invalid = invalidity(record.data, deps.now());
				if (invalid !== null) return `the row is invalid: ${invalid}`;
				/* Stored before the move, so a row is never reported exported without being in the history. */
				return (await insert(deps, record.data)) ? null : "the destination is unreachable";
			},
			data: ({ record, deps }) => ({ ...record.data, exportedAt: deps.now().toISOString() }),
			event: "swarm.transition.exported",
		}),
		defer: action<TransitionData, z.infer<typeof NONE>>({
			from: ["exporting"],
			to: "pending",
			role: "owner",
			input: NONE,
			guard: async ({ deps }) => ((await reachable(deps)) ? "the destination answers; commit the row" : null),
		}),
		reject: action<TransitionData, z.infer<typeof NONE>>({
			from: ["exporting"],
			to: "dead_lettered",
			role: "owner",
			input: NONE,
			guard: ({ record, deps }) => (invalidity(record.data, deps.now()) === null ? "the row is valid" : null),
			data: ({ record, deps }) => ({ ...record.data, rejected: invalidity(record.data, deps.now()) ?? "invalid" }),
		}),
	},
	queries: {
		cursor: query<{ host: string; store: string }>({
			role: "surface",
			input: z.object({ host: name, store: name }),
			run: async ({ input, features }): Promise<SwarmExportCursor> => {
				const done = await features.list<TransitionData>(ID, { state: [...FINAL], keyPrefix: prefix(input), limit: 500 });
				const last = done.reduce<FeatureRecord<TransitionData> | null>((best, record) => (best === null || record.data.seq > best.data.seq ? record : best), null);
				return { host: input.host, store: input.store, lastSeq: last?.data.seq ?? 0, updatedAt: last?.updatedAt ?? "" };
			},
		}),
	},
	sweep: { everySeconds: 15, run: drain },
});
