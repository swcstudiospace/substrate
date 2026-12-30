/** CF-CORPUS-13 version regression hold, CF-CORPUS-14 root event reconciliation and CF-CORPUS-15 repository proofs. */
import { z } from "zod";
import { buildCorpusTree, CORPUS_ROOT_ACTION, CORPUS_ROOT_SESSION, corpusRoot, inclusionOf, MAX_CORPUS_LEAVES, repositoryRoot, type CorpusInclusion } from "../../../corpus/root.ts";
import type { ManifestLeaf } from "../../../corpus/store.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { CorpusRootAttempt, CorpusRootRecord, CorpusVersionRegression } from "../../catalogue/corpus.ts";
import { action, creation, feature, query, walkLedger, walkRecords, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { addSeconds, Empty, past, RepoName, Sha256Hex } from "../core/shared.ts";
import { activeRow, hostOf, NO_CORPUS, operatorOnly, Path, short } from "./host.ts";

export const REGRESSION = "CF-CORPUS-13";
export const ROOT = "CF-CORPUS-14";
export const PROOF = "CF-CORPUS-15";

export type RegressionData = CorpusVersionRegression & { readonly decidedBy?: string };

const Commit = z.string().max(64).nullable();
const RegressionInput = z.strictObject({ repo: RepoName, path: Path, heldSha256: Sha256Hex, offeredSha256: Sha256Hex, offeredCommit: Commit, offeredBy: z.string().max(64) });
type RegressionInput = z.infer<typeof RegressionInput>;

export const regressionKey = (input: Pick<RegressionInput, "repo" | "path" | "heldSha256" | "offeredSha256">): string => `${short(input.repo, input.path)}|${input.heldSha256}|${input.offeredSha256}`;

/** The hash the manifest actively holds for a path, or undefined when the corpus is not available. */
async function servedSha(context: ServerContext, data: RegressionData): Promise<string | null | undefined> {
	const host = hostOf(context);
	return host === null ? undefined : ((await activeRow(host, data.repo, data.path))?.sha256 ?? null);
}

const regression = feature<RegressionData>({
	id: REGRESSION,
	read: "surface",
	create: creation<RegressionData, RegressionInput>({
		role: "server",
		input: RegressionInput,
		key: regressionKey,
		repo: (input) => input.repo,
		data: ({ input }) => input,
		event: "corpus.regression.held",
	}),
	actions: {
		accept: action<RegressionData, Record<string, never>>({
			from: ["held"],
			to: "accepted",
			role: "operator",
			input: Empty,
			async guard(context) {
				const refused = operatorOnly(context.actor);
				if (refused !== null) return refused;
				return (await servedSha(context, context.record.data)) === context.record.data.heldSha256 ? null : "the manifest no longer holds the recorded hash";
			},
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
			event: "corpus.regression.accepted",
		}),
		reject: action<RegressionData, Record<string, never>>({
			from: ["held"],
			to: "rejected",
			role: "operator",
			input: Empty,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
			event: "corpus.regression.rejected",
		}),
		lapse: action<RegressionData, Record<string, never>>({
			from: ["held", "accepted"],
			to: "lapsed",
			role: "server",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				const served = await servedSha(context, data);
				if (served === undefined) return NO_CORPUS;
				if (context.record.state === "accepted" && served === data.offeredSha256) return null;
				return served === data.heldSha256 || served === data.offeredSha256 ? "the manifest has not moved to another version" : null;
			},
		}),
		rehold: action<RegressionData, { offeredCommit: string | null; offeredBy: string }>({
			from: ["rejected", "lapsed"],
			to: "held",
			role: "server",
			input: z.strictObject({ offeredCommit: Commit, offeredBy: z.string().max(64) }),
			guard: ({ record, input }) => (record.state === "rejected" && input.offeredCommit === record.data.offeredCommit ? "this content and commit were rejected" : null),
			data: ({ record, input }) => {
				const { decidedBy: _decidedBy, ...rest } = record.data;
				return { ...rest, ...input };
			},
			event: "corpus.regression.held",
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for await (const record of walkRecords<RegressionData>(context, REGRESSION, { state: ["held", "accepted"] })) await context.features.act(REGRESSION, record.key, "lapse", {});
		},
	},
});

const REPO_LEAF = ".repo-root";

/** One leaf per repository over that repository's own root: an inclusion path discloses only hashes. */
export function repositoryRoots(leaves: readonly ManifestLeaf[]) {
	const repos = [...new Set(leaves.map((leaf) => leaf.repo))].sort();
	const roots = repos.map((repo) => ({ repo, ...repositoryRoot(leaves, repo) }));
	const tree = buildCorpusTree(roots.map((entry) => ({ repo: entry.repo, path: REPO_LEAF, sha256: entry.root })));
	const digest = corpusRoot(roots.map((entry) => ({ repo: entry.repo, path: REPO_LEAF, sha256: entry.root }))).root;
	return { roots, digest, inclusion: (repo: string): CorpusInclusion | null => inclusionOf(tree, repo, REPO_LEAF) };
}

/** The manifest as one settled state, or null while an ingest is writing, it is too large, or it is empty. */
async function settledManifest(context: ServerContext) {
	const host = hostOf(context);
	if (host === null || host.writing()) return null;
	const { manifestVersion, leaves, truncated } = await host.store.activeLeaves(MAX_CORPUS_LEAVES);
	// An ingest that started during the read leaves a half-written state: no root of it is taken.
	if (truncated || leaves.length === 0 || host.writing()) return null;
	return { manifestVersion, leaves, ...corpusRoot(leaves) };
}

/** The server's own stored root event carrying this root and repository digest. Throws when the ledger does not answer. */
async function rootEvent(context: ServerContext, root: string, digest: string): Promise<SubstrateEvent | null> {
	for await (const event of walkLedger(context.deps, { session_id: CORPUS_ROOT_SESSION, action: CORPUS_ROOT_ACTION })) {
		if (writerOf(event) === "server" && event.payload["root"] === root && event.payload["repo_roots_digest"] === digest) return event;
	}
	return null;
}

export interface RootData extends Pick<CorpusRootRecord, "manifestVersion" | "root" | "count" | "repoRoots">, Pick<CorpusRootAttempt, "eventId" | "attempts" | "lastError"> {
	readonly digest: string;
	readonly nextAt?: string;
}

const RootInput = z.strictObject({
	manifestVersion: z.number().int().min(0),
	root: Sha256Hex,
	count: z.number().int().min(1),
	digest: Sha256Hex,
	repoRoots: z.array(z.strictObject({ repo: z.string().max(200), root: Sha256Hex, count: z.number().int() })).max(4000),
});
type RootInput = z.infer<typeof RootInput>;

const rootKey = (manifestVersion: number, root: string): string => `${manifestVersion}|${root}`;

/** Confirms the write from the ledger, or puts the record back with a backoff. */
async function settle(context: ServerContext, key: string): Promise<void> {
	if (!(await context.features.act(ROOT, key, "confirm", {})).ok) await context.features.act(ROOT, key, "fail", { error: "the ledger did not accept the event" });
}

const roots = feature<RootData>({
	id: ROOT,
	create: creation<RootData, RootInput>({
		role: "server",
		input: RootInput,
		key: (input) => rootKey(input.manifestVersion, input.root),
		data: ({ input }) => ({ ...input, eventId: null, attempts: 0, lastError: null }),
		event: "corpus.root.missing",
	}),
	actions: {
		write: action<RootData, Record<string, never>>({
			from: ["missing"],
			to: "writing",
			role: "server",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				if (data.nextAt !== undefined && !past(context, data.nextAt)) return "the retry is not due";
				const now = await settledManifest(context);
				return now !== null && now.root === data.root && now.manifestVersion === data.manifestVersion ? null : "an ingest is writing or the manifest moved";
			},
			async effect(context) {
				const { data } = context.moved;
				try {
					await context.deps.substrate.emit(
						{
							surface: "substrate",
							kind: "note",
							summary: `corpus root ${data.root.slice(0, 12)} over ${data.count} documents (manifest ${data.manifestVersion})`,
							session_id: CORPUS_ROOT_SESSION,
							payload: { action: CORPUS_ROOT_ACTION, root: data.root, count: data.count, manifest_version: data.manifestVersion, repo_roots_digest: data.digest },
						},
						{ writer: "server" },
					);
				} catch {
					// Read back below: an event that is not stored leaves the record missing.
				}
				await settle(context, context.moved.key);
			},
		}),
		confirm: action<RootData, Record<string, never>>({
			from: ["writing"],
			to: "recorded",
			role: "server",
			input: Empty,
			async guard(context) {
				return (await rootEvent(context, context.record.data.root, context.record.data.digest)) === null ? "no stored root event carries the root" : null;
			},
			async data(context) {
				const event = await rootEvent(context, context.record.data.root, context.record.data.digest);
				return { ...context.record.data, eventId: event?.id ?? null, lastError: null };
			},
			event: "corpus.root.recorded",
		}),
		fail: action<RootData, { error: string }>({
			from: ["writing"],
			to: "missing",
			role: "server",
			input: z.strictObject({ error: z.string().max(400) }),
			data: ({ record, input, deps }) => ({
				...record.data,
				attempts: record.data.attempts + 1,
				lastError: input.error,
				nextAt: addSeconds(deps.now(), Math.min(3600, 30 * 2 ** record.data.attempts)),
			}),
		}),
		outdate: action<RootData, Record<string, never>>({
			from: ["missing"],
			to: "outdated",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				return (await host.store.manifestVersion()) === context.record.data.manifestVersion ? "the manifest has not moved" : null;
			},
		}),
		lose: action<RootData, Record<string, never>>({
			from: ["recorded"],
			to: "missing",
			role: "server",
			input: Empty,
			async guard(context) {
				return (await rootEvent(context, context.record.data.root, context.record.data.digest)) === null ? null : "the event is on the ledger";
			},
			data: ({ record }) => ({ ...record.data, eventId: null }),
			event: "corpus.root.missing",
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<RootData>(context, ROOT, { state: "writing" })) await settle(context, record.key);
			const now = await settledManifest(context);
			if (now !== null) {
				const { roots: repoRoots, digest } = repositoryRoots(now.leaves);
				const key = rootKey(now.manifestVersion, now.root);
				const known = await context.features.get<RootData>(ROOT, key);
				if (known?.state === "recorded") await context.features.act(ROOT, key, "lose", {});
				// A ledger that does not answer throws here, and nothing is declared missing on a guess.
				else if (known === null && (await rootEvent(context, now.root, digest)) === null) {
					await context.features.create(ROOT, { manifestVersion: now.manifestVersion, root: now.root, count: now.count, digest, repoRoots });
				}
			}
			for await (const record of walkRecords<RootData>(context, ROOT, { state: "missing" })) {
				if (!(await context.features.act(ROOT, record.key, "outdate", {})).ok) await context.features.act(ROOT, record.key, "write", {});
			}
		},
	},
});

export interface ProofData extends Pick<CorpusRootRecord, "manifestVersion" | "root" | "count"> {
	readonly repo: string;
	readonly corpusRoot: string;
	readonly digest: string;
	/** From this repository's root to `digest`. */
	readonly inclusion: Pick<CorpusInclusion, "leaf" | "index" | "treeSize" | "path">;
	readonly eventId: string | null;
}

/** Past this after its hour began, an hour with no anchor reads unanchored. */
const ANCHOR_LAG_MS = 3 * 3_600_000;

const ProofInput = z.strictObject({
	manifestVersion: z.number().int().min(0),
	repo: RepoName,
	root: Sha256Hex,
	count: z.number().int().min(1),
	corpusRoot: Sha256Hex,
	digest: Sha256Hex,
	inclusion: z.strictObject({ leaf: Sha256Hex, index: z.number().int().min(0), treeSize: z.number().int().min(1), path: z.array(Sha256Hex).max(64) }),
});
type ProofInput = z.infer<typeof ProofInput>;

async function anchorOf(context: ServerContext, root: string) {
	try {
		const reply = await context.deps.substrate.corpusAnchor(root, "substrate");
		return reply.ok ? reply.body : null;
	} catch {
		return null;
	}
}

/** Unanchored, and its hour began long enough ago that it should have been. */
function overdue(deps: Pick<ServerContext["deps"], "now">, anchor: Awaited<ReturnType<typeof anchorOf>>): boolean {
	const hour = anchor?.status === "unanchored" ? anchor.hourStart : null;
	return hour !== null && deps.now().getTime() - Date.parse(hour) > ANCHOR_LAG_MS;
}

/** Proofs looked at per run, and how long their ledger and anchor reads may take. */
const PROOFS_PER_RUN = 32;
const PROOF_BUDGET_MS = 25_000;
const openProofs = budgetedRotation<ProofData>(PROOF, { state: ["computed", "committed", "unanchored"] }, PROOFS_PER_RUN);

const anchorAction = (to: "anchored" | "unanchored", from: readonly string[]) =>
	action<ProofData, Record<string, never>>({
		from,
		to,
		role: "server",
		input: Empty,
		async guard(context) {
			const anchor = await anchorOf(context, context.record.data.corpusRoot);
			if (to === "anchored") return anchor?.status === "anchored" ? null : "the anchor verifier does not report the hour anchored";
			return overdue(context.deps, anchor) ? null : "the hour is still within the anchor lag";
		},
		...(to === "anchored" ? { event: "corpus.proof.anchored" } : {}),
	});

const LIVE_PROOF = ["computed", "committed", "anchored", "unanchored"];

/** The repository's proof of the highest manifest version, superseded ones aside. */
async function newestProof(context: Pick<ServerContext, "features" | "deps">, repo: string) {
	let newest: FeatureRecord<ProofData> | undefined;
	for await (const record of walkRecords<ProofData>(context, PROOF, { repo, state: LIVE_PROOF })) {
		if (newest === undefined || record.data.manifestVersion > newest.data.manifestVersion) newest = record;
	}
	return newest;
}

const proof = feature<ProofData>({
	id: PROOF,
	read: "surface",
	create: creation<ProofData, ProofInput>({
		role: "server",
		input: ProofInput,
		key: (input) => `${input.manifestVersion}|${short(input.repo)}`,
		repo: (input) => input.repo,
		data: ({ input }) => ({ ...input, eventId: null }),
	}),
	actions: {
		commit: action<ProofData, Record<string, never>>({
			from: ["computed"],
			to: "committed",
			role: "server",
			input: Empty,
			async guard(context) {
				return (await rootEvent(context, context.record.data.corpusRoot, context.record.data.digest)) === null ? "no ledger root event carries the digest" : null;
			},
			async data(context) {
				const event = await rootEvent(context, context.record.data.corpusRoot, context.record.data.digest);
				return { ...context.record.data, eventId: event?.id ?? null };
			},
			event: "corpus.proof.committed",
		}),
		anchor: anchorAction("anchored", ["committed", "unanchored"]),
		miss: anchorAction("unanchored", ["committed"]),
		supersede: action<ProofData, Record<string, never>>({
			from: LIVE_PROOF,
			to: "superseded",
			role: "server",
			input: Empty,
			guard: async (context) => (((await newestProof(context, context.record.data.repo))?.data.manifestVersion ?? 0) > context.record.data.manifestVersion ? null : "no newer proof of the repository exists"),
		}),
	},
	queries: {
		proof: query<{ repo: string }>({
			role: "surface",
			input: z.strictObject({ repo: RepoName }),
			async run(context) {
				const record = await newestProof(context, context.input.repo);
				if (record === undefined) return { proof: null };
				const status = record.state === "anchored" || record.state === "unanchored" ? record.state : "unverified";
				return { proof: record.data, status };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			const now = await settledManifest(context);
			if (now !== null) {
				const { roots: repoRoots, digest, inclusion } = repositoryRoots(now.leaves);
				for (const entry of repoRoots) {
					const path = inclusion(entry.repo);
					if (path === null || !RepoName.safeParse(entry.repo).success) continue;
					// A proof the ledger already carries stays good while the repository's own root does.
					const held = await newestProof(context, entry.repo);
					if (held !== undefined && held.state !== "computed" && held.data.root === entry.root) continue;
					await context.features.create(PROOF, {
						manifestVersion: now.manifestVersion,
						repo: entry.repo,
						root: entry.root,
						count: entry.count,
						corpusRoot: now.root,
						digest,
						inclusion: { leaf: path.leaf, index: path.index, treeSize: path.treeSize, path: path.path },
					});
					for await (const older of walkRecords<ProofData>(context, PROOF, { repo: entry.repo, state: LIVE_PROOF })) {
						if (older.data.manifestVersion < now.manifestVersion) await context.features.act(PROOF, older.key, "supersede", {});
					}
				}
			}
			// The proofs of one manifest share its corpus root: one verification answers for all of them.
			const statuses = new Map<string, ReturnType<typeof anchorOf>>();
			await openProofs(context, deadline(context.deps, PROOF_BUDGET_MS), async (record) => {
				if (record.state === "computed") {
					await context.features.act(PROOF, record.key, "commit", {});
					return;
				}
				const root = record.data.corpusRoot;
				let status = statuses.get(root);
				if (status === undefined) {
					status = anchorOf(context, root);
					statuses.set(root, status);
				}
				const anchor = await status;
				if (anchor?.status === "anchored") await context.features.act(PROOF, record.key, "anchor", {});
				else if (record.state === "committed" && overdue(context.deps, anchor)) await context.features.act(PROOF, record.key, "miss", {});
			});
		},
	},
});

export const regressionRootModules: readonly FeatureModule[] = [regression, roots, proof];
