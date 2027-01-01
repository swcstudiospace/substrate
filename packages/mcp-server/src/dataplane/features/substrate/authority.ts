/** CF-SUBSTRATE-01: the dataset authority manifest, checked against the database's grants and observed writes. */
import { z } from "zod";
import type { DatasetAuthority } from "../../catalogue/substrate.ts";
import { action, creation, feature, query, walkLedger, writerOf } from "../../engine/types.ts";
import type { FeatureDeps, FeatureModule, FeatureRecord, ServerContext } from "../../engine/types.ts";
import { ident, listByPrefix, noInput } from "./shared.ts";

const ID = "CF-SUBSTRATE-01";

interface AuthorityData extends DatasetAuthority {
	readonly manifestVersion: number;
	/** The writers seen at the last move. */
	readonly writers: readonly string[];
}

export type Observation = { readonly ok: true; readonly writers: readonly string[] } | { readonly ok: false; readonly reason: string };

const SQL_STORES: ReadonlySet<string> = new Set(["postgres", "timescale"]);

/**
 * Who can write the dataset: roles holding INSERT on its table (SQL stores), plus writers that code paths reported as
 * `substrate.authority.write` ledger events the server wrote. Nothing readable is `unverified`.
 */
export async function observeWriters(deps: FeatureDeps, entry: Pick<DatasetAuthority, "dataset" | "store">): Promise<Observation> {
	const writers = new Set<string>();
	let read = false;
	try {
		if (SQL_STORES.has(entry.store)) {
			if (deps.sql === null) return { ok: false, reason: "no index database is configured" };
			const rows = (await deps.sql`
				select coalesce(r.rolname, 'PUBLIC') as grantee
				from pg_class c
				join pg_namespace n on n.oid = c.relnamespace
				cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
				left join pg_roles r on r.oid = a.grantee
				where n.nspname = current_schema() and c.relname = ${entry.dataset} and a.privilege_type = 'INSERT'`) as { grantee: string }[];
			if (rows.length === 0) return { ok: false, reason: "the catalogue shows no table with a writer" };
			for (const row of rows) writers.add(row.grantee);
			read = true;
		}
		for await (const event of walkLedger(deps, { action: "substrate.authority.write", surface: "substrate" })) {
			if (writerOf(event) !== "server") continue;
			const { dataset, writer } = event.payload;
			if (dataset === entry.dataset && typeof writer === "string") {
				writers.add(writer.slice(0, 120));
				read = true;
			}
		}
	} catch {
		return { ok: false, reason: "the catalogue or the ledger could not be read" };
	}
	return read ? { ok: true, writers: [...writers].sort() } : { ok: false, reason: "no grant or code path evidence exists for this store" };
}

async function secondWriters(deps: FeatureDeps, data: AuthorityData): Promise<{ readonly writers: readonly string[]; readonly others: readonly string[] } | string> {
	const seen = await observeWriters(deps, data);
	if (!seen.ok) return `unverified: ${seen.reason}`;
	return { writers: seen.writers, others: seen.writers.filter((writer) => writer !== data.writer) };
}

/** The newest manifest version of each dataset. */
async function currentManifest(context: ServerContext): Promise<FeatureRecord<AuthorityData>[]> {
	const latest = new Map<string, FeatureRecord<AuthorityData>>();
	for (const record of await listByPrefix<AuthorityData>(context.features, ID)) {
		const held = latest.get(record.data.dataset);
		if (held === undefined || held.data.manifestVersion < record.data.manifestVersion) latest.set(record.data.dataset, record);
	}
	return [...latest.values()];
}

const manifestInput = z
	.object({
		dataset: ident(120),
		store: z.enum(["greptime", "postgres", "timescale", "hindsight", "anda", "delta"]),
		writer: ident(120),
		derivedCopies: z.array(ident(120)).max(16).default([]),
		manifestVersion: z.number().int().min(1).max(1_000_000),
	})
	.strict();

export const AUTHORITY_MODULE: FeatureModule = feature<AuthorityData>({
	id: ID,
	create: creation({
		role: "operator",
		input: manifestInput,
		key: (input) => `${input.dataset}|${input.manifestVersion}`,
		data: ({ input }) => ({
			dataset: input.dataset,
			store: input.store,
			writer: input.writer,
			derivedCopies: input.derivedCopies,
			manifestVersion: input.manifestVersion,
			writers: [],
		}),
	}),
	actions: {
		verify: action({
			from: ["DECLARED"],
			to: "VERIFIED",
			role: "operator",
			input: noInput,
			guard: async ({ deps, record }) => {
				const seen = await secondWriters(deps, record.data);
				if (typeof seen === "string") return seen;
				if (seen.others.length > 0) return `a second writer can write ${record.data.dataset}: ${seen.others.join(", ")}`;
				return seen.writers.includes(record.data.writer) ? null : `the declared writer ${record.data.writer} has no write path to ${record.data.dataset}`;
			},
			data: async ({ deps, record }) => {
				const seen = await secondWriters(deps, record.data);
				return { ...record.data, writers: typeof seen === "string" ? record.data.writers : seen.writers };
			},
		}),
		violate: action({
			from: ["DECLARED", "VERIFIED"],
			to: "VIOLATED",
			role: "server",
			input: noInput,
			event: "substrate.authority.violated",
			guard: async ({ deps, record }) => {
				const seen = await secondWriters(deps, record.data);
				if (typeof seen === "string") return seen;
				return seen.others.length > 0 ? null : "no second writer is observed";
			},
			data: async ({ deps, record }) => {
				const seen = await secondWriters(deps, record.data);
				return { ...record.data, writers: typeof seen === "string" ? record.data.writers : seen.writers };
			},
		}),
		redeclare: action({
			from: ["VIOLATED"],
			to: "DECLARED",
			role: "operator",
			input: z.object({ writer: ident(120).optional() }).strict(),
			guard: async ({ deps, record, input }) => {
				const seen = await secondWriters(deps, { ...record.data, writer: input.writer ?? record.data.writer });
				if (typeof seen === "string") return seen;
				return seen.others.length === 0 ? null : `still written by: ${seen.others.join(", ")}`;
			},
			data: ({ record, input }) => ({ ...record.data, writer: input.writer ?? record.data.writer }),
		}),
	},
	queries: {
		report: query({
			role: "surface",
			input: noInput,
			run: async (context) => {
				const manifest = await currentManifest(context);
				const datasets = manifest.map((record) => ({ dataset: record.data.dataset, state: record.state, writer: record.data.writer, writers: record.data.writers }));
				const { sql } = context.deps;
				if (sql === null) return { verified: false, reason: "no index database is configured", datasets, undeclared: null };
				try {
					const tables = (await sql`
						select table_name as name from information_schema.tables
						where table_schema = current_schema() and table_type = 'BASE TABLE'`) as { name: string }[];
					const declared = new Set(manifest.map((record) => record.data.dataset));
					const undeclared = tables
						.map((table) => table.name)
						.filter((name) => !declared.has(name))
						.sort()
						.slice(0, 500);
					return { verified: undeclared.length === 0 && datasets.every((entry) => entry.state === "VERIFIED"), reason: null, datasets, undeclared };
				} catch {
					return { verified: false, reason: "the catalogue could not be read", datasets, undeclared: null };
				}
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			for (const record of await currentManifest(context)) {
				if (record.state === "VIOLATED") continue;
				const seen = await secondWriters(context.deps, record.data);
				if (typeof seen === "string") continue;
				if (seen.others.length > 0) await context.features.act(ID, record.key, "violate");
				else if (record.state === "DECLARED") await context.features.act(ID, record.key, "verify");
			}
		},
	},
});
