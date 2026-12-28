/** CF-STEERING-05: the exactly-once export outbox. The exporter drives it; a claim it never finishes times out. */
import { z } from "zod";
import type { SteeringOutboxRow } from "../../catalogue/steering.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule } from "../../engine/types.ts";
import { ID, NONE, nowIso, records } from "./lib.ts";

const OUTBOX = "CF-STEERING-05";
export const EXPORT_MAX_ATTEMPTS = 5;
export const EXPORT_CLAIM_TIMEOUT_MS = 5 * 60_000;

/** The steering change a row carries: ids and states, never a command's payload. */
export interface ExportedCommand {
	commandId: string;
	targetSessionId: string;
	commandKind: string;
	state: string;
}

export type OutboxData = SteeringOutboxRow & { command: ExportedCommand | null; claimedAt: string | null; claimId: string | null };

const hash = z.string().regex(/^[a-f0-9]{64}$/);

const lapsed = (deps: FeatureDeps, data: OutboxData): boolean => data.claimedAt !== null && deps.now().getTime() - Date.parse(data.claimedAt) >= EXPORT_CLAIM_TIMEOUT_MS;

export const exportOutbox = feature<OutboxData>({
	id: OUTBOX,
	create: creation<OutboxData, { request_id: number; payload_hash: string; kind: OutboxData["kind"]; command?: ExportedCommand | undefined }>({
		role: "operator",
		input: z.object({
			request_id: z.number().int().nonnegative(),
			payload_hash: hash,
			kind: z.enum(["directive", "ack", "presence"]),
			command: z.object({ commandId: z.string().max(200), targetSessionId: z.string().max(200), commandKind: z.string().max(40), state: z.string().max(40) }).optional(),
		}),
		key: (input) => `${input.request_id}:${input.payload_hash}`,
		data: ({ input }) => ({
			requestId: input.request_id,
			kind: input.kind,
			payloadHash: input.payload_hash,
			command: input.command ?? null,
			attempts: 0,
			state: "pending",
			claimedAt: null,
			claimId: null,
		}),
	}),
	actions: {
		claim: action<OutboxData, { claim_id: string }>({
			from: ["pending"],
			to: "dispatched",
			role: "operator",
			input: z.object({ claim_id: ID }),
			data: ({ deps, record, input }) => ({ ...record.data, state: "dispatched", attempts: record.data.attempts + 1, claimedAt: nowIso(deps), claimId: input.claim_id }),
		}),
		commit: action<OutboxData, { payload_hash: string }>({
			from: ["dispatched"],
			to: "done",
			role: "operator",
			input: z.object({ payload_hash: hash }),
			guard: ({ record, input }) => (input.payload_hash === record.data.payloadHash ? null : "the committed payload is not the claimed one"),
			data: ({ record }) => ({ ...record.data, state: "done", claimedAt: null }),
			event: "steering.exported",
		}),
		reclaim: action<OutboxData, { attempt: number }>({
			from: ["dispatched"],
			to: "pending",
			role: "operator",
			input: z.object({ attempt: z.number().int() }),
			guard: ({ deps, record }) => {
				if (!lapsed(deps, record.data)) return "the claim has not timed out";
				return record.data.attempts < EXPORT_MAX_ATTEMPTS ? null : "attempts are exhausted";
			},
			data: ({ record }) => ({ ...record.data, state: "pending", claimedAt: null, claimId: null }),
		}),
		exhaust: action<OutboxData, unknown>({
			from: ["dispatched"],
			to: "failed",
			role: "operator",
			input: NONE,
			guard: ({ deps, record }) => (record.data.attempts >= EXPORT_MAX_ATTEMPTS && lapsed(deps, record.data) ? null : "attempts are not exhausted"),
			data: ({ record }) => ({ ...record.data, state: "failed", claimedAt: null }),
			event: "steering.export.failed",
		}),
		replay: action<OutboxData, { replay_id: string }>({
			from: ["failed"],
			to: "pending",
			role: "operator",
			input: z.object({ replay_id: ID }),
			data: ({ record }) => ({ ...record.data, state: "pending", attempts: 0, claimId: null }),
		}),
	},
	queries: {
		failed: query<unknown>({
			role: "operator",
			input: NONE,
			run: async (context) => (await records<OutboxData>(context, OUTBOX, { state: "failed" })).map((record) => record.data),
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for (const record of await records<OutboxData>(context, OUTBOX, { state: "dispatched" })) {
				if (!lapsed(context.deps, record.data)) continue;
				if (record.data.attempts >= EXPORT_MAX_ATTEMPTS) await context.features.act(OUTBOX, record.key, "exhaust");
				else await context.features.act(OUTBOX, record.key, "reclaim", { attempt: record.data.attempts });
			}
		},
	},
});

export const EXPORT_MODULES: readonly FeatureModule[] = [exportOutbox];
