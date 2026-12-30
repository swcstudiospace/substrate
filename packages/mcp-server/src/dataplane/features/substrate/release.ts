/** CF-SUBSTRATE-09 and 10: expand-then-contract migrations, gated on the releases that are actually running. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { ReleaseAttestation } from "../../catalogue/substrate.ts";
import { action, creation, feature, query, walkRecords } from "../../engine/types.ts";
import type { FeatureApi, FeatureDeps, FeatureModule, FeatureRecord } from "../../engine/types.ts";
import { ident, ledgerAnswers, listByPrefix, noInput, sha256, sha256Hex } from "./shared.ts";
import type { LedgerProbe } from "./shared.ts";

const MIGRATION = "CF-SUBSTRATE-09";
const RELEASE = "CF-SUBSTRATE-10";

// ── 10: release provenance ──────────────────────────────────────────────────

/** What one process can say about the code it runs; null where it cannot tell. */
export interface BootIdentity {
	readonly host: string;
	readonly bootId: string;
	readonly commit: string | null;
	readonly lockfileSha256: string | null;
	/** True when the tree differs from its commit. */
	readonly dirty: boolean | null;
}

interface ReleaseData extends Omit<ReleaseAttestation, "commit" | "lockfileSha256" | "eventId"> {
	/** `release` is an operator's registration; `boot` is a host's own record. */
	readonly kind: "release" | "boot";
	readonly bootId: string;
	readonly commit: string | null;
	readonly lockfileSha256: string | null;
	readonly version: string | null;
	readonly dirty: boolean | null;
	readonly bootedAt: string;
}

const commitSha = z.string().regex(/^[0-9a-f]{7,64}$/);
const version = z.string().regex(/^\d+(\.\d+){0,3}$/).max(40);

const releaseInput = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("release"), commit: commitSha, lockfileSha256: sha256Hex, version }).strict(),
	z.object({ kind: z.literal("boot"), host: ident(64), bootId: ident(64), commit: commitSha.nullable(), lockfileSha256: sha256Hex.nullable(), dirty: z.boolean().nullable() }).strict(),
]);

/** Reads this process's identity from its checkout. Without one the commit is unknown and the host stays unattested. */
export function readBootIdentity(root = join(import.meta.dir, "../../../../../..")): BootIdentity {
	const git = (args: readonly string[]): string | null => {
		try {
			const run = Bun.spawnSync(["git", "-C", root, ...args], { stderr: "ignore", timeout: 5000 });
			return run.success ? run.stdout.toString().trim() : null;
		} catch {
			return null;
		}
	};
	let lockfileSha256: string | null = null;
	try {
		lockfileSha256 = sha256(readFileSync(join(root, "bun.lock"), "utf8"));
	} catch {
		// Unknown; the host is then not attested.
	}
	const status = git(["status", "--porcelain"]);
	return {
		host: hostname().replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 64),
		bootId: randomUUID(),
		commit: git(["rev-parse", "HEAD"]),
		lockfileSha256,
		dirty: status === null ? null : status !== "",
	};
}

/** The newest boot of each host: what is running now. */
async function runningHosts(features: FeatureApi): Promise<FeatureRecord<ReleaseData>[]> {
	const latest = new Map<string, FeatureRecord<ReleaseData>>();
	for (const record of await listByPrefix<ReleaseData>(features, RELEASE)) {
		if (record.data.kind !== "boot") continue;
		const held = latest.get(record.data.host);
		if (held === undefined || held.data.bootedAt < record.data.bootedAt) latest.set(record.data.host, record);
	}
	return [...latest.values()];
}

function registered(features: FeatureApi, commit: string | null): Promise<FeatureRecord<ReleaseData> | null> {
	return commit === null ? Promise.resolve(null) : features.get<ReleaseData>(RELEASE, `release|${commit}`);
}

/** Why the boot differs from its release, or null. */
function difference(data: ReleaseData, release: FeatureRecord<ReleaseData> | null): string | null {
	if (data.dirty === true) return "the tree was edited after its commit";
	return release !== null && release.data.lockfileSha256 !== data.lockfileSha256 ? "the lockfile differs from the release record" : null;
}

export interface ReleaseOptions {
	/** Read once, at the first sweep. */
	readonly identity?: () => BootIdentity;
	readonly ledgerProbe?: LedgerProbe;
}

export function releaseModule(options: ReleaseOptions = {}): FeatureModule {
	const identify = options.identity ?? readBootIdentity;
	const probe = options.ledgerProbe ?? ledgerAnswers;
	let identity: BootIdentity | null = null;
	const held = "the ledger is down; the record is held until it answers";
	return feature<ReleaseData>({
		id: RELEASE,
		create: creation({
			role: "surface",
			input: releaseInput,
			key: (input) => (input.kind === "release" ? `release|${input.commit}` : `${input.host}|${input.bootId}`),
			guard: ({ input, actor }) => {
				if (input.kind === "release") return actor.isOperator || actor.isServer ? null : "only an operator registers releases";
				return actor.isServer ? null : "only the host records its own boot";
			},
			data: ({ input, deps }) =>
				input.kind === "release"
					? { kind: "release", host: "", bootId: "", commit: input.commit, lockfileSha256: input.lockfileSha256, version: input.version, dirty: null, bootedAt: deps.now().toISOString() }
					: { ...input, version: null, bootedAt: deps.now().toISOString() },
			effect: async ({ record, features }) => {
				if (record.data.kind !== "boot") return;
				await features.act(RELEASE, record.key, "deploy");
				if (!(await features.act(RELEASE, record.key, "attest")).ok) await features.act(RELEASE, record.key, "mismatch");
			},
		}),
		actions: {
			deploy: action({
				from: ["BUILT"],
				to: "DEPLOYED",
				role: "server",
				input: noInput,
				guard: ({ record }) => (record.data.kind === "boot" ? null : "no host has booted this build"),
			}),
			attest: action({
				from: ["DEPLOYED"],
				to: "ATTESTED",
				role: "server",
				input: noInput,
				event: "substrate.release.attested",
				guard: async ({ record, features, deps }) => {
					const release = await registered(features, record.data.commit);
					if (release === null) return "no release is registered for this commit";
					return difference(record.data, release) ?? ((await probe(deps)) ? null : held);
				},
				data: async ({ record, features }) => ({ ...record.data, version: (await registered(features, record.data.commit))?.data.version ?? null }),
			}),
			mismatch: action({
				from: ["DEPLOYED"],
				to: "MISMATCHED",
				role: "server",
				input: noInput,
				event: "substrate.release.mismatched",
				guard: async ({ record, features, deps }) => {
					if (difference(record.data, await registered(features, record.data.commit)) === null) return "the boot does not differ from a release record";
					return (await probe(deps)) ? null : held;
				},
			}),
			redeploy: action({
				from: ["MISMATCHED"],
				to: "DEPLOYED",
				role: "server",
				input: noInput,
				guard: async ({ record, features }) => {
					const later = (await runningHosts(features)).find((other) => other.data.host === record.data.host);
					return later !== undefined && later.data.bootedAt > record.data.bootedAt ? null : "the host has not been redeployed";
				},
			}),
		},
		queries: {
			running: query({
				role: "surface",
				input: noInput,
				run: async ({ features }) =>
					(await runningHosts(features)).map((record) => ({
						host: record.data.host,
						commit: record.data.commit,
						version: record.data.version,
						status: record.state === "ATTESTED" ? "attested" : record.state === "MISMATCHED" ? "mismatched" : "unattested",
					})),
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const { features } = context;
				identity ??= identify();
				await features.create(RELEASE, { kind: "boot", ...identity });
				for (const record of await runningHosts(features)) {
					if (record.state === "BUILT") await features.act(RELEASE, record.key, "deploy");
					if (record.state === "BUILT" || record.state === "DEPLOYED") {
						if (!(await features.act(RELEASE, record.key, "attest")).ok) await features.act(RELEASE, record.key, "mismatch");
					}
				}
				for await (const record of walkRecords<ReleaseData>(context, RELEASE, { state: "MISMATCHED" })) await features.act(RELEASE, record.key, "redeploy");
			},
		},
	});
}

// ── 09: migrations ──────────────────────────────────────────────────────────

const sqlName = z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/);
const schemaObject = z.object({ table: sqlName, column: sqlName.optional() }).strict();
type SchemaObject = z.infer<typeof schemaObject>;

interface MigrationData {
	readonly id: string;
	readonly minReaderRelease: string;
	/** What the expand step adds. */
	readonly added: readonly SchemaObject[];
	/** What older releases read, kept until contract. */
	readonly old: readonly SchemaObject[];
	/** The column pair the backfill converts. */
	readonly convert: { readonly table: string; readonly from: string; readonly to: string } | null;
	/** The host that holds the migration once expanded. */
	readonly holder: string | null;
}

async function exists(deps: FeatureDeps, object: SchemaObject): Promise<boolean> {
	if (deps.sql === null) throw new Error("no index database");
	const rows = (await deps.sql`
		select column_name as name from information_schema.columns
		where table_schema = current_schema() and table_name = ${object.table}`) as { name: string }[];
	return rows.length > 0 && (object.column === undefined || rows.some((row) => row.name === object.column));
}

const label = (object: SchemaObject): string => (object.column === undefined ? object.table : `${object.table}.${object.column}`);

/** Why the objects are not all `present` (or all absent), or null. */
async function schemaState(deps: FeatureDeps, objects: readonly SchemaObject[], present: boolean): Promise<string | null> {
	try {
		const wrong: string[] = [];
		for (const object of objects) if ((await exists(deps, object)) !== present) wrong.push(label(object));
		return wrong.length === 0 ? null : `${present ? "missing" : "still present"}: ${wrong.join(", ")}`;
	} catch {
		return "the schema could not be read";
	}
}

function compareVersions(a: string, b: string): number {
	const left = a.split(".").map(Number);
	const right = b.split(".").map(Number);
	for (let at = 0; at < Math.max(left.length, right.length); at++) {
		const step = (left[at] ?? 0) - (right[at] ?? 0);
		if (step !== 0) return step;
	}
	return 0;
}

export const MIGRATION_MODULE: FeatureModule = feature<MigrationData>({
	id: MIGRATION,
	create: creation({
		role: "operator",
		input: z
			.object({
				id: ident(120),
				minReaderRelease: version,
				added: z.array(schemaObject).min(1).max(32),
				old: z.array(schemaObject).max(32).default([]),
				convert: z.object({ table: sqlName, from: sqlName, to: sqlName }).strict().optional(),
			})
			.strict(),
		key: (input) => input.id,
		data: ({ input }) => ({ id: input.id, minReaderRelease: input.minReaderRelease, added: input.added, old: input.old, convert: input.convert ?? null, holder: null }),
	}),
	actions: {
		expand: action({
			from: ["PENDING"],
			to: "EXPANDED",
			role: "operator",
			input: z.object({ host: ident(64) }).strict(),
			event: "substrate.migration.stage",
			// Additive means the old shape is still there next to the new one.
			guard: async ({ record, deps }) => (await schemaState(deps, record.data.added, true)) ?? (await schemaState(deps, record.data.old, true)),
			data: ({ record, input }) => ({ ...record.data, holder: input.host }),
		}),
		backfill: action({
			from: ["EXPANDED"],
			to: "BACKFILLED",
			role: "operator",
			input: noInput,
			event: "substrate.migration.stage",
			guard: async ({ record, deps }) => {
				const { convert } = record.data;
				if (convert === null) return null;
				if (deps.sql === null) return "the rows could not be read";
				try {
					// The names are checked against `sqlName` on creation; identifiers cannot be bound as parameters.
					const rows = (await deps.sql.unsafe(`select count(*)::int as left from "${convert.table}" where "${convert.to}" is null and "${convert.from}" is not null`)) as { left: number }[];
					const left = rows[0]?.left ?? 0;
					return left === 0 ? null : `${left} old rows are not converted`;
				} catch {
					return "the rows could not be read";
				}
			},
		}),
		contract: action({
			from: ["BACKFILLED"],
			to: "CONTRACTED",
			role: "operator",
			input: noInput,
			event: "substrate.migration.stage",
			guard: async ({ record, features }) => {
				let running: FeatureRecord<ReleaseData>[];
				try {
					running = await runningHosts(features);
				} catch {
					return "running releases cannot be listed";
				}
				if (running.length === 0) return "running releases cannot be listed";
				const needing = running.filter((host) => host.data.version === null || compareVersions(host.data.version, record.data.minReaderRelease) < 0);
				return needing.length === 0 ? null : `still needed by: ${needing.map((host) => `${host.data.host} (${host.data.version ?? "unattested"})`).join(", ")}`;
			},
		}),
		rollback: action({
			from: ["EXPANDED"],
			to: "PENDING",
			role: "operator",
			input: noInput,
			event: "substrate.migration.stage",
			guard: ({ record, deps }) => schemaState(deps, record.data.added, false),
			data: ({ record }) => ({ ...record.data, holder: null }),
		}),
	},
});
