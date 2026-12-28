/**
 * Omp extension: reports every tool result to Agent Substrate as a `tool.receipt` event.
 *
 * Installed as a symlink: ~/.omp/agent/extensions/substrate-capture.ts → this file, like
 * substrate-status.ts. Registers nothing unless `SUBSTRATE_CAPTURE_TOOLS` is on. No tool handler
 * waits on the network: at most MAX_IN_FLIGHT reports run at once and further ones are dropped and
 * counted. The report is a plain HTTP request, not a tool call, so it is never captured itself.
 * See docs/tool-capture.md.
 */
import { captureEnabled, type Env, type FetchLike, repoOf, reportToolCall } from "../src/tool-capture.ts";

const MAX_IN_FLIGHT = 32;
/** Calls that started and have no result yet; blocked calls never get one. */
const MAX_PENDING_STARTS = 512;

interface OmpContext {
	cwd?: string;
	sessionManager?: { getSessionId?(): unknown };
}

export interface OmpPi {
	/** The host awaits a returned promise before it exits. */
	on(event: "session_shutdown", handler: () => unknown): void;
	on(event: "tool_execution_start", handler: (event: { toolCallId: string }) => void): void;
	on(
		event: "tool_result",
		handler: (event: { toolName: string; toolCallId: string; input: unknown; isError?: boolean }, ctx: OmpContext) => void,
	): void;
}

interface CaptureDeps {
	env?: Env;
	fetchImpl?: FetchLike;
	now?: () => number;
	repoFor?: (cwd: string) => Promise<string | undefined>;
}

export function register(pi: OmpPi, deps: CaptureDeps = {}): void {
	const env = deps.env ?? process.env;
	if (!captureEnabled(env)) return;
	const now = deps.now ?? Date.now;
	const repoFor = deps.repoFor ?? repoOf;
	const starts = new Map<string, number>();
	const repos = new Map<string, Promise<string | undefined>>();
	const inFlight = new Set<Promise<void>>();
	let dropped = 0;

	pi.on("tool_execution_start", (event) => {
		if (starts.size >= MAX_PENDING_STARTS) starts.delete(starts.keys().next().value ?? "");
		starts.set(event.toolCallId, now());
	});

	pi.on("tool_result", (event, ctx) => {
		const finishedAt = now();
		const startedAt = starts.get(event.toolCallId) ?? finishedAt;
		starts.delete(event.toolCallId);
		try {
			const sessionId = ctx.sessionManager?.getSessionId?.();
			if (typeof sessionId !== "string" || !sessionId) return;
			if (inFlight.size >= MAX_IN_FLIGHT) {
				dropped++;
				if (dropped === 1 || dropped % 100 === 0) console.warn(`[substrate-capture] dropped ${dropped} tool receipts: queue full`);
				return;
			}
			let repo: Promise<string | undefined> | undefined;
			const { cwd } = ctx;
			if (cwd) {
				repo = repos.get(cwd);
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
			}
			const task: Promise<void> = (async () => {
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
					},
					env,
					deps.fetchImpl,
				);
			})().finally(() => void inFlight.delete(task));
			inFlight.add(task);
		} catch {
			// Capture never affects the tool call of the host.
		}
	});

	// Reports are time-bounded, so waiting for them cannot hang the exit.
	pi.on("session_shutdown", async () => {
		await Promise.allSettled(inFlight);
	});
}

export default function (pi: OmpPi): void {
	register(pi);
}
