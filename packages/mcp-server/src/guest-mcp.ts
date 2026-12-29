/**
 * The MCP half of the guest chokepoint (`guest-tenants.ts`): it works on the server's own tool registry after every tool is
 * registered, so a tool added later is removed for a guest without anyone naming it.
 */
import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GUEST_TOOLS, guestCall, guestRefusal, type GuestTenants } from "./guest-tenants.ts";
import type { Substrate } from "./service.ts";
import type { GuestSurface } from "./types.ts";

function reply(value: unknown, isError = false) {
	return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }], ...(isError ? { isError: true } : {}) };
}

/**
 * Removes every registered tool that is not in `allowed`. It works on the registry itself, so a tool registered before the call is
 * closed without anyone naming it. ADR 0036 confines anonymous steering with it.
 */
export function confineTools(server: McpServer, allowed: ReadonlySet<string>): void {
	// The SDK exposes no listing of what it registered; its registry is the one place every tool is.
	const registry: Record<string, RegisteredTool> = server["_registeredTools"];
	for (const [name, tool] of Object.entries(registry)) if (!allowed.has(name)) tool.remove();
}

/** Leaves a guest the allowlisted tools only, each confined; none at all for a guest no tenant holds. */
export function confineGuestTools(server: McpServer, substrate: Substrate, guests: GuestTenants, surface: GuestSurface): void {
	const tenant = guests.tenantOf.get(surface);
	// The SDK exposes no listing of what it registered; its registry is the one place every tool is.
	const registry: Record<string, RegisteredTool> = server["_registeredTools"];
	for (const [name, tool] of Object.entries(registry)) {
		if (tenant === undefined || !GUEST_TOOLS.has(name)) {
			tool.remove();
			continue;
		}
		const registered = tool.handler;
		tool.handler = async (args: Record<string, unknown>, extra: unknown) => {
			const call = guestCall(surface, tenant, name, args);
			if (!call.ok) return reply(call.refusal, true);
			// Reads never run the shared composition: it merges every bank and plane.
			if (name === "memory_search") return reply(await substrate.guestMemorySearch(surface, tenant, String(call.args.query), typeof call.args.limit === "number" ? call.args.limit : undefined));
			if (name === "memory_recall") return reply(await substrate.guestMemoryRecall(surface, tenant, String(call.args.query)));
			if (typeof registered !== "function") return reply(guestRefusal("guest-tool", "that tool is not open to guests"), true);
			return Reflect.apply(registered, undefined, [call.args, extra]);
		};
	}
}
