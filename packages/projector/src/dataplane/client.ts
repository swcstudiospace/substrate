/**
 * The bounded, fail-open calls a harness makes to the substrate: `POST /events` and the data plane's MCP tools
 * (`dataplane_act`, `dataplane_query`, `dataplane_get`) as stateless JSON-RPC `tools/call` requests to `/mcp`.
 */
import { resolveBearer } from "../../../cli/src/token.ts";
import { envFlag } from "../../../mcp-server/src/env-flag.ts";
import { REPORT_HEADER } from "../../../mcp-server/src/dataplane/contracts.ts";

export type Env = Record<string, string | undefined>;
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_URL = "http://127.0.0.1:7410";
const REQUEST_TIMEOUT_MS = 1500;

/** The client hooks of the data plane run only while `SUBSTRATE_DATAPLANE` is on in the harness environment. */
export const dataplaneEnabled = (env: Env): boolean => envFlag(env.SUBSTRATE_DATAPLANE);

export interface Link {
	surface: string;
	env: Env;
	fetchImpl: FetchLike;
	/** One deadline shared by several requests; without it each request has its own. */
	signal?: AbortSignal;
}

export const serverUrl = (env: Env): string => (env.SUBSTRATE_URL?.trim() || DEFAULT_URL).replace(/\/+$/, "");

async function post(link: Link, path: string, accept: string | null, body: unknown, extra?: Record<string, string>): Promise<Response> {
	const token = resolveBearer(link.surface, link.env);
	return link.fetchImpl(`${serverUrl(link.env)}${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(accept === null ? {} : { accept }),
			...(token === null ? {} : { authorization: `Bearer ${token}` }),
			...extra,
		},
		body: JSON.stringify(body),
		signal: link.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function parseObject(text: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(text);
		return isRecord(value) ? value : null;
	} catch {
		return null;
	}
}

export interface Emitted {
	/** The server took the event. */
	ok: boolean;
	/** Its ledger id, when the reply named it. */
	id?: string;
	/** The status of a refusal; absent when the server did not answer. */
	status?: number;
}

/** Sends one event, marked as capture reporting so the server makes no receipt for the post. Never throws. */
export async function postEvent(link: Link, event: Record<string, unknown>, headers?: Record<string, string>): Promise<Emitted> {
	try {
		const response = await post(link, "/events", null, { ...event, surface: link.surface }, { [REPORT_HEADER]: "1", ...headers });
		if (!response.ok) return { ok: false, status: response.status };
		const id = parseObject(await response.text().catch(() => ""))?.["id"];
		return typeof id === "string" ? { ok: true, id } : { ok: true };
	} catch {
		return { ok: false };
	}
}

/** The tool's own outcome (`{ ok: true, ... }` or a refusal), or null when the server did not answer with one. Never throws. */
export async function callTool(link: Link, name: "dataplane_act" | "dataplane_query" | "dataplane_get", args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
	try {
		const response = await post(link, "/mcp", "application/json, text/event-stream", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
		const text = await response.text();
		// A plain JSON body, or the `data:` line of an SSE reply that carries the result.
		const envelope =
			parseObject(text) ??
			text
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => parseObject(line.slice(5)))
				.find((value) => value !== null && "result" in value);
		const result = envelope?.["result"];
		if (!isRecord(result) || !Array.isArray(result["content"])) return null;
		const first: unknown = result["content"][0];
		return isRecord(first) && typeof first["text"] === "string" ? parseObject(first["text"]) : null;
	} catch {
		return null;
	}
}

/** The record an accepted `dataplane_act` or `dataplane_get` answered with, else null. */
export function recordOf(outcome: Record<string, unknown> | null): { key: string; state: string; data: Record<string, unknown> } | null {
	const record = outcome?.["ok"] === true ? outcome["record"] : undefined;
	if (!isRecord(record) || typeof record["key"] !== "string" || typeof record["state"] !== "string" || !isRecord(record["data"])) return null;
	return { key: record["key"], state: record["state"], data: record["data"] };
}
