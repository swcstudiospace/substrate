/**
 * CF-CORE-04 held rollback adjudication. The server holds no project tree: a driver reports each project's current
 * tree hash, and the server compares it with the two snapshot trees recorded when the rollback was held.
 */
import { z } from "zod";
import type { RollbackHold, IsoTime } from "../../catalogue/core.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { ageSeconds, allLedger, allRecords, Empty, GitSha, Id, isoAt, LEDGER_DOWN, field, Short, actionOf } from "./shared.ts";

const HOLD = "CF-CORE-04";
const RECOVERY_LIMIT_SECONDS = 900;
const OPEN_STATES = ["held", "diagnosed", "approved", "recovering"] as const;

export type TreeVerdict = "target" | "backup" | "diverged";

export interface ProjectSnapshot {
	readonly path: string;
	readonly targetTree: string;
	readonly backupTree: string;
}

export interface HoldData extends Pick<RollbackHold, "intentId" | "checkpointId" | "backupCheckpointId"> {
	readonly store: string;
	readonly projects: readonly ProjectSnapshot[];
	readonly why: string;
	readonly diagnosis?: Readonly<Record<string, TreeVerdict>>;
	readonly action?: "complete" | "revert";
	readonly approvedBy?: string;
	readonly recoveringSince?: IsoTime;
}

const HoldInput = z.strictObject({
	intentId: Id,
	store: Id,
	checkpointId: Id,
	backupCheckpointId: Id,
	why: Short,
	projects: z.array(z.strictObject({ path: Short, targetTree: GitSha, backupTree: GitSha })).min(1).max(64),
});
type HoldInput = z.infer<typeof HoldInput>;

const Trees = z.strictObject({ trees: z.array(z.strictObject({ path: Short, tree: GitSha })).max(64) });
type Trees = z.infer<typeof Trees>;

/** Null when the ledger is down; whether every named checkpoint was recorded as a session checkpoint. */
async function checkpointsRecorded(context: ServerContext, ids: readonly string[]): Promise<boolean | null> {
	const events = await allLedger(context, { action: "session.checkpoint" });
	if (events === null) return null;
	const known = new Set(events.filter((event) => actionOf(event) === "session.checkpoint").map((event) => field(event, "ckpt_id")));
	return ids.every((id) => known.has(id));
}

/** Projects whose reported tree is not the one the approved action leaves behind; missing reports count. */
function unverified(data: HoldData, trees: Trees["trees"]): string[] {
	const reported = new Map(trees.map((entry) => [entry.path, entry.tree]));
	return data.projects.filter((project) => reported.get(project.path) !== (data.action === "revert" ? project.backupTree : project.targetTree)).map((project) => project.path);
}

function diagnose(data: HoldData, trees: Trees["trees"]): Record<string, TreeVerdict> {
	const reported = new Map(trees.map((entry) => [entry.path, entry.tree]));
	return Object.fromEntries(
		data.projects.map((project): [string, TreeVerdict] => {
			const tree = reported.get(project.path);
			return [project.path, tree === project.targetTree ? "target" : tree === project.backupTree ? "backup" : "diverged"];
		}),
	);
}

const stale = (context: ServerContext & { record: FeatureRecord<HoldData> }): boolean => {
	const since = context.record.data.recoveringSince;
	return since !== undefined && ageSeconds(context, since) > RECOVERY_LIMIT_SECONDS;
};

/** Held from a one-per-store check to the write it allows. */
const storeLock = (store: string): string => `core-rollback:${store}`;

const rollback = feature<HoldData>({
	id: HOLD,
	read: "surface",
	create: creation<HoldData, HoldInput>({
		role: "surface",
		input: HoldInput,
		key: (input) => `${input.intentId}|rollback`,
		lock: ({ input }) => storeLock(input.store),
		async guard(context) {
			const open = await allRecords<HoldData>(context, HOLD, { state: OPEN_STATES });
			const other = open.find((record) => record.data.store === context.input.store);
			if (other !== undefined) return `rollback ${other.data.intentId} of this store is still ${other.state}`;
			const recorded = await checkpointsRecorded(context, [context.input.checkpointId, context.input.backupCheckpointId]);
			if (recorded === null) return LEDGER_DOWN;
			return recorded ? null : "both checkpoints must be recorded in the ledger";
		},
		data: ({ input }) => ({
			intentId: input.intentId,
			store: input.store,
			checkpointId: input.checkpointId,
			backupCheckpointId: input.backupCheckpointId,
			why: input.why,
			projects: input.projects,
		}),
	}),
	actions: {
		diagnose: action<HoldData, Trees>({
			from: ["held"],
			to: "diagnosed",
			role: "surface",
			input: Trees,
			event: "core.rollback.diagnosed",
			guard({ record, input }) {
				const reported = new Set(input.trees.map((entry) => entry.path));
				const missing = record.data.projects.filter((project) => !reported.has(project.path));
				return missing.length === 0 ? null : `every project tree must be compared; missing: ${missing.map((project) => project.path).join(", ")}`;
			},
			data: ({ record, input }) => ({ ...record.data, diagnosis: diagnose(record.data, input.trees) }),
		}),
		approve: action<HoldData, { action: "complete" | "revert" }>({
			from: ["diagnosed"],
			to: "approved",
			role: "operator",
			input: z.strictObject({ action: z.enum(["complete", "revert"]) }),
			data: ({ record, actor, input }) => ({ ...record.data, action: input.action, approvedBy: actor.surface }),
		}),
		abandon: action<HoldData, Record<string, never>>({
			from: ["diagnosed"],
			to: "abandoned",
			role: "operator",
			input: Empty,
		}),
		recover: action<HoldData, Record<string, never>>({
			from: ["approved"],
			to: "recovering",
			role: "operator",
			input: Empty,
			lock: ({ record }) => storeLock(record.data.store),
			async guard(context) {
				const busy = await allRecords<HoldData>(context, HOLD, { state: "recovering" });
				return busy.some((record) => record.data.store === context.record.data.store) ? "another recovery holds the store lock" : null;
			},
			data: (context) => ({ ...context.record.data, recoveringSince: isoAt(context.deps.now()) }),
		}),
		verify: action<HoldData, Trees>({
			from: ["recovering"],
			to: "recovered",
			role: "operator",
			input: Trees,
			event: "core.rollback.recovered",
			guard({ record, input }) {
				const failed = unverified(record.data, input.trees);
				return failed.length === 0 ? null : `projects do not verify: ${failed.join(", ")}`;
			},
		}),
		fail: action<HoldData, Trees>({
			from: ["recovering"],
			to: "held",
			role: "operator",
			input: Trees,
			guard(context) {
				if (stale(context)) return null;
				return context.input.trees.length > 0 && unverified(context.record.data, context.input.trees).length > 0 ? null : "no verification has failed";
			},
			data({ record }) {
				const { recoveringSince: _r, action: _a, approvedBy: _b, diagnosis: _d, ...rest } = record.data;
				return rest;
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			const recovering = await allRecords<HoldData>(context, HOLD, { state: "recovering" });
			for (const record of recovering) await context.features.act(HOLD, record.key, "fail", { trees: [] });
		},
	},
});

export const rollbackModules: readonly FeatureModule[] = [rollback];
