/**
 * The data plane's gate on every MCP tool call (CF-SUBSTRATE-04 to 07): a quarantined tool or a removed input shape is
 * refused, a call that is not annotated read-only and names a call id runs once, and a call that names a deadline is held to it. Every check
 * that cannot be read lets the call through, except the claim store for a mutating call (CF-SUBSTRATE-06).
 */
import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { within } from "../../fabric/gather.ts";
import { json } from "../../mcp-attribution.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { openBudget, runIdempotent } from "../features/substrate/calls.ts";
import { negotiateContract, quarantineFor } from "../features/substrate/tools.ts";

/** `_meta` keys of a tool call. A client that retries a write sends the same call id. */
export const CALL_ID_META = "substrate/call_id";
export const DEADLINE_META = "substrate/deadline_ms";
const CHECK_MS = 500;
/** Their replies carry a lease id or a session binding, which a stored result would expose; each renews on its own. */
const SECRET_REPLY = /^(graph_claim|graph_heartbeat|live_session)/;

export interface ToolReply {
	content: { type: "text"; text: string }[];
	isError?: boolean;
}

const failed = (body: Record<string, unknown>): ToolReply => ({ ...json(body), isError: true });

/** `readOnly` is the tool's `readOnlyHint`; any other tool counts as mutating. */
export async function dispatchTool(engine: FeatureEngine, surface: string, tool: string, args: Record<string, unknown>, meta: Record<string, unknown>, execute: () => Promise<ToolReply>, readOnly = false): Promise<ToolReply> {
	if (!engine.runs("substrate")) return execute();
	const context = engine.serverContext();
	const { features } = context;
	const [quarantine, contract] = await Promise.all([
		within(() => quarantineFor(context, tool, surface), CHECK_MS),
		within(() => negotiateContract(features, tool, Object.keys(args)), CHECK_MS),
	]);
	if (quarantine.ok && quarantine.value !== null) return failed({ error: "tool-quarantined", tool, reason: quarantine.value.reason, expires_at: quarantine.value.expiresAt });
	const successor = contract.ok ? contract.value.successor : null;
	if (contract.ok && !contract.value.accepted) return failed({ error: "tool-contract-removed", tool, successor });

	const rawCallId = meta[CALL_ID_META];
	const callId = typeof rawCallId === "string" && /^[A-Za-z0-9_.:/-]{1,100}$/.test(rawCallId) ? rawCallId : null;
	const mutating = !readOnly;
	/** The call id a retry is deduplicated on; null when a retry would run the tool again. */
	const claimId = mutating && !SECRET_REPLY.test(tool) ? callId : null;
	const once = async (): Promise<ToolReply> => {
		if (claimId === null) return execute();
		const outcome = await runIdempotent(context, { surface, tool, callId: claimId, args, mutating, nativeKey: typeof args["idempotency_key"] === "string" }, execute);
		switch (outcome.status) {
			case "executed":
				return outcome.result as ToolReply;
			case "replayed":
				return outcome.truncated ? { ...json({ replayed: true, truncated: true, problem: "the call already ran; its result was too large to keep" }) } : (outcome.result as ToolReply);
			case "in_flight":
				return failed({ error: "tool-call-in-flight", call_id: claimId });
			case "refused":
				return failed({ error: "tool-call-refused", call_id: claimId, problem: outcome.reason });
		}
	};
	const bounded = async (): Promise<ToolReply> => {
		const deadline = meta[DEADLINE_META];
		if (typeof deadline !== "number" || !Number.isInteger(deadline) || deadline < 1) return once();
		const budget = await openBudget(context, randomUUID(), Math.min(deadline, 3_600_000));
		try {
			const step = mutating ? await budget.write("tool", callId ?? budget.requestId, once) : await budget.read("tool", once);
			if (step.status === "ok") return step.value;
			if (step.status === "unknown") return failed({ error: "deadline-exceeded", status: "unknown", ...(claimId === null ? { replayable: false } : { replayable: true, call_id: claimId }) });
			if (step.status === "failed") return failed({ error: "tool-failed", tool });
			return failed({ error: "deadline-exceeded", status: step.status });
		} finally {
			await budget.finish();
		}
	};
	const reply = await bounded();
	return successor === null ? reply : { ...reply, content: [...reply.content, { type: "text", text: JSON.stringify({ contract_successor: successor }) }] };
}

interface CallExtra {
	_meta?: Record<string, unknown>;
}

/** Routes every tool registered after this call through {@link dispatchTool}. */
export function gateDataplaneCalls(server: McpServer, engine: FeatureEngine, surface: string): void {
	if (!engine.runs("substrate")) return;
	const register = server.registerTool.bind(server) as (...a: never[]) => unknown;
	(server as { registerTool: (...a: never[]) => unknown }).registerTool = ((name: string, config: { inputSchema?: unknown; annotations?: { readOnlyHint?: boolean } }, handler: (...a: unknown[]) => Promise<ToolReply>) => {
		const gated = (...a: unknown[]) => {
			const withArgs = config.inputSchema !== undefined;
			const args = withArgs ? (a[0] as Record<string, unknown>) : {};
			const extra = (withArgs ? a[1] : a[0]) as CallExtra | undefined;
			return dispatchTool(engine, surface, name, args, extra?._meta ?? {}, () => handler(...a), config.annotations?.readOnlyHint === true);
		};
		return (register as (n: string, c: unknown, h: typeof gated) => unknown)(name, config, gated);
	}) as never;
}
