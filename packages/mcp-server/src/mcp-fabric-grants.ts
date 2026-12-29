/**
 * Per-caller restrictions the MCP server applies: the anonymous bridge's refusals and the Identity Fabric tool grants.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Surface } from "./types.ts";

/** Bridge restrictions. Absent on a bare local run, which keeps today's defaults. */
export function bridgeBlock(
	callerSurface: Surface | null,
	bridgeSurfaces: ReadonlySet<Surface> | undefined,
	kind: "emit" | "claim" | "handoff",
	named: Surface | null,
): string | null {
	if (callerSurface !== null || bridgeSurfaces === undefined) return null;
	if (kind === "handoff") {
		return "an untokened handoff must name its surface and cannot default to claude-code";
	}
	if (named !== null && bridgeSurfaces.has(named)) {
		return kind === "claim"
			? "an untokened caller cannot claim as a surface that has a token"
			: "an untokened caller cannot emit as a surface that has a token";
	}
	return null;
}

/** The only tools an unauthenticated steering caller (Emergency Fix 1) may invoke; everything else is refused at the registry. */
export const ANONYMOUS_STEERING_TOOLS = [
	"docs_steering_session",
	"steering_session_heartbeat",
	"steering_session_close",
	"steering_queue",
	"steering_list",
	"steering_acknowledge",
] as const;

// Emergency Fix 1: an untokened caller admitted by SUBSTRATE_STEERING_ANONYMOUS
// may invoke the live-session steering tools and nothing else. Modelled on
// gateFabricTools: the refusal is a typed tool error, not a transport refusal,
// so the caller sees exactly which boundary it met.
export function gateAnonymousSteeringTools(server: McpServer, allowed: readonly string[]): void {
	const granted = new Set(allowed);
	const originalRegisterTool = server.registerTool.bind(server) as (...a: never[]) => unknown;
	(server as { registerTool: (...a: never[]) => unknown }).registerTool = ((name: string, config: unknown, handler: (...a: unknown[]) => Promise<unknown>) => {
		const gated = async (...a: unknown[]) => {
			if (!granted.has(name)) {
				return { content: [{ type: "text" as const, text: JSON.stringify({ error: "anonymous-steering-only", operation: name, reason: "anonymous-steering-only" }) }], isError: true };
			}
			return handler(...a);
		};
		return (originalRegisterTool as (n: string, c: unknown, h: typeof gated) => unknown)(name, config, gated);
	}) as never;
	// The SDK `tool()` alias must not bypass the gate, as in gateFabricTools.
	interface ToolAlias { tool(name: string, ...rest: unknown[]): unknown }
	const aliasHolder: ToolAlias = server;
	const originalTool = aliasHolder.tool;
	aliasHolder.tool = (name: string, ...rest: unknown[]) => {
		const idx = rest.findLastIndex((a) => typeof a === "function");
		if (idx < 0) return originalTool.call(server, name, ...rest);
		const handler = rest[idx] as (...a: unknown[]) => Promise<unknown>;
		const gated = async (...a: unknown[]) => {
			if (!granted.has(name)) {
				return { content: [{ type: "text" as const, text: JSON.stringify({ error: "anonymous-steering-only", operation: name, reason: "anonymous-steering-only" }) }], isError: true };
			}
			return handler(...a);
		};
		const next = [...rest]; next[idx] = gated;
		return originalTool.call(server, name, ...next);
	};
}

// F-3 (MCP path): a fabric-attributed caller (dual/enforce accept)
// may invoke only tools whose name — its operation — the credential
// grants. Legacy/shadow callers carry no attribution and are unaffected.
export function gateFabricTools(server: McpServer, operations: readonly string[]): void {
	const granted = new Set(operations);
	const originalRegisterTool = server.registerTool.bind(server) as (...a: never[]) => unknown;
	(server as { registerTool: (...a: never[]) => unknown }).registerTool = ((name: string, config: unknown, handler: (...a: unknown[]) => Promise<unknown>) => {
		const gated = async (...a: unknown[]) => {
			if (!granted.has(name)) {
				return { content: [{ type: "text" as const, text: JSON.stringify({ error: "operation-not-granted", operation: name, reason: "operation-not-granted" }) }], isError: true };
			}
			return handler(...a);
		};
		return (originalRegisterTool as (n: string, c: unknown, h: typeof gated) => unknown)(name, config, gated);
	}) as never;
	// F-5: the SDK `tool()` alias must not bypass the gate.
	interface ToolAlias { tool(name: string, ...rest: unknown[]): unknown }
	const aliasHolder: ToolAlias = server;
	const originalTool = aliasHolder.tool;
	aliasHolder.tool = (name: string, ...rest: unknown[]) => {
		const idx = rest.findLastIndex((a) => typeof a === "function");
		if (idx < 0) return originalTool.call(server, name, ...rest);
		const handler = rest[idx] as (...a: unknown[]) => Promise<unknown>;
		const gated = async (...a: unknown[]) => {
			if (!granted.has(name)) {
				return { content: [{ type: "text" as const, text: JSON.stringify({ error: "operation-not-granted", operation: name, reason: "operation-not-granted" }) }], isError: true };
			}
			return handler(...a);
		};
		const next = [...rest]; next[idx] = gated;
		return originalTool.call(server, name, ...next);
	};
}
