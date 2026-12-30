/** CF-PLANES-04 lease transition repair, CF-PLANES-05 late memory attestation and CF-PLANES-08 online drift repair. */
import { z } from "zod";
import { contentHash, HASH_TENANT, HASH_VERSION_MARKER } from "../../../memory-write.ts";
import type { MemoryEntry, Surface } from "../../../types.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkLedger, walkRecords, writerOf } from "../../engine/types.ts";
import type { LeaseTransitionRepair, MemoryAuditReattestation, MemoryDriftRepair } from "../../catalogue/planes.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { auditedEntries } from "./audit.ts";
import { differs, type Hold, ledgerHold, type NodeRow, rowHold } from "./lease-view.ts";
import { type DriftFinding, planesPort } from "./port.ts";
import { DISCREPANCY, type DiscrepancyData } from "./reconcile.ts";
import { appendServer, eachIsolated, keyPart, operatorRead, sha, sharedRead, stored } from "./shared.ts";

export const LEASE_REPAIR = "CF-PLANES-04";
export const ATTESTATION = "CF-PLANES-05";
export const DRIFT_REPAIR = "CF-PLANES-08";
const none = z.object({});
const id = z.string().min(1).max(128);

// ---------------------------------------------------------------------------
// CF-PLANES-04
// ---------------------------------------------------------------------------

export interface RepairData extends LeaseTransitionRepair {
	readonly indexSession: string | null;
	readonly ledgerSession: string | null;
}

/** The node's row in the index. Read only. Throws when there is no index or no such node. */
async function nodeRow(deps: FeatureDeps, graphId: string, nodeId: string): Promise<NodeRow> {
	const index = deps.substrate.index;
	if (index === null) throw new Error("no index database");
	const [row] = await index.reconcileHolds([{ graph_id: graphId, node_id: nodeId }]);
	if (row === undefined) throw new Error(`the index has no node ${graphId}/${nodeId}`);
	return row;
}

const repairKey = (data: Pick<LeaseTransitionRepair, "graphId" | "nodeId" | "leaseEpoch">): string => `${data.graphId}/${data.nodeId}/${data.leaseEpoch}`;

async function correctiveEvent(deps: FeatureDeps, data: RepairData): Promise<string | null> {
	const key = repairKey(data);
	// A repair key in a client's own event proves nothing was appended.
	for await (const event of walkLedger(deps, { graph_id: data.graphId, node_id: data.nodeId })) if (event.payload["repair_key"] === key && writerOf(event) === "server") return event.id;
	return null;
}

/** Appends the one corrective lease event naming the index's holder and epoch; a repeat finds the first. */
async function appendCorrective(context: ServerContext, data: RepairData, index: Hold | null): Promise<void> {
	if ((await correctiveEvent(context.deps, data)) !== null) return;
	const surface = (index?.surface ?? data.ledgerHolder ?? "substrate") as Surface;
	const session = index?.session_id ?? data.ledgerSession;
	const verb = index === null ? "released" : "granted";
	await appendServer(context, {
		surface,
		kind: index === null ? "note" : "claim",
		...(session ? { session_id: session } : {}),
		graph_id: data.graphId,
		node_id: data.nodeId,
		summary: `corrective lease event: ${data.graphId}/${data.nodeId} ${verb} as the index shows`,
		payload: { action: verb, lease_epoch: data.leaseEpoch, repair_key: repairKey(data), corrective: true },
		idempotency_key: `planes.lease_repair.${sha(repairKey(data)).slice(0, 32)}`,
	});
}

const epochMoved = async (deps: FeatureDeps, data: RepairData): Promise<boolean> => Number((await nodeRow(deps, data.graphId, data.nodeId)).lease_epoch) !== data.leaseEpoch;

export const leaseRepairModule: FeatureModule = feature<RepairData>({
	id: LEASE_REPAIR,
	read: sharedRead,
	create: creation({
		role: "operator",
		input: z.object({ graphId: id, nodeId: id, leaseEpoch: z.number().int().min(0) }),
		key: repairKey,
		guard: async ({ input, deps }) => {
			const row = await nodeRow(deps, input.graphId, input.nodeId);
			if (Number(row.lease_epoch) !== input.leaseEpoch) return `the index is at lease epoch ${row.lease_epoch}`;
			return differs((await ledgerHold(deps, input.graphId, input.nodeId)) ?? null, rowHold(row)) ? null : "ledger and index agree for this node";
		},
		data: async ({ input, deps }) => {
			const index = rowHold(await nodeRow(deps, input.graphId, input.nodeId));
			const ledger = (await ledgerHold(deps, input.graphId, input.nodeId)) ?? null;
			return {
				...input,
				indexHolder: index?.surface ?? null,
				indexSession: index?.session_id ?? null,
				ledgerHolder: ledger?.surface ?? null,
				ledgerSession: ledger?.session_id ?? null,
				correctiveEventId: null,
			};
		},
	}),
	actions: {
		approve: action({
			from: ["proposed"],
			to: "approved",
			role: "surface",
			input: none,
			guard: async ({ record, actor, deps }) => {
				if (actor.surface === record.owner) return "the proposer may not approve";
				if (!actor.isOperator && actor.surface !== record.data.indexHolder) return "an operator or the holding surface approves";
				const row = await nodeRow(deps, record.data.graphId, record.data.nodeId);
				if (Number(row.lease_epoch) !== record.data.leaseEpoch) return "the index lease epoch has moved";
				const index = rowHold(row);
				const ledger = (await ledgerHold(deps, record.data.graphId, record.data.nodeId)) ?? null;
				const same = (index?.surface ?? null) === record.data.indexHolder && (ledger?.surface ?? null) === record.data.ledgerHolder;
				return same && differs(ledger, index) ? null : "the drift no longer reads the same";
			},
			effect: async (context) => {
				stored(await context.features.act(LEASE_REPAIR, context.record.key, "append"));
			},
		}),
		supersede: action({
			from: ["proposed", "approved"],
			to: "superseded",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => ((await epochMoved(deps, record.data)) ? null : "the index lease epoch has not moved"),
		}),
		append: action({
			from: ["approved"],
			to: "appended",
			role: "server",
			input: none,
			lock: ({ record }) => `planes:lease:${record.data.graphId}/${record.data.nodeId}`,
			guard: async (context) => {
				const { record, deps } = context;
				const row = await nodeRow(deps, record.data.graphId, record.data.nodeId);
				if (Number(row.lease_epoch) !== record.data.leaseEpoch) return "the index lease epoch has moved";
				await appendCorrective(context, record.data, rowHold(row));
				return null;
			},
			data: async ({ record, deps }) => ({ ...record.data, correctiveEventId: await correctiveEvent(deps, record.data) }),
			event: "planes.lease_repair.appended",
		}),
		verify: action({
			from: ["appended"],
			to: "verified",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => {
				const row = await nodeRow(deps, record.data.graphId, record.data.nodeId);
				const ledger = (await ledgerHold(deps, record.data.graphId, record.data.nodeId)) ?? null;
				return differs(ledger, rowHold(row)) ? "ledger and index still disagree" : null;
			},
			event: "planes.lease_repair.verified",
		}),
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			await eachIsolated(walkRecords<RepairData>(context, LEASE_REPAIR, { state: ["proposed", "approved", "appended"] }), async (record) => {
				const act = async (name: string) => stored(await context.features.act(LEASE_REPAIR, record.key, name));
				if (record.state === "appended") await act("verify");
				else if (await epochMoved(context.deps, record.data)) await act("supersede");
				else if (record.state === "approved") await act("append");
			});
		},
	},
});

// ---------------------------------------------------------------------------
// CF-PLANES-05
// ---------------------------------------------------------------------------

export interface AttestationData extends MemoryAuditReattestation {
	readonly ruling: { readonly by: string; readonly reason: string } | null;
}

/** Findings looked at, and records moved, per sweep run: each may read the ledger back to the entry's creation. */
export const ATTESTATIONS_PER_RUN = 25;
/** How long each half of a run may spend on those reads. */
const ATTESTATION_BUDGET_MS = 20_000;
const unattestedFindings = budgetedRotation<DiscrepancyData>(DISCREPANCY, { state: ["open", "acknowledged", "reopened"], keyPrefix: "memory/" }, ATTESTATIONS_PER_RUN);
const unfinishedAttestations = budgetedRotation<AttestationData>(ATTESTATION, { state: ["detected", "attested"] }, ATTESTATIONS_PER_RUN);
/** Entries whose findings were seen audited. The ledger only grows, so each is looked for once a process. */
const auditedFindings = new WeakMap<FeatureDeps, Set<string>>();

function hashMatches(entry: MemoryEntry, recorded: string): boolean {
	const base = { scope: entry.scope, kind: entry.kind, subject: entry.subject ?? null, text: entry.text, writer: entry.writer };
	return recorded === contentHash(base) || recorded === contentHash({ ...base, hv: HASH_VERSION_MARKER, tenant: HASH_TENANT });
}

async function entryOf(deps: FeatureDeps, entryId: string): Promise<MemoryEntry | null> {
	if (deps.substrate.index === null) throw new Error("no index database");
	return deps.substrate.index.readEntry(entryId);
}

/** The accepted audit event of an entry, on time or late, or null. */
async function auditEvent(deps: FeatureDeps, data: Pick<MemoryAuditReattestation, "entryId" | "entryCreatedAt">): Promise<string | null> {
	return (await auditedEntries(deps, data.entryCreatedAt, data.entryCreatedAt)).get(data.entryId) ?? null;
}

async function attest(context: ServerContext, data: AttestationData, late: "matched" | "ruled"): Promise<void> {
	if ((await auditEvent(context.deps, data)) !== null) return;
	await appendServer(context, {
		kind: "note",
		action: "planes.attestation.recorded",
		summary: `late attestation of memory entry ${data.entryId}, written ${data.entryCreatedAt}`,
		payload: {
			action: "planes.attestation.recorded",
			outcome: "accepted",
			entry_id: data.entryId,
			content_hash: data.contentHash,
			writer: data.writer,
			late: true,
			basis: late,
			entry_created_at: data.entryCreatedAt,
		},
		idempotency_key: `planes.attestation.${sha(`${data.entryId}/${data.contentHash}`).slice(0, 32)}`,
	});
}

export const attestationModule: FeatureModule = feature<AttestationData>({
	id: ATTESTATION,
	read: operatorRead,
	create: creation({
		role: "server",
		input: z.object({ entryId: id, contentHash: id }),
		key: (input) => `${input.entryId}/${input.contentHash}`,
		guard: async ({ input, deps }) => {
			const entry = await entryOf(deps, input.entryId);
			if (entry === null) return "the index has no such entry";
			if (entry.entry_hash !== input.contentHash) return "the row's recorded hash differs";
			return (await auditEvent(deps, { entryId: entry.id, entryCreatedAt: entry.created })) === null ? null : "the entry already has an accepted audit event";
		},
		data: async ({ input, deps }) => {
			const entry = await entryOf(deps, input.entryId);
			if (entry === null) throw new Error("the entry is gone");
			return { entryId: entry.id, contentHash: input.contentHash, writer: entry.writer, entryCreatedAt: entry.created, attestationEventId: null, ruling: null };
		},
	}),
	actions: {
		attest: action({
			from: ["detected"],
			to: "attested",
			role: "server",
			input: none,
			guard: async (context) => {
				const { record, deps } = context;
				const entry = await entryOf(deps, record.data.entryId);
				if (entry === null || !hashMatches(entry, record.data.contentHash)) return "the content no longer matches the recorded hash";
				await attest(context, record.data, "matched");
				return null;
			},
			data: async ({ record, deps }) => ({ ...record.data, attestationEventId: await auditEvent(deps, record.data) }),
		}),
		quarantine: action({
			from: ["detected"],
			to: "quarantined",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => {
				const entry = await entryOf(deps, record.data.entryId);
				return entry !== null && !hashMatches(entry, record.data.contentHash) ? null : "the content does not differ from the recorded hash";
			},
			event: "planes.attestation.quarantined",
		}),
		rule: action({
			from: ["quarantined"],
			to: "attested",
			role: "operator",
			input: z.object({ reason: z.string().min(1).max(500) }),
			guard: async (context) => {
				await attest(context, context.record.data, "ruled");
				return null;
			},
			data: async ({ record, input, actor, deps }) => ({ ...record.data, attestationEventId: await auditEvent(deps, record.data), ruling: { by: actor.surface, reason: input.reason } }),
		}),
		verify: action({
			from: ["attested"],
			to: "verified",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => ((await auditEvent(deps, record.data)) === null ? "the ledger does not return the attestation" : null),
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const act = async (key: string, name: string) => stored(await context.features.act<AttestationData>(ATTESTATION, key, name));
			const judge = async (record: FeatureRecord<AttestationData>) => {
				const entry = await entryOf(context.deps, record.data.entryId);
				if (entry !== null) await act(record.key, hashMatches(entry, record.data.contentHash) ? "attest" : "quarantine");
			};
			const audited = auditedFindings.get(context.deps) ?? new Set<string>();
			auditedFindings.set(context.deps, audited);
			await unattestedFindings(context, deadline(context.deps, ATTESTATION_BUDGET_MS), async (finding) => {
				if (audited.has(finding.data.key)) return;
				const entry = await entryOf(context.deps, finding.data.key);
				if (entry?.entry_hash === undefined) return;
				const key = `${entry.id}/${entry.entry_hash}`;
				if ((await context.features.get(ATTESTATION, key)) !== null) return;
				if ((await auditEvent(context.deps, { entryId: entry.id, entryCreatedAt: entry.created })) !== null) {
					audited.add(finding.data.key);
					return;
				}
				stored(await context.features.create(ATTESTATION, { entryId: entry.id, contentHash: entry.entry_hash }));
			});
			await unfinishedAttestations(context, deadline(context.deps, ATTESTATION_BUDGET_MS), async (record) => {
				if (record.state === "detected") await judge(record);
				else await act(record.key, "verify");
			});
		},
	},
});

// ---------------------------------------------------------------------------
// CF-PLANES-08
// ---------------------------------------------------------------------------

export interface DriftData extends MemoryDriftRepair {
	readonly refusal: string | null;
}

const driftFinding = (data: DriftData): DriftFinding => ({ entryId: data.entryId, documentId: data.documentId, bank: data.bank, code: data.code, observedHash: data.observedHash });

async function driftHolds(deps: FeatureDeps, data: DriftData): Promise<boolean | null> {
	const found = await planesPort(deps).drift?.inspect(driftFinding(data));
	return found === undefined ? null : found.holds;
}

/** Whether a repair that would write this entry's text must not: it was forgotten or superseded meanwhile. */
async function withdrawn(deps: FeatureDeps, data: DriftData): Promise<boolean> {
	if (data.code !== "index_entry_missing_in_plane") return false;
	const entry = await entryOf(deps, data.entryId);
	return entry === null || entry.superseded_by !== undefined;
}

/** Runs a queued repair once and records how it ended. A plane that does not answer leaves it queued. */
async function runRepair(context: ServerContext, key: string): Promise<void> {
	await context.lock(`planes:drift:${key}`, async () => {
		const record = await context.features.get<DriftData>(DRIFT_REPAIR, key);
		const port = planesPort(context.deps).drift;
		if (record === null || record.state !== "queued" || port === undefined) return;
		if (await withdrawn(context.deps, record.data)) {
			stored(await context.features.act(DRIFT_REPAIR, key, "withdraw"));
			return;
		}
		const result = await port.apply(driftFinding(record.data));
		if (result === "applied") stored(await context.features.act(DRIFT_REPAIR, key, "applied"));
		else if (typeof result === "string") stored(await context.features.act(DRIFT_REPAIR, key, "withdraw"));
		else stored(await context.features.act(DRIFT_REPAIR, key, "fail", { reason: result.refused.slice(0, 300) }));
	});
}

export const driftRepairModule: FeatureModule = feature<DriftData>({
	id: DRIFT_REPAIR,
	read: operatorRead,
	create: creation({
		role: "operator",
		input: z.object({
			entryId: z.string().max(128),
			documentId: z.string().min(1).max(200),
			bank: z.string().min(1).max(120),
			code: z.enum(["index_entry_missing_in_plane", "forgotten_entry_in_plane", "plane_document_orphan"]),
			observedHash: z.string().max(128).nullable().default(null),
			confirmOrphanDelete: z.boolean().default(false),
		}),
		key: (input) => `${keyPart(input.documentId)}/${input.code}/${input.observedHash ?? "-"}`,
		guard: ({ input }) => (input.code === "plane_document_orphan" && !input.confirmOrphanDelete ? "deleting an orphan document needs confirmOrphanDelete" : null),
		data: ({ input }) => {
			const { confirmOrphanDelete: _confirm, ...finding } = input;
			return { ...finding, refusal: null };
		},
	}),
	actions: {
		queue: action({
			from: ["found"],
			to: "queued",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => ((await driftHolds(deps, record.data)) === true ? null : "the finding does not read as holding"),
		}),
		skipStale: action({
			from: ["found"],
			to: "skipped",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => ((await driftHolds(deps, record.data)) === false ? null : "the finding still holds or cannot be read"),
			event: "planes.drift_repair.skipped",
		}),
		applied: action({ from: ["queued"], to: "applied", role: "server", input: none, event: "planes.drift_repair.applied" }),
		withdraw: action({ from: ["queued"], to: "skipped", role: "server", input: none, event: "planes.drift_repair.skipped" }),
		fail: action({
			from: ["queued"],
			to: "failed",
			role: "server",
			input: z.object({ reason: z.string().max(300) }),
			data: ({ record, input }) => ({ ...record.data, refusal: input.reason }),
			event: "planes.drift_repair.failed",
		}),
		retry: action({ from: ["failed"], to: "queued", role: "operator", input: none, data: ({ record }) => ({ ...record.data, refusal: null }) }),
		verify: action({
			from: ["applied"],
			to: "verified",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => ((await driftHolds(deps, record.data)) === false ? null : "the document does not yet agree with the index"),
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			await eachIsolated(walkRecords<DriftData>(context, DRIFT_REPAIR, { state: ["found", "queued", "applied"] }), async (record) => {
				let state = record.state;
				if (state === "found") {
					const holds = await driftHolds(context.deps, record.data);
					if (holds === null) return;
					state = stored(await context.features.act(DRIFT_REPAIR, record.key, holds ? "queue" : "skipStale")).state;
				}
				if (state === "queued") await runRepair(context, record.key);
				const now = await context.features.get(DRIFT_REPAIR, record.key);
				if (now?.state === "applied") stored(await context.features.act(DRIFT_REPAIR, record.key, "verify"));
			});
		},
	},
});
