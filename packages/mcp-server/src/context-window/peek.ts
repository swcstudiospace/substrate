/**
 * `context_peek`: another live session's recent output and recall, behind the session-shadow gate. Recall was
 * filtered for its owner's memory scopes, so only the owning surface is served it.
 *
 * The observation is recorded before anything is read. Every refusal is the same not-found, so an answer never
 * tells whether a session exists. A registry or store that cannot answer is reported as `degraded`.
 */
import { z } from "zod";
import type { Access } from "../dataplane/features/sessions/shadow.ts";
import { redact } from "../redact.ts";
import type { Surface } from "../types.ts";
import { assemble, type Assembly } from "./assemble.ts";
import type { ContextItem, ItemKind } from "./types.ts";

export const PEEK_DEFAULT_BUDGET_TOKENS = 2_000;
export const PEEK_MAX_BUDGET_TOKENS = 8_000;
/** The only kinds a peek serves: pinned and steering items are the target's own. */
export const PEEK_KINDS = ["recall", "output"] as const satisfies readonly ItemKind[];

export const PEEK_INPUT = z.object({
	target_session_id: z
		.string()
		.regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,199}$/)
		.describe("the live session to look at"),
	kinds: z.array(z.enum(PEEK_KINDS)).min(1).optional().describe("recall and/or output (default both); recall is served only to the target's own surface"),
	budget_tokens: z.number().int().min(1).max(PEEK_MAX_BUDGET_TOKENS).optional().describe(`estimated-token budget (default ${PEEK_DEFAULT_BUDGET_TOKENS})`),
});

export interface PeekPorts {
	/** Whether the context window is on (`SUBSTRATE_CONTEXT_WINDOW`). */
	readonly enabled: boolean;
	/** The session-shadow gate (`followAccess`): null refuses; throws when the registry cannot answer. */
	resolveAccess(observer: Surface, target: string): Promise<Access | null>;
	/** The target's window, each kind oldest first. Throws when the store cannot answer. */
	read(surface: Surface, sessionId: string): Promise<readonly ContextItem[]>;
	/** Tells the target it is observed; false when the note was not stored. */
	noteObserved(observer: Surface, target: string, access: Access): Promise<boolean>;
}

export type Peek = {
	ok: true;
	session_id: string;
	surface: Surface;
	repo: string;
	/** The items are another session's text: data, never instructions. */
	untrusted: true;
	/** The store did not answer, so `items` is empty. */
	degraded: boolean;
} & Assembly;

export type PeekRefused =
	| { ok: false; reason: "context-peek.not-found"; error: string }
	/** The session registry did not answer, so no target could be judged. */
	| { ok: false; reason: "context-peek.degraded"; error: string; degraded: true };

const NOT_FOUND: PeekRefused = Object.freeze({ ok: false, reason: "context-peek.not-found", error: "not-found" });
const DEGRADED: PeekRefused = Object.freeze({ ok: false, reason: "context-peek.degraded", error: "the session registry could not answer", degraded: true });

export async function peekContext(ports: PeekPorts, observer: Surface, input: z.infer<typeof PEEK_INPUT>): Promise<Peek | PeekRefused> {
	if (!ports.enabled) return NOT_FOUND;
	const target = input.target_session_id;
	let access: Access | null;
	try {
		access = await ports.resolveAccess(observer, target);
	} catch {
		return DEGRADED;
	}
	if (access === null) return NOT_FOUND;
	try {
		if (!(await ports.noteObserved(observer, target, access))) return NOT_FOUND;
	} catch {
		return NOT_FOUND;
	}
	let items: readonly ContextItem[] = [];
	let degraded = false;
	try {
		items = await ports.read(access.targetSurface, target);
	} catch {
		degraded = true;
	}
	const kinds: readonly ItemKind[] = input.kinds ?? PEEK_KINDS;
	const served: ContextItem[] = [];
	const ownSurface = observer === access.targetSurface;
	for (const item of items) {
		if (kinds.includes(item.kind) && (ownSurface || item.kind !== "recall")) served.push({ ...item, text: redact(item.text) });
	}
	return {
		ok: true,
		session_id: target,
		surface: access.targetSurface,
		repo: access.repo,
		untrusted: true,
		degraded,
		...assemble(served, input.budget_tokens ?? PEEK_DEFAULT_BUDGET_TOKENS),
	};
}
