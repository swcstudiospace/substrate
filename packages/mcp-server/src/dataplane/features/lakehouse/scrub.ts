/**
 * CF-LAKEHOUSE-10: content-addressed blobs are re-read on an interval, so loss and corruption are found before something needs the
 * bytes. A storage error leaves a blob unchecked; only bytes that are absent or hash wrong make it damaged.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { BlobStoreError, LocalBlobStore, sha256Digest, type BlobStore } from "../../../blob-store.ts";
import { LEDGER_PERIODS } from "../../../planes/iceberg-schema.ts";
import type { BlobScrubFinding } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { DAY_MS, Digest, F, guarded, memo, NoInput, type Ports, Unavailable, why } from "./shared.ts";

/** One content-addressed store and the digests something still refers to in it. */
export interface BlobSource {
	readonly name: string;
	readonly store: BlobStore;
	referenced(): Promise<string[]>;
}

export interface BlobData extends Omit<BlobScrubFinding, "problem"> {
	readonly problem: BlobScrubFinding["problem"] | null;
	readonly store: string;
	readonly round: number;
	readonly checkedAt: string | null;
}

const SCRUB_INTERVAL_MS = 7 * DAY_MS;
/** Blobs one sweep reads: the throttle. */
const PER_SWEEP = 25;
const MAX_RESTORE_BYTES = 4 * 1024 * 1024;

/** The digests the artefact store's manifests name. A manifest that cannot be read rejects: it may name a lost blob. */
async function artefactDigests(refs: string): Promise<string[]> {
	const digests = new Set<string>();
	let scopes: string[];
	try {
		scopes = await readdir(refs);
	} catch (cause) {
		if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return [];
		throw cause;
	}
	for (const scope of scopes) {
		for (const file of await readdir(join(refs, scope))) {
			if (!file.endsWith(".json") || file.startsWith(".")) continue;
			const manifest = z.object({ digest: Digest }).parse(JSON.parse(await readFile(join(refs, scope, file), "utf8")));
			digests.add(manifest.digest);
		}
	}
	return [...digests];
}

function configuredSources(ports: Ports, deps: FeatureDeps): BlobSource[] {
	const sources: BlobSource[] = [];
	const artefacts = deps.config.artefacts;
	if (artefacts?.enabled === true && artefacts.dir !== null) {
		const dir = artefacts.dir;
		sources.push({ name: "artefacts", store: new LocalBlobStore(join(dir, "blobs"), { maxBytes: artefacts.maxBytes }), referenced: () => artefactDigests(join(dir, "refs")) });
	}
	const opened = ports.lake();
	if (opened !== null) {
		sources.push({
			name: "ledger-archive",
			store: opened.archive.blobs,
			referenced: async () => {
				const digests = new Set<string>();
				for await (const rows of opened.lake.batches(LEDGER_PERIODS)) for (const row of rows) if (typeof row.archive_sha256 === "string") digests.add(row.archive_sha256);
				return [...digests];
			},
		});
	}
	return sources;
}

export function scrubModules(ports: Ports): FeatureModule[] {
	const sources = (deps: FeatureDeps): readonly BlobSource[] => ports.blobSources ?? configuredSources(ports, deps);
	const sourceOf = (deps: FeatureDeps, name: string): BlobSource => {
		const found = sources(deps).find((source) => source.name === name);
		if (found === undefined) throw new Unavailable(`the blob store ${name} is not configured`);
		return found;
	};
	/** Null when the bytes are whole. Rejects when the store could not be asked. */
	const damageOf = async (store: BlobStore, digest: string): Promise<"missing" | "corrupt" | null> => {
		try {
			return (await store.get(digest)) === null ? "missing" : null;
		} catch (cause) {
			if (cause instanceof BlobStoreError && cause.rule === "corrupt") return "corrupt";
			throw new Unavailable("the store did not answer, so the blob is unchecked");
		}
	};
	type Context = ServerContext & { readonly record: FeatureRecord<BlobData> };
	const damage = memo((context: Context) => damageOf(sourceOf(context.deps, context.record.data.store).store, context.record.data.key));
	const checked = (context: Context, problem: BlobData["problem"]): BlobData => ({ ...context.record.data, problem, checkedAt: context.deps.now().toISOString() });

	/** Writes a good copy from the input or another store, then reads it back. Null once the stored bytes match the name. */
	const restore = async (deps: FeatureDeps, data: BlobData, supplied: string | undefined): Promise<string | null> => {
		const { store } = sourceOf(deps, data.store);
		// Another writer may have restored it: then there is nothing to overwrite.
		if ((await damageOf(store, data.key)) === null) return null;
		let good: Uint8Array | null = null;
		if (supplied !== undefined) {
			const bytes = new Uint8Array(Buffer.from(supplied, "base64"));
			if (sha256Digest(bytes) !== data.key) return "the supplied bytes do not hash to the blob's name";
			good = bytes;
		} else {
			for (const replica of sources(deps)) {
				if (replica.name === data.store) continue;
				good = await replica.store.get(data.key).catch(() => null);
				if (good !== null) break;
			}
		}
		if (good === null) return "no good copy of the blob is available";
		await store.put(good);
		return (await damageOf(store, data.key)) === null ? null : "the written copy does not read back whole";
	};

	let cursor = 0;
	return [
		feature<BlobData>({
			id: F.scrub,
			create: creation({
				role: "operator",
				input: z.object({ store: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), digest: Digest, round: z.number().int().positive() }).strict(),
				key: (input) => `${input.store}/${input.digest}@${input.round}`,
				data: ({ input }) => ({ key: input.digest, expectedSha256: input.digest, problem: null, store: input.store, round: input.round, checkedAt: null }),
			}),
			actions: {
				healthy: action<BlobData, unknown>({
					from: ["UNCHECKED"],
					to: "HEALTHY",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const found = await damage(context);
						return found === null ? null : `the blob is ${found}`;
					}),
					data: (context) => checked(context, null),
				}),
				damaged: action<BlobData, unknown>({
					from: ["UNCHECKED"],
					to: "DAMAGED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await damage(context)) === null ? "the digest matches" : null)),
					data: async (context) => checked(context, await damage(context)),
					event: "lakehouse.blob.damaged",
				}),
				restore: action<BlobData, { bytesBase64?: string | undefined }>({
					from: ["DAMAGED"],
					to: "RESTORED",
					role: "operator",
					input: z.object({ bytesBase64: z.base64().max(Math.ceil(MAX_RESTORE_BYTES / 3) * 4).optional() }).strict(),
					guard: guarded(async (context) => {
						try {
							return await restore(context.deps, context.record.data, context.input.bytesBase64);
						} catch (cause) {
							return why(cause);
						}
					}),
					data: (context) => checked(context, null),
					event: "lakehouse.blob.restored",
				}),
				requeue: action<BlobData, unknown>({
					from: ["HEALTHY", "RESTORED"],
					to: "UNCHECKED",
					role: "operator",
					input: NoInput,
					guard: (context) => {
						const { checkedAt } = context.record.data;
						return checkedAt !== null && context.deps.now().getTime() - Date.parse(checkedAt) < SCRUB_INTERVAL_MS ? "the scrub interval has not passed" : null;
					},
					data: (context) => ({ ...context.record.data, round: context.record.data.round + 1, checkedAt: null }),
				}),
			},
			sweep: {
				everySeconds: 300,
				run: async (context) => {
					const inventory: { store: string; digest: string }[] = [];
					for (const source of sources(context.deps)) for (const digest of await source.referenced()) inventory.push({ store: source.name, digest });
					if (inventory.length === 0) return;
					const count = Math.min(PER_SWEEP, inventory.length);
					for (let i = 0; i < count; i++) {
						const next = inventory[(cursor + i) % inventory.length];
						if (next === undefined) continue;
						const made = await context.features.create<BlobData>(F.scrub, { ...next, round: 1 });
						if (!made.ok) continue;
						const { key } = made.record;
						let { state } = made.record;
						if ((state === "HEALTHY" || state === "RESTORED") && (await context.features.act(F.scrub, key, "requeue")).ok) state = "UNCHECKED";
						if (state === "UNCHECKED" && !(await context.features.act(F.scrub, key, "healthy")).ok) {
							if ((await context.features.act(F.scrub, key, "damaged")).ok) state = "DAMAGED";
						}
						if (state === "DAMAGED") await context.features.act(F.scrub, key, "restore", {});
					}
					cursor = (cursor + count) % inventory.length;
				},
			},
		}),
	];
}
