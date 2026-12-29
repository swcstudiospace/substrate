/**
 * The data plane's MCP tools: `dataplane_describe`, `dataplane_get`, `dataplane_act` and `dataplane_query`. Registered
 * only while `SUBSTRATE_DATAPLANE` is on; guest surfaces lose them like every tool not named for them.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { json } from "../../mcp-attribution.ts";
import { SURFACES, type Surface } from "../../types.ts";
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

export function registerDataplaneTools(server: McpServer, engine: FeatureEngine, caller: { readonly surface: Surface | null; readonly isOperator: boolean }): void {
	const actor: Actor | null = caller.surface === null ? null : { surface: caller.surface, isOperator: caller.isOperator, isServer: false };

	server.registerTool(
		"dataplane_describe",
		{
			title: "Describe data plane features",
			description:
				"The Continuum data plane features (ADR 0033). To find one, pass `search` with what you want to do in plain words: it answers the best matches with their actions and queries. " +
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
		async ({ feature, search, limit, surface }) => reply(engine.describe(feature, surface, search === undefined ? undefined : { text: search, limit })),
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
