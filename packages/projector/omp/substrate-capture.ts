/**
 * Omp extension: reports every tool result to Agent Substrate as a `tool.receipt` event.
 *
 * Installed as a symlink: ~/.omp/agent/extensions/substrate-capture.ts → this file, like
 * substrate-status.ts. Registers nothing unless `SUBSTRATE_CAPTURE_TOOLS` is on. No tool handler
 * waits on the network: at most MAX_IN_FLIGHT reports run at once and further ones are dropped and
 * counted. The report is a plain HTTP request, not a tool call, so it is never captured itself. A
 * report the server does not take is spooled on disk and sent after a later one, or at the session's end.
 *
 * With `SUBSTRATE_DATAPLANE` on it also runs the data plane's client hooks: before each tool call the
 * pause gate, steering checkpoint and recalled warning (the one handler that waits, under a deadline);
 * receipt positions and trace carrier; recall records; lineage across `/new` and forks; and the spool
 * manifest at the session's end. See docs/tool-capture.md.
 */
import { normalizeToolName } from "../../mcp-server/src/dataplane/contracts.ts";
import { dataplaneEnabled, type Env, type FetchLike, type Link } from "../src/dataplane/client.ts";
import { beforeTool, type Verdict } from "../src/dataplane/pretool.ts";
import { closeSession, ensureTrace, issueCall, rotateSession } from "../src/dataplane/session.ts";
import { captureEnabled, repoOf, reportToolCall } from "../src/tool-capture.ts";
import { drainReceipts, recordDrop } from "../src/tool-spool.ts";

const MAX_IN_FLIGHT = 32;
/** Calls that started and have no result yet; blocked calls never get one. */
const MAX_PENDING_STARTS = 512;

/** Trace carriers this process exported: a later main session must not mistake one for its own parent's. */
const exported = new Set<string>();

interface OmpContext {
	cwd?: string;
	sessionManager?: { getSessionId?(): unknown };
	agent?: { kind?: string };
}

export interface OmpPi {
	/** The host awaits a returned promise before it exits. */
	on(event: "session_shutdown", handler: () => unknown): void;
	on(event: "tool_execution_start", handler: (event: { toolCallId: string }) => void): void;
	on(
		event: "tool_result",
		handler: (event: { toolName: string; toolCallId: string; input: unknown; isError?: boolean; content?: unknown }, ctx: OmpContext) => void,
	): void;
	on(
		event: "tool_call",
		handler: (event: { toolName: string; toolCallId: string; input: unknown }, ctx: OmpContext) => Promise<{ block?: boolean; reason?: string; additionalContext?: string } | undefined>,
	): void;
	on(event: "session_start" | "session_switch" | "session_branch", handler: (event: { reason?: string }, ctx: OmpContext) => void): void;
}

interface CaptureDeps {
	env?: Env;
	fetchImpl?: FetchLike;
	now?: () => number;
	repoFor?: (cwd: string) => Promise<string | undefined>;
}

export function register(pi: OmpPi, deps: CaptureDeps = {}): void {
	const env = deps.env ?? process.env;
	const capture = captureEnabled(env);
	const dataplane = dataplaneEnabled(env);
	if (!capture && !dataplane) return;
	const link: Link = { surface: "omp", env, fetchImpl: deps.fetchImpl ?? fetch };
	const now = deps.now ?? Date.now;
	const repoFor = deps.repoFor ?? repoOf;
	const starts = new Map<string, number>();
	const repos = new Map<string, Promise<string | undefined>>();
	const inFlight = new Set<Promise<void>>();
	let dropped = 0;

	const sessionOf = (ctx: OmpContext): string | null => {
		const id = ctx.sessionManager?.getSessionId?.();
		return typeof id === "string" && id ? id : null;
	};
	const track = (work: Promise<unknown>): void => {
		const task: Promise<void> = work.then(
			() => void inFlight.delete(task),
			() => void inFlight.delete(task),
		);
		inFlight.add(task);
	};
	const repoCached = (cwd: string | undefined): Promise<string | undefined> | undefined => {
		if (!cwd) return undefined;
		let repo = repos.get(cwd);
		if (repo === undefined) {
			// Only a found repository stays cached: a transient git failure is retried on the next call.
			repo = repoFor(cwd)
				.catch(() => undefined)
				.then((slug) => {
					if (slug === undefined) repos.delete(cwd);
					return slug;
				});
			repos.set(cwd, repo);
		}
		return repo;
	};

	/** The session the extension last saw, which a `/new` or a fork replaces, and where it ran. */
	let current: { id: string; cwd: string | undefined } | null = null;
	if (dataplane) registerDataplane();

	function registerDataplane(): void {
		/** Makes `ctx`'s session current, giving it a trace carrier; a main session exports the one it started. */
		const enter = (ctx: OmpContext): void => {
			const id = sessionOf(ctx);
			if (id === null || id === current?.id) return;
			current = { id, cwd: ctx.cwd };
			try {
				const parent = env.TRACEPARENT;
				const own = ctx.agent?.kind !== "sub" && parent !== undefined && exported.has(parent);
				const trace = ensureTrace(env, "omp", id, own ? undefined : parent);
				if (!trace.inherited) {
					env.TRACEPARENT = trace.traceparent;
					exported.add(trace.traceparent);
				}
			} catch {
				// Without a writable journal the session goes untraced.
			}
		};
		const replaced = (event: { reason?: string }, ctx: OmpContext): void => {
			const before = current;
			enter(ctx);
			const after = current;
			if (before === null || after === null || before.id === after.id) return;
			track(
				(async () => {
					await closeSession(link, before.id, { ended: true, repo: await repoCached(before.cwd) });
					// A resumed session was not started to replace the one left.
					if (event.reason !== "resume") await rotateSession(link, before.id, after.id, await repoCached(after.cwd));
				})(),
			);
		};
		pi.on("session_start", (_event, ctx) => enter(ctx));
		pi.on("session_switch", replaced);
		pi.on("session_branch", replaced);
		pi.on("tool_call", async (event, ctx) => {
			enter(ctx);
			const sessionId = sessionOf(ctx);
			if (sessionId === null) return undefined;
			let verdict: Verdict;
			try {
				verdict = await beforeTool(link, { sessionId, callId: event.toolCallId, tool: event.toolName, args: event.input });
			} catch {
				return undefined;
			}
			if (verdict.block !== undefined) {
				return { block: true, reason: [verdict.block, verdict.context].filter(Boolean).join("\n") };
			}
			return verdict.context === undefined ? undefined : { additionalContext: verdict.context };
		});
	}

	pi.on("tool_execution_start", (event) => {
		if (starts.size >= MAX_PENDING_STARTS) starts.delete(starts.keys().next().value ?? "");
		starts.set(event.toolCallId, now());
	});

	pi.on("tool_result", (event, ctx) => {
		const finishedAt = now();
		const startedAt = starts.get(event.toolCallId) ?? finishedAt;
		starts.delete(event.toolCallId);
		if (!capture) return;
		try {
			const sessionId = sessionOf(ctx);
			if (sessionId === null) return;
			// Counted before the queue check, so a dropped report shows up as a gap.
			const stamp = dataplane ? issueCall(env, "omp", sessionId, { callId: event.toolCallId, tool: normalizeToolName(event.toolName, event.input), args: event.input }) : undefined;
			if (inFlight.size >= MAX_IN_FLIGHT) {
				dropped++;
				recordDrop(env, "omp", "queue");
				if (dropped === 1 || dropped % 100 === 0) console.warn(`[substrate-capture] dropped ${dropped} tool receipts: queue full`);
				return;
			}
			const repo = repoCached(ctx.cwd);
			track(
				(async () => {
					await reportToolCall(
						{
							surface: "omp",
							sessionId,
							callId: event.toolCallId,
							tool: event.toolName,
							args: event.input,
							outcome: event.isError ? "error" : "ok",
							startedAt,
							durationMs: finishedAt - startedAt,
							repo: await repo,
							stamp,
							result: event.content,
						},
						env,
						deps.fetchImpl,
					);
				})(),
			);
		} catch {
			// Capture never affects the tool call of the host.
		}
	});

	// Reports are time-bounded, so waiting for them cannot hang the exit.
	pi.on("session_shutdown", async () => {
		await Promise.allSettled(inFlight);
		// Before the manifest, so what is delivered now counts as acknowledged.
		if (capture) await drainReceipts(env, link.fetchImpl);
		if (dataplane && current !== null) {
			try {
				await closeSession(link, current.id, { ended: true, repo: await repoCached(current.cwd) });
			} catch {
				// The manifest is best effort: the ledger's own gap detection still applies.
			}
		}
	});
}

export default function (pi: OmpPi): void {
	register(pi);
}
