/** The door the MCP tools and the REST routes use: the registry over the running Substrate. */
import { renderInsight, renderInsightIndex } from "./html.ts";
import { type InsightAnswer, listInsights, runInsight } from "./registry.ts";
import { type InsightCaller, type InsightHost, substrateSources } from "./sources.ts";

export function runHostInsight(host: InsightHost, caller: InsightCaller, id: string, args: unknown): Promise<InsightAnswer> {
	return runInsight(id, args, { caller, sources: (known, deadline) => substrateSources(host, known, deadline) });
}

export interface InsightResponse {
	status: number;
	contentType: string;
	body: string;
}

const HTML = "text/html; charset=utf-8";
const JSON_TYPE = "application/json";

/** `GET /insights`: HTML unless the caller asks for JSON. */
export function insightIndexResponse(caller: InsightCaller, accept: string): InsightResponse {
	if (caller.surface === null) return { status: 401, contentType: JSON_TYPE, body: JSON.stringify({ ok: false, reason: "unauthenticated" }) };
	const insights = listInsights(caller);
	return accept.includes(JSON_TYPE) ? { status: 200, contentType: JSON_TYPE, body: JSON.stringify({ ok: true, insights }) } : { status: 200, contentType: HTML, body: renderInsightIndex(insights) };
}

/**
 * `GET /insights/:id`: JSON unless the caller accepts HTML. The query string carries the arguments: a repeated parameter keeps its
 * last value, and that one value is both checked and used; the registry coerces and bounds `limit` and refuses an unknown name.
 */
export async function insightResponse(host: InsightHost, caller: InsightCaller, id: string, query: URLSearchParams, accept: string): Promise<InsightResponse> {
	const answer = await runHostInsight(host, caller, id, Object.fromEntries(query));
	const status = answer.ok ? 200 : answer.status;
	return accept.includes("text/html") ? { status, contentType: HTML, body: renderInsight(answer) } : { status, contentType: JSON_TYPE, body: JSON.stringify(answer) };
}
