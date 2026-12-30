/**
 * The data plane's MCP tools: `dataplane_describe`, `dataplane_get`, `dataplane_act` and `dataplane_query`. Registered
 * only while `SUBSTRATE_DATAPLANE` is on; guest surfaces lose them like every tool not named for them.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { json } from "../../mcp-attribution.ts";
import { SURFACES, type Surface } from "../../types.ts";
import type { FeatureSurface } from "../catalogue/spec.ts";
import type { FeatureEngine } from "./engine.ts";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_CHARS, MAX_SEARCH_LIMIT } from "./search.ts";
import type { Actor, Refusal } from "./types.ts";

const featureArg = z.string().max(64).describe("a catalogue feature id, e.g. CF-CORE-01");
const keyArg = z.string().min(1).max(256).describe("the record's key");
const inputArg = z.record(z.string(), z.unknown()).optional().describe("the action's or query's input; dataplane_describe gives its JSON Schema");

const UNAUTHENTICATED: Refusal = { ok: false, code: "dataplane.forbidden", error: "the data plane needs an authenticated surface" };

function reply(outcome: { readonly ok: boolean } | Refusal) {
	return outcome.ok ? json(outcome) : { ...json(outcome), isError: true };
}

interface Recipe {
	/** Every data plane surface the recipe calls: it is told only where all of them run. */
	readonly surfaces: readonly FeatureSurface[];
	readonly text: string;
}

const RECIPES: readonly Recipe[] = [
	{
		surfaces: ["swarm"],
		text: 'Claim files before shared edits: CF-SWARM-20 create {taskId, sessionId, host, repo: "owner/name", regions: [{pathPrefix, mode: "write"}], ttlSeconds}; state held: edit, then action release; contended (data.blockedBy names who): do not edit.',
	},
	{
		surfaces: ["core"],
		text: "Hand off work: CF-CORE-16 create {runId, packetDigest (sha256), repo, toRole, members, artefacts: [{path, commit}]}; the receiver runs claim {sessionId, role}, then accept {sessionId}.",
	},
	{ surfaces: ["operations"], text: "Before a deploy: query CF-OPERATIONS-05 check {tag} (frozen?) and CF-OPERATIONS-01 current {host}." },
	{ surfaces: ["ultrathink"], text: "Test evidence for a plan criterion: CF-ULTRATHINK-15 create {planSessionId, criterion, repo}, claim {receipts, sessionId}; another surface runs prove." },
	{ surfaces: ["ultrathink"], text: "Review findings: CF-ULTRATHINK-13 create {reviewId, findingKey, severity, author, path, startLine, endLine, repo}; the author runs dispute {rebuttal}, or fix after committing." },
];

const BUDGET_RECIPE: Recipe = { surfaces: ["core"], text: "Token budget: loop_budget_set {graph_id, max_tokens}, then CF-CORE-14 create {runId, ordinal, poolKey: graph_id, tokens}; settle {used}." };

/** The MCP server's `instructions`: what the data plane is for, and the calls of the common agent moments. */
export function dataplaneInstructions(engine: Pick<FeatureEngine, "runs">, loopBudget: boolean): string {
	const recipes = (loopBudget ? [...RECIPES, BUDGET_RECIPE] : RECIPES).filter((recipe) => recipe.surfaces.every((surface) => engine.runs(surface)));
	return [
		"The data plane holds shared records other agents see: claims, handoffs, evidence, budgets, reviews. Before hand-building a tracker or lock file, call dataplane_describe {search: \"what you want to do\"}; you_can says what you may do. " +
			"dataplane_act creates (action \"create\") and moves records, dataplane_query asks, dataplane_get reads. Decisions and facts go to memory_write/memory_search, not here. " +
			"Some features react to events you record with events_emit (observed_events in dataplane_describe).",
		...recipes.map((recipe) => `- ${recipe.text}`),
	].join("\n");
}

export function registerDataplaneTools(server: McpServer, engine: FeatureEngine, caller: { readonly surface: Surface | null; readonly isOperator: boolean }): void {
	const actor: Actor | null = caller.surface === null ? null : { surface: caller.surface, isOperator: caller.isOperator, isServer: false };

	server.registerTool(
		"dataplane_describe",
		{
			title: "Describe data plane features",
			description:
				"Shared data plane records that agents coordinate through: file claims, handoffs, deploy checks, test evidence, review findings, token budgets and many more. " +
				"Use it before hand-building a tracker, checklist or lock file, and when you need to know what other agents hold. " +
				"To find a feature, pass `search` with what you want to do in plain words: it answers the best matches with their actions and queries, and `you_can` says which of them you may call. " +
				"With `feature`: its states and, for create and every action and query, the role that may call it and the input's JSON Schema. " +
				"Without either: every feature's id, name, actions and queries (large; narrow by `surface`).",
			inputSchema: {
				feature: featureArg.optional(),
				search: z.string().min(1).max(MAX_SEARCH_CHARS).optional().describe("what you want to do, e.g. \"approve a skill\""),
				limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional().describe(`how many matches a search answers, ${DEFAULT_SEARCH_LIMIT} if not given`),
				surface: z.string().max(32).optional().describe("a catalogue surface, e.g. swarm or memory"),
			},
			annotations: { readOnlyHint: true },
		},
		async ({ feature, search, limit, surface }) => reply(engine.describe(feature, surface, search === undefined ? undefined : { text: search, limit, actor })),
	);
	server.registerTool(
		"dataplane_get",
		{
			title: "Read data plane records",
			description: "One record of a feature by `key`, or without a key the records matching the filters, most recently updated first. A feature decides who may read a record; by default its creator and operators.",
			inputSchema: {
				feature: featureArg,
				key: keyArg.optional(),
				state: z.union([z.string().max(64), z.array(z.string().max(64)).min(1).max(32)]).optional(),
				owner: z.enum(SURFACES).optional().describe("the surface that created the record"),
				repo: z.string().max(256).optional().describe("owner/name"),
				key_prefix: z.string().max(256).optional(),
				limit: z.number().int().min(1).max(500).optional(),
			},
			annotations: { readOnlyHint: true },
		},
		async ({ feature, key, state, owner, repo, key_prefix, limit }) => {
			if (actor === null) return reply(UNAUTHENTICATED);
			if (key !== undefined) return reply(await engine.get(actor, feature, key));
			return reply(
				await engine.list(actor, feature, {
					...(state === undefined ? {} : { state }),
					...(owner === undefined ? {} : { owner }),
					...(repo === undefined ? {} : { repo }),
					...(key_prefix === undefined ? {} : { keyPrefix: key_prefix }),
					...(limit === undefined ? {} : { limit }),
				}),
			);
		},
	);
	server.registerTool(
		"dataplane_act",
		{
			title: "Move a data plane record",
			description:
				"`action` \"create\" makes a record from `input` (the same inputs name one record, so a retry replays); any other action moves the record named by `key`. " +
				"Roles, repository scope and the feature's guards apply; `replayed: true` means the same call already made this move. `dataplane.conflict`: read the record and try again.",
			inputSchema: { feature: featureArg, action: z.string().min(1).max(64), key: keyArg.optional(), input: inputArg },
		},
		async ({ feature, action, key, input }) => {
			if (actor === null) return reply(UNAUTHENTICATED);
			if (action === "create") return reply(await engine.create(actor, feature, input));
			if (key === undefined) return reply({ ok: false, code: "dataplane.invalid-input", error: `${action} needs the record's key` });
			return reply(await engine.act(actor, feature, key, action, input));
		},
	);
	server.registerTool(
		"dataplane_query",
		{
			title: "Query a data plane feature",
			description: "A question a feature answers (a proof, a report, advice); some queries also record what they find. dataplane_describe lists each feature's queries.",
			inputSchema: { feature: featureArg, query: z.string().min(1).max(64), input: inputArg },
			annotations: { readOnlyHint: false },
		},
		async ({ feature, query, input }) => {
			if (actor === null) return reply(UNAUTHENTICATED);
			return reply(await engine.query(actor, feature, query, input));
		},
	);
}
