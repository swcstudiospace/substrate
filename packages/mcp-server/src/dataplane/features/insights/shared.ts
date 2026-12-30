import { createHash } from "node:crypto";
import { z } from "zod";
import { operatorSurfaces } from "../../../config.ts";
import { authorizeRepo } from "../../../repo-scope.ts";
import type { Surface } from "../../../types.ts";
import type { Actor, FeatureDeps, ServerContext } from "../../engine/types.ts";
import type { InsightsPorts } from "./ports.ts";
import type { HistoryEntry } from "./watch.ts";

export const WATCH = "CF-INSIGHTS-01";

export const NONE = z.strictObject({});
export const Name = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/);
export const RepoName = z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
export const SurfaceName = z.string().min(1).max(64).regex(/^[a-z0-9-]+$/).transform((value) => value as Surface);
export const Reason = z.string().min(1).max(400);
export const Iso = z.iso.datetime();

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const sha = (value: string, length = 16): string => createHash("sha256").update(value).digest("hex").slice(0, length);
export const nowMs = (context: ServerContext): number => context.deps.now().getTime();
export const iso = (ms: number): string => new Date(ms).toISOString();
export const floorTo = (ms: number, size: number): number => Math.floor(ms / size) * size;

export const isOperatorSurface = (deps: FeatureDeps, surface: Surface): boolean => operatorSurfaces(deps.config).has(surface);
export const repoGranted = (deps: FeatureDeps, surface: Surface, repo: string | null | undefined): boolean =>
	repo === null || repo === undefined || authorizeRepo(deps.config.repoScope, surface, repo).ok;
export const selfOrOperator = (actor: Actor, surface: string): boolean => actor.isServer || actor.isOperator || actor.surface === surface;

/** Why `surface` may not run the insight over `repo` now, or null. */
export function insightRefusal(deps: FeatureDeps, ports: InsightsPorts, surface: Surface, insightId: string, repo: string | null | undefined, isOperator = isOperatorSurface(deps, surface)): string | null {
	const insight = ports.catalog().find((entry) => entry.id === insightId);
	if (insight === undefined) return "no insight has that id";
	if (insight.requires === "operator" && !isOperator) return "that insight needs an operator";
	return repoGranted(deps, surface, repo) ? null : "that repository is not granted to the surface";
}

const Argument = z.string().min(1).max(300);
export const InsightArguments = z.strictObject({
	repo: Argument.optional(),
	scope: Argument.optional(),
	ref: Argument.optional(),
	graph_id: Argument.optional(),
	pr_url: Argument.optional(),
	limit: z.string().regex(/^\d{1,2}$/).optional(),
});
export const definedArgs = (args: z.infer<typeof InsightArguments>): Record<string, string> =>
	Object.fromEntries(Object.entries(args).filter((entry): entry is [string, string] => entry[1] !== undefined));

export const fingerprints = (entry: Pick<HistoryEntry, "digests">): Map<string, string> => new Map(entry.digests.map((pair) => [pair.slice(0, 16), pair.slice(17)]));

export const watchKey = (owner: string, insightId: string, args: Readonly<Record<string, string>>): string =>
	`${owner}|${insightId}|${sha(JSON.stringify(Object.entries(args).sort(([a], [b]) => (a < b ? -1 : 1))))}`;

export const lastUsable = (history: readonly HistoryEntry[]): HistoryEntry | undefined => history.findLast((entry) => entry.state !== "unavailable");
