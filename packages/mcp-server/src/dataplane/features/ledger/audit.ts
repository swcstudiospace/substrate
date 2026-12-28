/**
 * CF-LEDGER-07: the head of the MCP audit chain, committed into an hour of the ledger and so under its anchored root.
 */
import { ChainWalker, type AuditRecord, verifyAuditSegments, walkAuditFiles } from "@substrate/audit";
import { hourStart } from "@substrate/ledger";
import { z } from "zod";
import type { AuditHeadCommitment } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, query, type ServerContext, walkLedger, writerOf } from "../../engine/types.ts";
import { allRecords, anchoredHour, locate, noInput, operatorRead, refusal, step, zDigest } from "./common.ts";

export const AUDIT_HEAD_ACTION = "audit.head";

export interface HeadData extends AuditHeadCommitment {
	eventId: string | null;
	committedAt: string | null;
	divergence: string | null;
}

async function eachRecord(path: string, visit: (record: AuditRecord) => void, restart: () => void): Promise<void> {
	await walkAuditFiles(path, () => {
		// The walk starts over when the file rolls under it.
		restart();
		return { walker: new ChainWalker(), onRecord: visit };
	});
}

/** The last record of the whole chain on disk, or null when there is none. */
async function auditHead(path: string): Promise<AuditRecord | null> {
	const head: AuditRecord[] = [];
	await eachRecord(
		path,
		(record) => {
			head[0] = record;
		},
		() => {
			head.length = 0;
		},
	);
	return head[0] ?? null;
}

/** Why the chain on disk no longer extends a committed head, or null. Breaks after the head are not about it. */
export async function divergence(path: string, seq: number, hash: string): Promise<string | null> {
	const report = await verifyAuditSegments(path);
	if (!report.ok && (report.brokenAt === undefined || report.brokenAt < 0 || report.brokenAt <= seq)) return report.reason ?? "the chain does not verify";
	const found: string[] = [];
	await eachRecord(
		path,
		(record) => {
			if (record.seq === seq) found[0] = record.hash;
		},
		() => {
			found.length = 0;
		},
	);
	if (found[0] === undefined) return `record ${seq} is gone from the chain`;
	return found[0] === hash ? null : `record ${seq} was rewritten`;
}

/** The commitment note for a head, if the ledger holds it. */
async function headEvent(deps: FeatureDeps, data: HeadData) {
	for await (const event of walkLedger(deps, { action: AUDIT_HEAD_ACTION, surface: "substrate" }, Number.POSITIVE_INFINITY)) {
		if (event.payload["seq"] === data.seq && event.payload["head_hash"] === data.headHash && writerOf(event) === "server") return event;
	}
	return null;
}

async function commit(context: ServerContext, key: string, data: HeadData): Promise<void> {
	if ((await headEvent(context.deps, data)) === null) {
		const result = await context.deps.substrate.emit({
			surface: "substrate",
			kind: "note",
			summary: `audit chain head at record ${data.seq}`,
			session_id: "audit-head",
			idempotency_key: `audit-head:${data.seq}:${data.headHash.slice(0, 32)}`,
			action: AUDIT_HEAD_ACTION,
			payload: { action: AUDIT_HEAD_ACTION, seq: data.seq, head_hash: data.headHash },
		}, { writer: "server" });
		if (!result.stored) return;
	}
	await context.features.act("CF-LEDGER-07", key, "commit");
}

const headInput = z.strictObject({ seq: z.number().int().min(1), head_hash: zDigest });

export const auditHeads: FeatureModule = feature<HeadData>({
	id: "CF-LEDGER-07",
	read: operatorRead,
	create: creation<HeadData, z.infer<typeof headInput>>({
		role: "operator",
		input: headInput,
		key: (input) => `${input.seq}:${input.head_hash}`,
		guard: ({ deps, input }) => {
			const path = deps.config.audit.path;
			if (path === null) return "the audit chain has no path (SUBSTRATE_AUDIT_PATH): nothing is committed";
			return refusal(async () => ((await divergence(path, input.seq, input.head_hash)) === null ? null : "that is not a record of the audit chain"));
		},
		data: ({ deps, input }) => ({ headHash: input.head_hash, seq: input.seq, periodStartMs: hourStart(deps.now().getTime()), eventId: null, committedAt: null, divergence: null }),
		effect: (context) => commit(context, context.record.key, context.record.data),
	}),
	actions: {
		commit: action<HeadData, unknown>({
			from: ["captured"],
			to: "committed",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => refusal(async () => ((await headEvent(deps, record.data)) === null ? "the head has not entered the ledger" : null)),
			data: async ({ deps, record }) => {
				const event = await headEvent(deps, record.data);
				if (event === null) throw new Error("the commitment note is gone");
				return { ...record.data, eventId: event.id, committedAt: event.ts, periodStartMs: hourStart(Date.parse(event.ts)) };
			},
			event: "anchor.audit_head",
		}),
		anchor: action<HeadData, unknown>({
			from: ["committed"],
			to: "anchored",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => {
					const found = await locate(deps, record.data.eventId ?? "", [record.data.committedAt ?? record.updatedAt]);
					return found !== null && (await anchoredHour(deps, found.periodMs)) !== null ? null : "the commitment's hour is not anchored";
				}),
			data: async ({ deps, record }) => {
				const found = await locate(deps, record.data.eventId ?? "", [record.data.committedAt ?? record.updatedAt]);
				return { ...record.data, periodStartMs: found?.periodMs ?? record.data.periodStartMs };
			},
		}),
		diverge: action<HeadData, unknown>({
			from: ["anchored"],
			to: "diverged",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => {
				const path = deps.config.audit.path;
				if (path === null) return "the audit chain has no path";
				return refusal(async () => ((await divergence(path, record.data.seq, record.data.headHash)) === null ? "the chain still extends the head" : null));
			},
			data: async ({ deps, record }) => ({ ...record.data, divergence: deps.config.audit.path === null ? null : await divergence(deps.config.audit.path, record.data.seq, record.data.headHash) }),
			event: "audit.diverged",
		}),
	},
	queries: {
		status: query({
			role: "operator",
			input: noInput,
			run: async (context) => {
				const { deps } = context;
				const latest = (await allRecords<HeadData>(context, "CF-LEDGER-07")).toSorted((a, b) => b.data.seq - a.data.seq)[0] ?? null;
				return { commitment: deps.config.audit.path === null ? "none: the audit path is unset or the chain is memory-only" : "active", latest: latest === null ? null : { state: latest.state, ...latest.data } };
			},
		}),
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			const path = context.deps.config.audit.path;
			if (path === null) return;
			const head = await auditHead(path);
			// The same head replays its record, so an idle hour commits nothing new.
			if (head !== null) await context.features.create("CF-LEDGER-07", { seq: head.seq, head_hash: head.hash });
			for (const record of await allRecords<HeadData>(context, "CF-LEDGER-07", { state: ["captured", "committed", "anchored"] })) {
				if (record.state === "captured") await commit(context, record.key, record.data);
				else await step(context.features, "CF-LEDGER-07", record.key, record.state === "committed" ? ["anchor"] : ["diverge"]);
			}
		},
	},
});
