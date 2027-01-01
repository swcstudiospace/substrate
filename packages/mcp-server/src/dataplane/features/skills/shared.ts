/** What the skills features share: the registry, the library port (gh and the mirror), and ledger reads. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { acquireLock, createExecFileRunner, type Runner, SKILL_NAME_RE } from "../../../skills/propose.ts";
import type { SkillRegistryRow } from "../../../skills/registry.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { type Actor, type FeatureDeps, walkLedger, type Writer, writerOf } from "../../engine/types.ts";

export const NONE = z.strictObject({});
export type None = z.infer<typeof NONE>;
export const SkillName = z.string().regex(SKILL_NAME_RE);
export const Slug = z.string().min(1).max(128);
export const Note = z.string().min(1).max(500);
export const Sha = z.string().regex(/^[0-9a-f]{40,64}$/);
export const PrNumber = z.number().int().min(1).max(2_147_483_647);
export const Library = z.string().min(3).max(200);

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
const REGISTRY_LIMIT = 10_000;
const MIRROR_WAIT_MS = 20_000;

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

export const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause)).slice(0, 300);

export const isHuman = (actor: Actor): boolean => actor.isOperator && !actor.isServer;

export const wrongLibrary = (deps: FeatureDeps, library: string): string | null =>
	library === deps.config.skills.repo ? null : `this deployment's skills library is ${deps.config.skills.repo}`;

/** Every registry row of the library. Throws when there is no index or it does not answer: never an empty guess. */
export async function registryRows(deps: FeatureDeps): Promise<SkillRegistryRow[]> {
	const index = deps.substrate.index;
	if (!index) throw new Error("the skills registry is unavailable: no index is configured");
	return index.listSkills(deps.config.skills.repo, null, REGISTRY_LIMIT);
}

/** Events of one action that `writer` really appended; a client's event of the same name is dropped. */
export async function written(deps: Pick<FeatureDeps, "ledger">, action: string, writer: Writer, since?: string): Promise<SubstrateEvent[]> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(deps, { action, ...(since === undefined ? {} : { since }) })) {
		if (writerOf(event) === writer) events.push(event);
	}
	return events;
}

export const text = (event: SubstrateEvent, field: string): string | null => {
	const value = event.payload[field];
	return typeof value === "string" ? value : null;
};

export interface PullRequest {
	readonly state: "OPEN" | "CLOSED" | "MERGED";
	readonly mergeSha: string | null;
	readonly headSha: string;
	/** The first commit of the pull request: what was proposed, before any review edit. */
	readonly firstSha: string;
	readonly files: readonly string[];
}

/** One skill directory at one commit: path inside the skill to content. */
export type Tree = ReadonlyMap<string, string>;

/** The skills library as gh and the server's mirror answer it. Every method throws rather than guess. */
export interface SkillLibrary {
	pr(prNumber: number): Promise<PullRequest>;
	mainSha(): Promise<string>;
	names(commit: string): Promise<string[]>;
	tree(commit: string, name: string): Promise<Tree>;
	/** One file of one skill, or null when the commit does not hold it. */
	file(commit: string, name: string, path: string): Promise<string | null>;
	introduced(name: string): Promise<{ mergeSha: string; prNumber: number | null } | null>;
	contains(commit: string, ancestor: string): Promise<boolean>;
}

export type LibraryPort = (deps: FeatureDeps) => SkillLibrary;

export function gitLibrary(run: Runner, repo: string, stateDir: string): SkillLibrary {
	const mirror = join(stateDir, "mirror.git");
	const exec = async (argv: readonly string[]): Promise<string> => {
		const result = await run(argv);
		if (result.code !== 0) throw new Error(`${argv[0]} ${argv[3] ?? argv[1]} failed: ${`${result.stderr}${result.stdout}`.trim().slice(-200)}`);
		return result.stdout;
	};
	const git = (...args: string[]): Promise<string> => exec(["git", "-C", mirror, ...args]);
	const fetchRef = async (ref: string): Promise<void> => {
		const release = await acquireLock(join(stateDir, "mirror.lock"), "mirror", MIRROR_WAIT_MS);
		try {
			await git("fetch", "origin", ref);
		} finally {
			release();
		}
	};
	const paths = async (commit: string, ...scope: string[]): Promise<string[]> => (await git("ls-tree", "-r", "--name-only", commit, ...scope)).split("\n").filter(Boolean);
	return {
		async pr(prNumber) {
			const view: unknown = JSON.parse(await exec(["gh", "pr", "view", String(prNumber), "--repo", repo, "--json", "state,mergeCommit,headRefOid,commits,files"]));
			const parsed = z
				.object({
					state: z.enum(["OPEN", "CLOSED", "MERGED"]),
					mergeCommit: z.object({ oid: Sha }).nullable(),
					headRefOid: Sha,
					commits: z.array(z.object({ oid: Sha })).min(1),
					files: z.array(z.object({ path: z.string() })),
				})
				.parse(view);
			await fetchRef(`pull/${prNumber}/head`);
			return {
				state: parsed.state,
				mergeSha: parsed.mergeCommit?.oid ?? null,
				headSha: parsed.headRefOid,
				firstSha: parsed.commits[0]?.oid ?? parsed.headRefOid,
				files: parsed.files.map((file) => file.path),
			};
		},
		async mainSha() {
			await fetchRef("main");
			return (await git("rev-parse", "refs/heads/main")).trim();
		},
		async names(commit) {
			return (await paths(commit)).flatMap((path) => /^([^/]+)\/SKILL\.md$/.exec(path)?.[1] ?? []);
		},
		async tree(commit, name) {
			const tree = new Map<string, string>();
			for (const path of await paths(commit, "--", name)) tree.set(path.slice(name.length + 1), await git("show", `${commit}:${path}`));
			return tree;
		},
		async file(commit, name, path) {
			const result = await run(["git", "-C", mirror, "show", `${commit}:${name}/${path}`]);
			return result.code === 0 ? result.stdout : null;
		},
		async introduced(name) {
			const [line] = (await git("log", "--diff-filter=A", "--format=%H%x09%s", "refs/heads/main", "--", `${name}/SKILL.md`)).split("\n");
			const [mergeSha, subject = ""] = (line ?? "").split("\t");
			if (!mergeSha) return null;
			const number = /\(#(\d+)\)\s*$|^Merge pull request #(\d+)/.exec(subject);
			return { mergeSha, prNumber: number ? Number(number[1] ?? number[2]) : null };
		},
		async contains(commit, ancestor) {
			return (await run(["git", "-C", mirror, "merge-base", "--is-ancestor", ancestor, commit])).code === 0;
		},
	};
}

export const liveLibrary: LibraryPort = (deps) => gitLibrary(createExecFileRunner({ gh: deps.config.skills.gh }), deps.config.skills.repo, deps.config.skills.stateDir);

/** The main branch's copy of a skill, hashed per path. */
export function digests(tree: Tree): Record<string, string> {
	return Object.fromEntries([...tree].map(([path, content]) => [path, sha256(content)]));
}

/** Paths on which two hashed trees differ, `before` being the reference. */
export function divergence(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): { path: string; kind: "added" | "removed" | "changed" }[] {
	return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((path) => {
		if (before[path] === after[path]) return [];
		return [{ path, kind: before[path] === undefined ? ("added" as const) : after[path] === undefined ? ("removed" as const) : ("changed" as const) }];
	});
}

export const isSurfaceActor = (actor: Actor, surface: Surface | string | null): boolean => actor.isServer || actor.isOperator || actor.surface === surface;
