/**
 * Reads of a repository's base branch through the planning checkouts the server is configured with
 * (`SUBSTRATE_PLANNING_ROOTS`). Read-only, fixed argv, no shell. A checkout answers for the refs it has fetched.
 */
import { gitOriginUrl, spawnGit, type GitRunner } from "../../../planning/checkout.ts";
import type { FeatureDeps } from "../../engine/types.ts";

export interface RepoSource {
	/** The commit the base branch names, or null when no configured checkout can answer. */
	baseHead(repo: string): Promise<string | null>;
	/** The commit the fetched remote branch names, or null. */
	branchHead(repo: string, branch: string): Promise<string | null>;
	/** File content at `ref`; null when absent or unreadable. */
	read(repo: string, ref: string, path: string): Promise<string | null>;
	/** Null when the question could not be asked. */
	exists(repo: string, ref: string, path: string): Promise<boolean | null>;
	/** Paths of files under `dir` at `ref`, or null when unreadable. */
	list(repo: string, ref: string, dir: string): Promise<string[] | null>;
	/** When the newest commit touching `path` at `ref` was committed. */
	committedAt(repo: string, ref: string, path: string): Promise<string | null>;
	/** Submodule pins at `ref`, path to commit. */
	gitlinks(repo: string, ref: string): Promise<Map<string, string> | null>;
	/** Whether merging `head` into `base` conflicts; null when it cannot be judged. */
	conflicts(repo: string, base: string, head: string): Promise<boolean | null>;
	isAncestor(repo: string, commit: string, ref: string): Promise<boolean | null>;
	firstParent(repo: string, commit: string): Promise<string | null>;
}

const REF_RE = /^[0-9a-f]{40}$/;
const PATH_RE = /^(?!-)(?!.*(?:^|\/)\.\.(?:\/|$))[^\0:]{1,400}$/;
const SLUG_RE = /[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

export type RepoSourceFactory = (deps: FeatureDeps) => RepoSource;

export function gitRepoSource(run: GitRunner = spawnGit): RepoSourceFactory {
	return (deps) => {
		const planning = deps.config.planning;
		const roots = planning.ok ? planning.settings.checkouts.map((checkout) => checkout.root) : [];
		const rootOf = async (repo: string): Promise<string | null> => {
			for (const root of roots) {
				const asked = run === spawnGit ? await gitOriginUrl(root) : null;
				const url = asked === null ? await output(root, ["config", "--get", "remote.origin.url"]) : asked.kind === "value" ? asked.url : null;
				const slug = url === null ? null : SLUG_RE.exec(url.trim());
				if (slug !== null && `${slug[1]}/${slug[2]}` === repo) return root;
			}
			return null;
		};
		const output = async (root: string, args: readonly string[]): Promise<string | null> => {
			const result = await run(root, args);
			return result.kind === "exit" && result.code === 0 ? result.stdout : null;
		};
		const code = async (repo: string, args: readonly string[]): Promise<number | null> => {
			const root = await rootOf(repo);
			if (root === null) return null;
			const result = await run(root, args);
			return result.kind === "exit" ? result.code : null;
		};
		const text = async (repo: string, args: readonly string[]): Promise<string | null> => {
			const root = await rootOf(repo);
			return root === null ? null : output(root, args);
		};
		const safe = (ref: string, path?: string): boolean => REF_RE.test(ref) && (path === undefined || PATH_RE.test(path));
		return {
			async baseHead(repo) {
				const named = (await text(repo, ["rev-parse", "--abbrev-ref", "origin/HEAD"]))?.trim();
				const base = named !== undefined && /^origin\/[A-Za-z0-9._/-]+$/.test(named) && named !== "origin/HEAD" ? named : "origin/main";
				const sha = (await text(repo, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]))?.trim();
				return sha !== undefined && REF_RE.test(sha) ? sha : null;
			},
			async branchHead(repo, branch) {
				if (!/^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/.test(branch)) return null;
				const sha = (await text(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}^{commit}`]))?.trim();
				return sha !== undefined && REF_RE.test(sha) ? sha : null;
			},
			async read(repo, ref, path) {
				return safe(ref, path) ? text(repo, ["show", `${ref}:${path}`]) : null;
			},
			async exists(repo, ref, path) {
				if (!safe(ref, path)) return null;
				if ((await code(repo, ["cat-file", "-e", `${ref}^{commit}`])) !== 0) return null;
				const found = await code(repo, ["cat-file", "-e", `${ref}:${path}`]);
				return found === null ? null : found === 0;
			},
			async list(repo, ref, dir) {
				if (!safe(ref, dir)) return null;
				const listed = await text(repo, ["ls-tree", "-r", "--name-only", ref, "--", dir]);
				return listed === null ? null : listed.split("\n").filter((line) => line !== "");
			},
			async committedAt(repo, ref, path) {
				if (!safe(ref, path)) return null;
				const stamp = (await text(repo, ["log", "-1", "--format=%cI", ref, "--", path]))?.trim();
				return stamp === undefined || stamp === "" ? null : new Date(stamp).toISOString();
			},
			async gitlinks(repo, ref) {
				if (!safe(ref)) return null;
				const tree = await text(repo, ["ls-tree", "-r", ref]);
				if (tree === null) return null;
				const links = new Map<string, string>();
				for (const line of tree.split("\n")) {
					const match = /^160000 commit ([0-9a-f]{40})\t(.+)$/.exec(line);
					if (match?.[1] !== undefined && match[2] !== undefined) links.set(match[2], match[1]);
				}
				return links;
			},
			async conflicts(repo, base, head) {
				if (!safe(base) || !safe(head)) return null;
				const status = await code(repo, ["merge-tree", "--write-tree", base, head]);
				return status === 0 ? false : status === 1 ? true : null;
			},
			async isAncestor(repo, commit, ref) {
				if (!safe(commit) || !safe(ref)) return null;
				const status = await code(repo, ["merge-base", "--is-ancestor", commit, ref]);
				return status === 0 ? true : status === 1 ? false : null;
			},
			async firstParent(repo, commit) {
				if (!safe(commit)) return null;
				const sha = (await text(repo, ["rev-parse", "--verify", "--quiet", `${commit}^1`]))?.trim();
				return sha !== undefined && REF_RE.test(sha) ? sha : null;
			},
		};
	};
}
