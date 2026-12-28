/**
 * CF-LAKEHOUSE-04: objects no retained snapshot names. A suspect waits out the grace period, a quarantined object waits out the hold,
 * and only an operator deletes. The ledger archive's prefix is never a candidate, and a partial listing aborts the run.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { normalizePrefix } from "../../../blob-store-s3.ts";
import { loadFabricDataplaneSettings } from "../../../config.ts";
import { ICEBERG_TABLES } from "../../../planes/iceberg-schema.ts";
import type { OrphanCandidate } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { TOOL_RECEIPTS } from "./receipt-rows.ts";
import { DAY_MS, F, guarded, Instant, NoInput, type Ports, Unavailable } from "./shared.ts";

export interface OrphanData extends OrphanCandidate {
	readonly quarantinedAt: string | null;
	/** The operator who claimed it for a restore; a claimed object is not suspected again. */
	readonly claimedBy: string | null;
}

const GRACE_MS = 3 * DAY_MS;
const HOLD_MS = 7 * DAY_MS;
/** The most new candidates one sweep records. */
const MAX_NEW = 200;
/** Only what the substrate's writer writes; the catalog's own metadata files are the catalog's to remove. */
const WRITTEN = /\/(?:data\/[^/]+\.parquet|metadata\/[^/]+\.avro)$/;

const objectId = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 32);

interface Scan {
	/** Every key a retained snapshot of any table names. */
	readonly referenced: ReadonlySet<string>;
	/** Written objects under a table that no snapshot names, key to bytes. */
	readonly unreferenced: ReadonlyMap<string, number>;
}

export function orphanModules(ports: Ports): FeatureModule[] {
	const locked = (key: string): boolean => key.startsWith(normalizePrefix(loadFabricDataplaneSettings(ports.env).ledgerArchivePrefix));

	const references = async (): Promise<{ referenced: Set<string>; prefixes: string[] }> => {
		const { lake } = ports.requireLake();
		const referenced = new Set<string>();
		const prefixes: string[] = [];
		for (const table of [...ICEBERG_TABLES, TOOL_RECEIPTS]) {
			const found = await lake.references(table);
			if (found === null) continue;
			prefixes.push(found.prefix);
			for (const key of found.keys) referenced.add(key);
		}
		return { referenced, prefixes };
	};
	const scan = async (): Promise<Scan> => {
		const { list } = ports.requireLake();
		if (list === null) throw new Unavailable("the lakehouse bucket cannot be listed");
		// Listed before the references are read: a commit that lands between the two names what it wrote.
		const listed: { key: string; bytes: number }[] = [];
		const before = await references();
		for (const prefix of before.prefixes) listed.push(...(await list(prefix)));
		const { referenced } = await references();
		const unreferenced = new Map<string, number>();
		for (const { key, bytes } of listed) if (WRITTEN.test(key) && !referenced.has(key) && !locked(key)) unreferenced.set(key, bytes);
		return { referenced, unreferenced };
	};
	const referencedNow = async (key: string): Promise<boolean> => (await references()).referenced.has(key);

	return [
		feature<OrphanData>({
			id: F.orphans,
			create: creation({
				role: "operator",
				input: z.object({ objectKey: z.string().min(1).max(1024), bytes: z.number().int().nonnegative(), firstSeenAt: Instant }).strict(),
				key: (input) => `${objectId(input.objectKey)}@${input.firstSeenAt}`,
				guard: guarded(async (context) => {
					if (Date.parse(context.input.firstSeenAt) > context.deps.now().getTime()) return "an object cannot be first seen in the future";
					if (locked(context.input.objectKey)) return "a locked prefix is never a candidate";
					return (await scan()).unreferenced.has(context.input.objectKey) ? null : "the object is not an unreferenced table object";
				}),
				// The grace period runs on the server's clock: the input's time only names the sighting.
				data: ({ input, deps }) => ({ key: input.objectKey, bytes: input.bytes, firstSeenAt: deps.now().toISOString(), quarantinedAt: null, claimedBy: null }),
			}),
			actions: {
				suspect: action<OrphanData, unknown>({
					from: ["REFERENCED"],
					to: "SUSPECT",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						if (context.record.data.claimedBy !== null) return "a restore claimed this object";
						return (await referencedNow(context.record.data.key)) ? "a live snapshot names the object" : null;
					}),
				}),
				reference: action<OrphanData, unknown>({
					from: ["SUSPECT"],
					to: "REFERENCED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await referencedNow(context.record.data.key)) ? null : "no snapshot names the object")),
				}),
				quarantine: action<OrphanData, unknown>({
					from: ["SUSPECT"],
					to: "QUARANTINED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						if (context.deps.now().getTime() - Date.parse(context.record.data.firstSeenAt) < GRACE_MS) return "the grace period has not passed";
						return (await referencedNow(context.record.data.key)) ? "a live snapshot names the object" : null;
					}),
					data: (context) => ({ ...context.record.data, quarantinedAt: context.deps.now().toISOString() }),
					event: "lakehouse.orphan.quarantined",
				}),
				claim: action<OrphanData, unknown>({
					from: ["QUARANTINED"],
					to: "REFERENCED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						if (context.actor.isServer && !(await referencedNow(context.record.data.key))) return "no restore claims the object and no snapshot names it";
						return null;
					}),
					data: (context) => ({ ...context.record.data, quarantinedAt: null, claimedBy: context.actor.isServer ? null : context.actor.surface }),
				}),
				delete: action<OrphanData, unknown>({
					from: ["QUARANTINED"],
					to: "DELETED",
					role: "operator",
					input: NoInput,
					// The object is removed before the move, so DELETED is never claimed for an object still there.
					guard: guarded(async (context) => {
						const { data } = context.record;
						if (context.actor.isServer) return "an operator applies a deletion";
						if (data.quarantinedAt === null || context.deps.now().getTime() - Date.parse(data.quarantinedAt) < HOLD_MS) return "the hold has not passed";
						if (locked(data.key)) return "a locked prefix is never deleted";
						if (await referencedNow(data.key)) return "a live snapshot names the object";
						await ports.writableLake().store.delete(data.key);
						return null;
					}),
					event: "lakehouse.orphan.deleted",
				}),
			},
			sweep: {
				everySeconds: 3600,
				run: async (context: ServerContext) => {
					if (ports.lake() === null) return;
					const found = await scan();
					const records: FeatureRecord<OrphanData>[] = await context.features.list<OrphanData>(F.orphans, { state: ["REFERENCED", "SUSPECT", "QUARANTINED"], limit: 500 });
					const known = new Set(records.map((record) => record.data.key));
					const firstSeenAt = context.deps.now().toISOString();
					let recorded = 0;
					for (const [objectKey, bytes] of found.unreferenced) {
						if (known.has(objectKey)) continue;
						if (recorded++ === MAX_NEW) break;
						const made = await context.features.create<OrphanData>(F.orphans, { objectKey, bytes, firstSeenAt });
						if (made.ok) records.push(made.record);
					}
					for (const record of records) {
						const named = found.referenced.has(record.data.key);
						if (record.state === "REFERENCED") {
							if (!named) await context.features.act(F.orphans, record.key, "suspect");
						} else if (record.state === "SUSPECT") await context.features.act(F.orphans, record.key, named ? "reference" : "quarantine");
						else if (named) await context.features.act(F.orphans, record.key, "claim");
					}
				},
			},
		}),
	];
}
