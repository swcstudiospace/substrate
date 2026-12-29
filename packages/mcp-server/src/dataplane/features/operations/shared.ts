/** Shared by the operations features: host reports on the ledger, who is trusted to make them, and small helpers. */
import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import { walkLedger, writerOf, type Actor, type FeatureDeps, type LedgerFilter, type ServerContext } from "../../engine/types.ts";

/** A host, unit, timer or dataset name. No `|`, which separates the parts of a record key. */
export const Name = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/);
export const Commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const Iso = z.iso.datetime({ offset: true });
export const Reason = z.string().min(1).max(400);
export const Empty = z.strictObject({});
export type Empty = z.infer<typeof Empty>;

export const F = {
	deploy: "CF-OPERATIONS-01",
	gate: "CF-OPERATIONS-02",
	rollback: "CF-OPERATIONS-03",
	bake: "CF-OPERATIONS-04",
	freeze: "CF-OPERATIONS-05",
	maintenance: "CF-OPERATIONS-06",
	alert: "CF-OPERATIONS-07",
	incident: "CF-OPERATIONS-08",
	job: "CF-OPERATIONS-09",
	unit: "CF-OPERATIONS-10",
	htil: "CF-OPERATIONS-11",
	backup: "CF-OPERATIONS-12",
	restore: "CF-OPERATIONS-13",
	coverage: "CF-OPERATIONS-14",
	recovery: "CF-OPERATIONS-15",
	disk: "CF-OPERATIONS-16",
} as const;

/** Ledger actions the host jobs report with; only the substrate surface's or the server's are believed. */
export const REPORT = {
	unitRun: "operations.unit.run",
	unitDigests: "operations.unit.digests",
	hostUnits: "operations.host.units",
	backupListing: "operations.backup.listing",
	disk: "operations.disk.measured",
} as const;

export const UnitRunReport = z.object({ host: Name, unit: Name, timer: Name.optional(), result: z.string().min(1).max(64), startedAt: Iso.optional(), finishedAt: Iso });
export type UnitRunReport = z.infer<typeof UnitRunReport>;
export const UnitFile = z.strictObject({ path: z.string().min(1).max(256), releaseSha256: Sha256.nullable(), installedSha256: Sha256.nullable() });
export const DigestReport = z.object({ host: Name, unit: Name, commit: Commit, readable: z.boolean().default(true), files: z.array(UnitFile).max(32) });
export type DigestReport = z.infer<typeof DigestReport>;
export const HostUnitsReport = z.object({ host: Name, restarts: z.number().int().min(0) });
export const ListingReport = z.object({
	remoteHost: Name,
	entries: z.array(z.object({ blob: Name, sha256: Sha256.nullable() })).max(500),
	pruned: z.array(Name).max(500).default([]),
});
export type ListingReport = z.infer<typeof ListingReport>;
export const ReclaimStepInput = z.strictObject({
	category: z.enum(["release", "docker-image", "build-cache", "journal", "state-child"]),
	target: z.string().min(1).max(256).refine((target) => !/mcp-audit|volume/i.test(target), "audit segments and volumes are never reclaimed"),
	estimatedBytes: z.number().int().min(0),
});
export const DiskReport = z.object({ host: Name, freeBytes: z.number().int().min(0), floorBytes: z.number().int().min(0), steps: z.array(ReclaimStepInput).max(64) });

/** The substrate surface is the host's own jobs (deploy script, doctor, backup); the server acts as it too. */
export const hostJob = (actor: Actor): boolean => actor.isServer || actor.surface === "substrate";

export const trusted = (event: SubstrateEvent): boolean => {
	const writer = writerOf(event);
	return writer === "server" || writer === "substrate";
};

export interface Reported<T> {
	readonly event: SubstrateEvent;
	readonly report: T;
}

/** Every believable, well-formed report of one action, newest first. */
export async function* reports<T>(deps: Pick<FeatureDeps, "ledger">, action: string, schema: z.ZodType<T>, filter: Omit<LedgerFilter, "limit" | "action"> = {}): AsyncGenerator<Reported<T>> {
	for await (const event of walkLedger(deps, { ...filter, action })) {
		if (!trusted(event)) continue;
		const parsed = schema.safeParse(event.payload);
		if (parsed.success) yield { event, report: parsed.data };
	}
}

export async function latestReport<T>(deps: Pick<FeatureDeps, "ledger">, action: string, schema: z.ZodType<T>, wanted: (report: T) => boolean): Promise<Reported<T> | null> {
	for await (const found of reports(deps, action, schema)) if (wanted(found.report)) return found;
	return null;
}

export const SloTransition = z.object({ objective: z.string().min(1).max(128), state: z.enum(["breached", "open", "recovered"]) });
export type SloTransition = z.infer<typeof SloTransition>;

/** The latest transition of every objective at or before `until` (now when absent). */
export async function latestTransitions(deps: Pick<FeatureDeps, "ledger">, until?: string): Promise<Map<string, Reported<SloTransition>>> {
	const latest = new Map<string, Reported<SloTransition>>();
	for await (const found of reports(deps, "slo.transition", SloTransition, until === undefined ? {} : { until })) {
		if (!latest.has(found.report.objective)) latest.set(found.report.objective, found);
	}
	return latest;
}

export const iso = (context: Pick<ServerContext, "deps">, plusSeconds = 0): string => new Date(context.deps.now().getTime() + plusSeconds * 1000).toISOString();
export const secondsSince = (context: Pick<ServerContext, "deps">, at: string): number => (context.deps.now().getTime() - Date.parse(at)) / 1000;

/** A warning the server says in its own words. A ledger that does not take it throws, so the caller counts it. */
export async function warn(context: Pick<ServerContext, "deps">, summary: string, payload: Record<string, unknown>): Promise<void> {
	await context.deps.substrate.emit({ surface: "substrate", kind: "warning", summary: summary.slice(0, 200), payload: { runtime: "operations", ...payload } }, { writer: "server" });
}
