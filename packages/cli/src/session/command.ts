/**
 * `substrate session checkpoint|checkpoints|rollback|recover|sync|hook|hook-config` (v1.6, phase 61).
 *
 * The grammar, the exit codes and the output live here; the work lives in `checkpoint.ts`, `rollback.ts`
 * and `pending.ts`. Like `substrate ledger`, a wrong flag is refused BEFORE any work, with the usage text
 * on stderr and exit 2. This parser is its own (not `parseArgs`) because that one cannot tell
 * `--dry-run ckpt_x` from `--dry-run` taking `ckpt_x` as its value.
 *
 * Exit codes: 0 done, 1 failed, 2 usage, 3 refused (drift, an anchor mismatch, an unknown or foreign
 * target), 4 files restored but the ledger commit is pending.
 *
 * The session id comes from `--session`; with no flag it is the one session that has local checkpoints in
 * this worktree, and with none or several the command refuses and asks for `--session` (no environment
 * variable names a session today, and this adds none). The surface comes from `--surface`, default
 * `claude-code` like the other commands, and selects the bearer through the token resolver.
 *
 * Every line of output is scrubbed: the bearer, anything the redactor recognises, and absolute paths (the
 * worktree becomes `<worktree>` and the home directory `~`).
 */
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { open } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { redact, redactKnown } from "../../../mcp-server/src/redact.ts";
import {
	CHECKPOINT_TRIGGERS,
	type CheckpointTrigger,
	type RandomBytes,
	type TranscriptRef,
	parseTranscriptRef,
} from "../../../mcp-server/src/session-events.ts";
import { SURFACES } from "../../../mcp-server/src/types.ts";
import {
	type Clock,
	type RestoreHooks,
	type Runner,
	type SnapshotPolicy,
	WorktreeSnapshotError,
	recoverRestore,
	spawnRunner,
} from "../../../worktree-snapshot/src/index.ts";
import {
	CheckpointError,
	type CheckpointResult,
	type LocalCheckpoint,
	type PlanRef,
	checkpointsOfSession,
	createCheckpoint,
	listLocalCheckpoints,
} from "./checkpoint.ts";
import { callTool, dataplaneEnabled, type FetchLike as PlaneFetch } from "../../../projector/src/dataplane/client.ts";
import { CKPT_ID_PATTERN, type FetchLike, type RollbackServerClient, createRollbackServerClient, isUnreachable } from "./client.ts";
import { reportWorktreePlanning } from "./planning-report.ts";
import { pruneCheckpoints } from "./prune.ts";
import { OMP_SESSION_MAX_BYTES, OmpForkError, ompTranscriptRef } from "./omp-fork.ts";
import { PendingJournalError, listPending, replayPending, resolvePendingDir, settleInterruptedRestores } from "./pending.ts";
import { type RollbackResult, type TranscriptPort, RollbackInputError, rollback } from "./rollback.ts";
import { HOOK_TIMEOUT_MS, describeOutcome, readProcessStdin, runHook } from "./hook.ts";
import { HOOK_CONFIG_TARGETS, type HookConfigTarget, renderHookConfig } from "./hook-config.ts";
import { HookInstallError, installClaudeCodeHook } from "./hook-install.ts";
import { HOOK_TRIGGERS, type HookTrigger } from "./trigger-policy.ts";
import { type SteerClient, type SteerFetch, createSteerClient } from "../steer/client.ts";
import { MAX_DIGEST_CHARS } from "../steer/render.ts";
import { RegistryMcpError, type SessionRegistryClient } from "./registry-client.ts";

export const EXIT_DONE = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;
export const EXIT_REFUSED = 3;
export const EXIT_LEDGER_PENDING = 4;

export const SESSION_USAGE =
	"usage: substrate session checkpoint [--session ID] [--surface S] [--trigger T] [--transcript-ref JSON | --omp-session FILE] [--plan-phase P] [--plan-step S] [--json]\n" +
	"       substrate session checkpoints [--session ID] [--surface S] [--offline] [--json]\n" +
	"       substrate session rollback <ckpt|seq|previous> [--session ID] [--surface S] [--dry-run] [--force] [--offline] [--json]\n" +
	"       substrate session recover [--json]\n" +
	"       substrate session sync [--json]\n" +
	"       substrate session prune [--surface S] [--json]   (deletes the local refs of checkpoints the server marked due; a held one is kept)\n" +
	"       substrate session hook <turn|plan-step|steering|baseline|context|room|todo|nudges> [--session HISTORICAL_ID] [--steering-session LIVE_ID] [--binding-file PATH] [--surface S] [--plan-phase P] [--plan-step S] [--verbose]   (reads a JSON envelope on stdin; fail-open: always exits 0; `context` prints the historical-filtered live-context digest; `room` prints an instruction to read a Delta room that posted a notice; `todo` publishes a TodoWrite list, or the task list TaskCreate/TaskUpdate calls build, and on SessionEnd retracts it; `nudges` prints the server's tool suggestions; `todo` and `nudges` take the live handle from --steering-session, else the envelope, else STEERING_SESSION_ID; `room` and steering hints require an explicit live handle and matching private record)\n" +
	"       substrate session operator --session ID [--surface S] [--graph G --node N] --take | --release --lease LSE [--json]   (take or release the single-operator lease; the holder check is the server's, never this CLI's own)\n" +
	"       substrate session conflicts [--graph G] [--json]   (read-only: (worktree, file) pairs two or more live sessions touch, sorted)\n" +
	`       substrate session hook-config <${HOOK_CONFIG_TARGETS.join("|")}>   (prints the hook configuration to install; installs nothing)\n` +
	"       substrate session hook-install claude-code --settings PATH [--write]   (merges the Claude Code hooks into a settings file; without --write it only reports; an operator runs it, never this repository)\n" +
	`triggers: ${CHECKPOINT_TRIGGERS.join(", ")}\n` +
	"exit: 0 done, 1 failed, 2 usage, 3 refused (drift, anchor mismatch, unknown or foreign target), 4 files restored but the ledger commit is pending\n" +
	"--omp-session FILE records where in that omp session file the checkpoint was taken (entry id, turn number, prefix digest; never content or the path). A file that cannot be read or parsed does not fail the checkpoint: it is made without a transcript reference and the output says why.\n";

/** A plan can take the server longer than a hook's emit budget (it counts what a rollback would forget). */
export const ROLLBACK_MIN_TIMEOUT_MS = 10_000;
/** `checkpoints` asks the server about at most this many of the newest checkpoints. */
export const MAX_SERVER_STATUS_QUERIES = 20;
const DEFAULT_SURFACE = "claude-code";
const MAX_SKIPPED_SHOWN = 10;

export interface SessionDeps {
	/** The worktree's top level. */
	worktree: string;
	url: string;
	/** The resolved bearer for a surface, if any. */
	tokenFor: (surface: string) => string | undefined;
	timeoutMs: number;
	now: Clock;
	randomBytes: RandomBytes;
	transcript: TranscriptPort;
	out: (text: string) => void;
	err: (text: string) => void;
	run?: Runner;
	fetch?: FetchLike;
	/** The environment the `todo` and `nudges` hook triggers read (default: the process environment). */
	env?: Readonly<Record<string, string | undefined>>;
	signalFor?: (timeoutMs: number) => AbortSignal;
	/** Replaces the home directory scrubbed from output (default: the OS home directory). */
	home?: string;
	/**
	 * Reads a session file for `--omp-session`, throwing when it is unreadable or longer than `maxBytes`.
	 * Default: a regular file read through a bounded buffer. A test seam, like `run` and `fetch`.
	 */
	readFile?: (path: string, maxBytes: number) => Promise<string>;
	/** Test seams. */
	pendingDir?: string | undefined;
	policy?: SnapshotPolicy | undefined;
	hooks?: RestoreHooks | undefined;
	/** Reads the hook envelope for `session hook` (default: the process's stdin, bounded). A test seam. */
	stdin?: () => Promise<string>;
	/** The overall budget of `session hook` in milliseconds (default `HOOK_TIMEOUT_MS`). A test seam. */
	hookTimeoutMs?: number;
	/** The fetch of the REST routes the `steering` and `context` hook triggers read (default: global `fetch`). A test seam. */
	/** The MCP client for `operator`/`conflicts` (phase 83). Absent: those subcommands refuse with exit 3 rather than guessing. */
	registry?: SessionRegistryClient | undefined;
	steerFetch?: SteerFetch;
}

// ---------------------------------------------------------------------------
// Grammar
// ---------------------------------------------------------------------------

type Sub = "checkpoint" | "checkpoints" | "rollback" | "recover" | "sync" | "prune" | "hook" | "hook-config" | "hook-install" | "operator" | "conflicts";

const SUBCOMMANDS: readonly Sub[] = ["checkpoint", "checkpoints", "rollback", "recover", "sync", "prune", "hook", "hook-config", "hook-install", "operator", "conflicts"];
const VALUE_FLAGS: readonly string[] = ["session", "steering-session", "binding-file", "surface", "trigger", "transcript-ref", "omp-session", "plan-phase", "plan-step", "settings", "graph", "node", "lease"];
const ALLOWED: Record<Sub, readonly string[]> = {
	checkpoint: ["json", "session", "surface", "trigger", "transcript-ref", "omp-session", "plan-phase", "plan-step"],
	checkpoints: ["json", "session", "surface", "offline"],
	rollback: ["json", "session", "surface", "dry-run", "force", "offline"],
	recover: ["json"],
	sync: ["json"],
	prune: ["json", "surface"],
	hook: ["session", "steering-session", "binding-file", "surface", "plan-phase", "plan-step", "verbose"],
	"hook-config": [],
	"hook-install": ["settings", "write"],
	operator: ["json", "session", "surface", "graph", "node", "take", "release", "lease"],
	conflicts: ["json", "graph"],
};

interface Parsed {
	sub: Sub;
	flags: Map<string, string | true>;
	positional: string[];
}

/** Parse `argv` strictly. Returns the reason on a refusal. */
export function parseSessionArgs(argv: readonly string[]): Parsed | string {
	const sub = argv[0];
	if (sub === undefined || !(SUBCOMMANDS as readonly string[]).includes(sub)) return "expected a subcommand";
	const allowed = ALLOWED[sub as Sub];
	const flags = new Map<string, string | true>();
	const positional: string[] = [];
	for (let i = 1; i < argv.length; i++) {
		const token = argv[i] as string;
		if (!token.startsWith("--")) {
			positional.push(token);
			continue;
		}
		const name = token.slice(2);
		if (!allowed.includes(name)) return `unknown flag for \`session ${sub}\``;
		if (flags.has(name)) return `${token} given more than once`;
		if (VALUE_FLAGS.includes(name)) {
			const value = argv[i + 1];
			if (value === undefined || value.startsWith("--")) return `${token} needs a value`;
			flags.set(name, value);
			i++;
		} else {
			flags.set(name, true);
		}
	}
	if (sub === "rollback") {
		if (positional.length !== 1) return "rollback takes exactly one target: a checkpoint id, a seq number, or `previous`";
		const target = positional[0] as string;
		if (target !== "previous" && !/^[0-9]+$/.test(target) && !CKPT_ID_PATTERN.test(target)) {
			return "the rollback target must be a checkpoint id (ckpt_...), a seq number, or `previous`";
		}
	} else if (sub === "hook") {
		if (positional.length !== 1 || !(HOOK_TRIGGERS as readonly string[]).includes(positional[0] as string)) return `hook takes exactly one trigger: ${HOOK_TRIGGERS.join(", ")}`;
	} else if (sub === "hook-config") {
		if (positional.length !== 1 || !(HOOK_CONFIG_TARGETS as readonly string[]).includes(positional[0] as string)) return `hook-config takes exactly one target: ${HOOK_CONFIG_TARGETS.join(", ")}`;
	} else if (sub === "hook-install") {
		if (positional.length !== 1 || positional[0] !== "claude-code") return "hook-install takes exactly one target, claude-code; the other hook configurations are printed by hook-config and wired by the operator";
		if (!flags.has("settings")) return "hook-install needs --settings PATH, the Claude Code settings file to merge into";
	} else if (positional.length > 0) {
		return `\`session ${sub}\` takes no positional argument`;
	}
	return { sub: sub as Sub, flags, positional };
}

const flagValue = (parsed: Parsed, name: string): string | undefined => {
	const value = parsed.flags.get(name);
	return typeof value === "string" ? value : undefined;
};

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

class Output {
	private readonly secrets: string[] = [];
	private readonly roots: Array<[path: string, replacement: string]> = [];
	private readonly deps: SessionDeps;

	constructor(deps: SessionDeps) {
		this.deps = deps;
		const add = (path: string | undefined, replacement: string): void => {
			if (path !== undefined && path.length > 1) this.roots.push([path, replacement]);
		};
		add(deps.worktree, "<worktree>");
		try {
			add(realpathSync(deps.worktree), "<worktree>");
		} catch {
			// The worktree path is only being scrubbed from output; one that cannot be resolved needs no second spelling.
		}
		add(deps.home ?? homedir(), "~");
		// Longest first, so a worktree under the home directory becomes <worktree>, not ~/...
		this.roots.sort((a, b) => b[0].length - a[0].length);
	}

	/** Remember a bearer so no output can carry it. */
	protect(token: string | undefined): void {
		if (token) this.secrets.push(token, JSON.stringify(token).slice(1, -1));
	}

	clean(text: string): string {
		let cleaned = text;
		for (const [path, replacement] of this.roots) cleaned = cleaned.split(path).join(replacement);
		return redact(redactKnown(cleaned, this.secrets));
	}

	line(text: string): void {
		this.deps.out(`${this.clean(text)}\n`);
	}

	json(value: unknown): void {
		this.deps.out(`${this.clean(JSON.stringify(value))}\n`);
	}

	error(text: string): void {
		this.deps.err(`${this.clean(text)}\n`);
	}
}

function ledgerLine(server: CheckpointResult["server"]): string {
	switch (server.status) {
		case "recorded":
			return `ledger: recorded (event ${server.event_id})`;
		case "pending":
			return `ledger: PENDING (${server.code}: ${server.message}); run \`substrate session sync\` when the server is reachable`;
		default:
			return `ledger: NOT RECORDED (${server.code}: ${server.message}); the pending journal could not take it either (${server.journal_error})`;
	}
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function runSession(argv: readonly string[], deps: SessionDeps): Promise<number> {
	const parsed = parseSessionArgs(argv);
	if (typeof parsed === "string") return refuse(argv, parsed, deps);
	const surface = flagValue(parsed, "surface") ?? DEFAULT_SURFACE;
	if (!(SURFACES as readonly string[]).includes(surface)) return refuse(argv, `unknown surface ${JSON.stringify(surface.slice(0, 64))}`, deps);
	const out = new Output(deps);
	const json = parsed.flags.has("json");
	const run = deps.run ?? spawnRunner;

	const clientFor = (forSurface: string, timeoutMs: number): RollbackServerClient => {
		const token = deps.tokenFor(forSurface);
		out.protect(token);
		return createRollbackServerClient({
			url: deps.url,
			...(token === undefined ? {} : { token }),
			timeoutMs,
			...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
			...(deps.signalFor === undefined ? {} : { signalFor: deps.signalFor }),
		});
	};
	const steerClientFor: SteerClientFor = (forSurface, timeoutMs) => {
		const token = deps.tokenFor(forSurface);
		out.protect(token);
		return createSteerClient({
			url: deps.url,
			...(token === undefined ? {} : { token }),
			timeoutMs,
			...(deps.steerFetch === undefined ? {} : { fetch: deps.steerFetch }),
			...(deps.signalFor === undefined ? {} : { signalFor: deps.signalFor }),
		});
	};
	const failure = (code: string, message: string, exit = EXIT_FAILED): number => {
		if (json) out.json({ ok: false, error: { code, message } });
		else out.error(`substrate session ${parsed.sub}: ${message}`);
		return exit;
	};
	const usage = (message: string): number => {
		out.error(`${message}\n${SESSION_USAGE.trimEnd()}`);
		return EXIT_USAGE;
	};

	try {
		switch (parsed.sub) {
			case "checkpoint":
				return await commandCheckpoint(parsed, deps, out, run, surface, clientFor, usage);
			case "checkpoints":
				return await commandCheckpoints(parsed, deps, out, run, surface, clientFor, usage);
			case "rollback":
				return await commandRollback(parsed, deps, out, run, surface, clientFor, usage);
			case "recover":
				return await commandRecover(deps, out, run, json, failure);
			case "prune": {
				const token = deps.tokenFor(surface);
				out.protect(token);
				const link = { surface, env: { ...process.env, SUBSTRATE_URL: deps.url }, fetchImpl: (deps.fetch as PlaneFetch | undefined) ?? fetch };
				const pruned = await pruneCheckpoints({ worktree: deps.worktree, run, now: deps.now, call: (tool, args) => callTool(link, tool, args) });
				if (json) out.json({ ok: pruned.failed.length === 0, ...pruned });
				else {
					out.line(`pruned ${pruned.pruned.length}, kept ${pruned.kept.length}, failed ${pruned.failed.length}`);
					for (const entry of pruned.failed) out.line(`  ${entry.ckptId}: ${entry.reason}`);
				}
				return pruned.failed.length === 0 ? EXIT_DONE : EXIT_FAILED;
			}
			case "hook":
				return await commandHook(parsed, deps, out, run, surface, clientFor, steerClientFor);
			case "operator":
				return await commandOperator(parsed, deps, out, surface, json, failure, usage);
			case "conflicts":
				return await commandConflicts(parsed, deps, out, json, failure);
			case "hook-config":
				deps.out(renderHookConfig(parsed.positional[0] as HookConfigTarget));
				return EXIT_DONE;
			case "hook-install":
				return await commandHookInstall(parsed, out, failure);
			default:
				return await commandSync(deps, out, run, json, clientFor);
		}
	} catch (error) {
		if (error instanceof CheckpointError) return failure(error.code, error.message, error.code === "invalid-input" ? EXIT_USAGE : EXIT_FAILED);
		if (error instanceof RollbackInputError) return failure(error.code, error.message, EXIT_USAGE);
		if (error instanceof WorktreeSnapshotError || error instanceof PendingJournalError) return failure(error.code, error.message);
		return failure("unexpected", error instanceof Error ? error.message : String(error));
	}
}

/**
 * A refused command line. Every command exits 2 with the usage text, except `hook`: it runs inside a host's
 * turn, where a Claude Code hook that exits 2 blocks the turn from ending, so a misconfigured hook exits 0
 * and, with `--verbose`, says why on one stderr line.
 */
function refuse(argv: readonly string[], reason: string, deps: SessionDeps): number {
	if (argv[0] === "hook") {
		if (argv.includes("--verbose")) deps.err(`substrate session hook: ignored (${reason.slice(0, 200)})\n`);
		return EXIT_DONE;
	}
	deps.err(`${reason}\n${SESSION_USAGE}`);
	return EXIT_USAGE;
}

type ClientFor = (surface: string, timeoutMs: number) => RollbackServerClient;
type SteerClientFor = (surface: string, timeoutMs: number) => SteerClient;
type Usage = (message: string) => number;
type Failure = (code: string, message: string, exit?: number) => number;

/** The explicit `--session`, else the only session with local checkpoints; a message when neither decides. */
async function resolveSession(
	parsed: Parsed,
	deps: SessionDeps,
	run: Runner,
	{ required }: { required: boolean },
): Promise<{ sessionId: string } | { error: string } | { sessionId: undefined }> {
	const flag = flagValue(parsed, "session");
	if (flag !== undefined) {
		if (flag.length === 0 || flag.length > 512) return { error: "--session must be 1 to 512 characters" };
		return { sessionId: flag };
	}
	const { checkpoints } = await listLocalCheckpoints({ worktree: deps.worktree, run, now: deps.now });
	const sessions = [...new Set(checkpoints.map((checkpoint) => checkpoint.session_id))];
	if (sessions.length === 1) return { sessionId: sessions[0] as string };
	if (!required) return { sessionId: undefined };
	return {
		error:
			sessions.length === 0
				? "no session is known in this worktree yet: pass --session ID"
				: `${sessions.length} sessions have checkpoints in this worktree: pass --session ID`,
	};
}

// ---------------------------------------------------------------------------
// checkpoint
// ---------------------------------------------------------------------------

async function commandCheckpoint(
	parsed: Parsed,
	deps: SessionDeps,
	out: Output,
	run: Runner,
	surface: string,
	clientFor: ClientFor,
	usage: Usage,
): Promise<number> {
	const trigger = flagValue(parsed, "trigger") ?? "manual";
	if (!(CHECKPOINT_TRIGGERS as readonly string[]).includes(trigger)) return usage(`--trigger must be one of ${CHECKPOINT_TRIGGERS.join(", ")}`);
	let transcriptRef: TranscriptRef | undefined;
	const rawRef = flagValue(parsed, "transcript-ref");
	const ompFile = flagValue(parsed, "omp-session");
	if (rawRef !== undefined && ompFile !== undefined) return usage("--transcript-ref and --omp-session are mutually exclusive: pass one");
	if (ompFile !== undefined && (ompFile.length === 0 || ompFile.length > 4096)) return usage("--omp-session must be a file path of 1 to 4096 characters");
	if (rawRef !== undefined) {
		try {
			transcriptRef = parseTranscriptRef(JSON.parse(rawRef));
		} catch (cause) {
			return usage(`--transcript-ref is not a valid transcript pointer: ${cause instanceof Error ? cause.message : "invalid JSON"}`);
		}
	}
	let transcriptSkipped: string | undefined;
	if (ompFile !== undefined) {
		const read = await ompTranscriptRefFromFile(ompFile, deps.readFile ?? readBounded);
		if ("ref" in read) transcriptRef = read.ref;
		else transcriptSkipped = read.reason;
	}
	const phase = flagValue(parsed, "plan-phase");
	const step = flagValue(parsed, "plan-step");
	const planRef: PlanRef | undefined = phase === undefined && step === undefined ? undefined : { ...(phase === undefined ? {} : { phase }), ...(step === undefined ? {} : { step }) };
	const session = await resolveSession(parsed, deps, run, { required: true });
	if ("error" in session) return usage(session.error);
	const sessionId = session.sessionId as string;

	const result = await createCheckpoint({
		worktree: deps.worktree,
		sessionId,
		trigger: trigger as CheckpointTrigger,
		...(transcriptRef === undefined ? {} : { transcriptRef }),
		...(planRef === undefined ? {} : { planRef }),
		surface,
		client: clientFor(surface, deps.timeoutMs),
		now: deps.now,
		randomBytes: deps.randomBytes,
		run,
		pendingDir: deps.pendingDir,
		policy: deps.policy,
	});
	if (parsed.flags.has("json")) {
		out.json({
			ok: true,
			command: "checkpoint",
			session_id: sessionId,
			created: result.created,
			checkpoint: checkpointView(result.checkpoint),
			file_count: result.file_count,
			skipped: result.skipped,
			...(transcriptSkipped === undefined ? {} : { transcript_ref_skipped: { source: "omp-session", reason: transcriptSkipped } }),
			ledger: result.server,
		});
		return EXIT_DONE;
	}
	const c = result.checkpoint;
	if (transcriptSkipped !== undefined) out.line(`transcript reference NOT recorded (--omp-session: ${transcriptSkipped}); the checkpoint was made without one`);
	out.line(`${result.created ? "created" : "found"} checkpoint ${c.ckpt_id} (seq ${c.seq}, ${c.trigger}) for session ${sessionId}`);
	out.line(`  tree ${c.tree}; ${result.file_count} file(s)${result.skipped.length > 0 ? `; ${result.skipped.length} skipped` : ""}`);
	for (const skipped of result.skipped.slice(0, MAX_SKIPPED_SHOWN)) out.line(`  skipped ${skipped.path} (${skipped.reason})`);
	if (result.skipped.length > MAX_SKIPPED_SHOWN) out.line(`  ... and ${result.skipped.length - MAX_SKIPPED_SHOWN} more skipped`);
	out.line(`  ${ledgerLine(result.server)}`);
	return EXIT_DONE;
}

/**
 * The checkpoint's omp transcript reference for `--omp-session`. Never throws: a file that cannot be read or
 * parsed is a typed reason (`unreadable`, or an `OmpForkError` code such as `too-large`), never its content, so
 * the checkpoint itself still succeeds. The session locator is the file's basename, never the path.
 */
async function ompTranscriptRefFromFile(
	file: string,
	readFile: (path: string, maxBytes: number) => Promise<string>,
): Promise<{ ref: TranscriptRef } | { reason: string }> {
	let sessionFileText: string;
	try {
		sessionFileText = await readFile(file, OMP_SESSION_MAX_BYTES);
	} catch (cause) {
		// The system error text names the path, so only a code is kept.
		return { reason: cause instanceof OmpForkError ? cause.code : "unreadable" };
	}
	try {
		return { ref: ompTranscriptRef({ sessionFileText, sessionLocator: basename(file), maxBytes: OMP_SESSION_MAX_BYTES }) };
	} catch (cause) {
		// Only `OmpForkError` carries a code with no session content; anything else is an unknown fault.
		return { reason: cause instanceof OmpForkError ? cause.code : "invalid-argument" };
	}
}

/** Read a regular file as UTF-8, refusing one longer than `maxBytes` without buffering more than `maxBytes + 1`. */
async function readBounded(path: string, maxBytes: number): Promise<string> {
	const handle = await open(path, "r");
	try {
		const stats = await handle.stat();
		if (!stats.isFile()) throw new Error("not a regular file");
		if (stats.size > maxBytes) throw new OmpForkError("too-large", `session file exceeds the ${maxBytes} byte cap`);
		const buffer = Buffer.allocUnsafe(Math.min(stats.size, maxBytes) + 1);
		let filled = 0;
		while (filled < buffer.length) {
			const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
			if (bytesRead === 0) break;
			filled += bytesRead;
		}
		// The file grew while it was read.
		if (filled > maxBytes) throw new OmpForkError("too-large", `session file exceeds the ${maxBytes} byte cap`);
		return buffer.toString("utf8", 0, filled);
	} finally {
		await handle.close();
	}
}

function checkpointView(c: LocalCheckpoint): Record<string, unknown> {
	return {
		ckpt_id: c.ckpt_id,
		seq: c.seq,
		trigger: c.trigger,
		session_id: c.session_id,
		tree: c.tree,
		created_at: c.createdAt,
		...(c.prev_ckpt_id === undefined ? {} : { prev_ckpt_id: c.prev_ckpt_id }),
		...(c.transcript_ref === undefined ? {} : { transcript_ref: c.transcript_ref }),
		...(c.plan_ref === undefined ? {} : { plan_ref: c.plan_ref }),
	};
}

// ---------------------------------------------------------------------------
// checkpoints
// ---------------------------------------------------------------------------

type LedgerView = { state: "pending" | "recorded" | "not-on-server" | "unreachable" | "unknown" | "error"; anchor?: string; code?: string };

async function commandCheckpoints(
	parsed: Parsed,
	deps: SessionDeps,
	out: Output,
	run: Runner,
	surface: string,
	clientFor: ClientFor,
	usage: Usage,
): Promise<number> {
	const session = await resolveSession(parsed, deps, run, { required: false });
	if ("error" in session) return usage(session.error);
	const { checkpoints, invalid } = await listLocalCheckpoints({ worktree: deps.worktree, run, now: deps.now });
	const shown = session.sessionId === undefined ? checkpoints : checkpointsOfSession(checkpoints, session.sessionId);
	const pendingDir = deps.pendingDir ?? (await resolvePendingDir(deps.worktree, run));
	const pending = listPending(pendingDir);
	const pendingIds = new Set(pending.items.filter((item) => item.kind === "checkpoint").map((item) => item.id));

	// Server status, newest first, when reachable: one read-only plan per checkpoint, stopping at the first unreachable answer.
	const views = new Map<string, LedgerView>();
	const client = parsed.flags.has("offline") ? null : clientFor(surface, deps.timeoutMs);
	let reachable = client !== null;
	let queried = 0;
	const newest = [...shown].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.seq - a.seq));
	for (const checkpoint of newest) {
		if (pendingIds.has(checkpoint.ckpt_id)) {
			views.set(checkpoint.ckpt_id, { state: "pending" });
		} else if (client === null || queried >= MAX_SERVER_STATUS_QUERIES) {
			views.set(checkpoint.ckpt_id, { state: "unknown" });
		} else if (!reachable) {
			views.set(checkpoint.ckpt_id, { state: "unreachable" });
		} else {
			queried++;
			const planned = await client.planRollback({ session_id: checkpoint.session_id, target_ckpt_id: checkpoint.ckpt_id });
			if (planned.ok) {
				views.set(checkpoint.ckpt_id, { state: "recorded", anchor: planned.value.plan.anchor?.status ?? "unverified" });
			} else if (planned.error.code === "not-found" || planned.error.code === "target-not-found") {
				views.set(checkpoint.ckpt_id, { state: "not-on-server" });
			} else if (isUnreachable(planned.error)) {
				reachable = false;
				views.set(checkpoint.ckpt_id, { state: "unreachable", code: planned.error.code });
			} else {
				views.set(checkpoint.ckpt_id, { state: "error", code: planned.error.code });
			}
		}
	}

	const summary = {
		pending_checkpoints: pending.items.filter((item) => item.kind === "checkpoint").length,
		pending_rollbacks: pending.items.filter((item) => item.kind === "rollback").length,
		corrupt_pending: pending.corrupt.length,
	};
	if (parsed.flags.has("json")) {
		out.json({
			ok: true,
			command: "checkpoints",
			...(session.sessionId === undefined ? {} : { session_id: session.sessionId }),
			checkpoints: shown.map((checkpoint) => ({ ...checkpointView(checkpoint), ledger: views.get(checkpoint.ckpt_id) ?? { state: "unknown" } })),
			invalid,
			pending: summary,
			corrupt_pending: pending.corrupt,
		});
		return EXIT_DONE;
	}
	if (shown.length === 0) out.line("no local checkpoints");
	for (const checkpoint of shown) {
		const view = views.get(checkpoint.ckpt_id) ?? { state: "unknown" };
		const anchor = view.anchor === undefined ? "" : `, anchor ${view.anchor}`;
		out.line(`${checkpoint.session_id}  seq ${checkpoint.seq}  ${checkpoint.ckpt_id}  ${checkpoint.trigger}  ${checkpoint.createdAt}  ledger ${view.state}${anchor}`);
	}
	for (const bad of invalid) out.line(`invalid checkpoint ref ${bad.id}: ${bad.reason}`);
	if (summary.pending_checkpoints + summary.pending_rollbacks + summary.corrupt_pending > 0) {
		out.line(
			`pending: ${summary.pending_checkpoints} checkpoint(s), ${summary.pending_rollbacks} rollback commit(s)${summary.corrupt_pending > 0 ? `, ${summary.corrupt_pending} corrupt file(s)` : ""}; run \`substrate session sync\``,
		);
	}
	return EXIT_DONE;
}

// ---------------------------------------------------------------------------
// rollback
// ---------------------------------------------------------------------------

function exitFor(result: RollbackResult): number {
	switch (result.status) {
		case "committed":
		case "dry-run":
			return EXIT_DONE;
		case "refused":
			return EXIT_REFUSED;
		case "commit-pending":
			return EXIT_LEDGER_PENDING;
		default:
			return EXIT_FAILED;
	}
}

async function commandRollback(
	parsed: Parsed,
	deps: SessionDeps,
	out: Output,
	run: Runner,
	surface: string,
	clientFor: ClientFor,
	usage: Usage,
): Promise<number> {
	const session = await resolveSession(parsed, deps, run, { required: true });
	if ("error" in session) return usage(session.error);
	const result = await rollback({
		worktree: deps.worktree,
		sessionId: session.sessionId as string,
		target: parsed.positional[0] as string,
		dryRun: parsed.flags.has("dry-run"),
		force: parsed.flags.has("force"),
		offline: parsed.flags.has("offline"),
		surface,
		client: clientFor(surface, Math.max(deps.timeoutMs, ROLLBACK_MIN_TIMEOUT_MS)),
		transcript: deps.transcript,
		now: deps.now,
		randomBytes: deps.randomBytes,
		run,
		pendingDir: deps.pendingDir,
		policy: deps.policy,
		hooks: deps.hooks,
	});
	const exit = exitFor(result);
	if (parsed.flags.has("json")) {
		out.json({ ok: exit === EXIT_DONE, command: "rollback", exit, ...result });
		return exit;
	}
	renderRollback(out, result);
	return exit;
}

function renderRollback(out: Output, r: RollbackResult): void {
	const target = r.target === null ? "(unresolved target)" : `${r.target.ckpt_id} (seq ${r.target.seq})`;
	if (r.recovered !== null) {
		out.line(`recovered an interrupted restore ${r.recovered.id} (${r.recovered.direction}); safety ref ${r.recovered.safety_ref}`);
	}
	for (const warning of r.warnings) out.line(`warning: ${warning}`);
	if (r.mode === "local-only") out.line(`mode: local only (${r.local_only_reason}); checkpoint is UNANCHORED`);
	else if (r.anchor !== null) out.line(`anchor: ${r.anchor.status}${r.anchor.reasons.length > 0 ? ` (${r.anchor.reasons.join("; ")})` : ""}`);
	if (r.plan !== undefined) {
		const c = r.plan.counts;
		out.line(`plan: ${c.add} add, ${c.modify} modify, ${c.delete} delete, ${c.chmod} chmod, ${c.retype} retype (${c.total} total)`);
		if (r.status === "dry-run") {
			for (const op of r.plan.operations) out.line(`  ${op.op} ${op.path}`);
			if (r.plan.operations_truncated) out.line("  ...");
		}
		if (r.plan.drift_count > 0) out.line(`drift: ${r.plan.drift_count} path(s) changed since the newest checkpoint`);
		if (r.plan.skipped_list_truncated !== undefined) {
			out.line(`note: the checkpoint recorded only ${r.plan.skipped_list_truncated.recorded} of ${r.plan.skipped_list_truncated.total} skipped paths; a skipped file beyond them that fits the policy now is removed like a new file`);
		}
	}
	if (r.memory_preview !== undefined && r.memory_preview.would_forget > 0) {
		out.line(`memory: ${r.memory_preview.would_forget} entr${r.memory_preview.would_forget === 1 ? "y" : "ies"} would be forgotten`);
	}
	switch (r.status) {
		case "dry-run":
			out.line(`dry run: nothing was changed${r.blocked_by !== undefined && r.blocked_by.length > 0 ? `; a real run would refuse (${r.blocked_by.join(", ")})` : ""}`);
			break;
		case "refused":
			out.line(`refused (${r.refusal?.reason}): ${r.refusal?.detail}`);
			break;
		case "failed": {
			const f = r.failure;
			out.line(`failed (${f?.code}): ${f?.message}`);
			if (f !== undefined && f.safety_ref !== null) out.line(`  safety ref ${f.safety_ref}; rolled back: ${f.rolled_back === null ? "unknown" : f.rolled_back ? "yes" : "NO"}`);
			if (f?.recover) out.line(`  recover with: ${f.recover}`);
			break;
		}
		case "commit-pending":
			out.line(`rolled back to ${target}: files restored, ledger commit pending (run \`substrate session sync\`)`);
			if (r.ledger.message !== undefined) out.line(`  ${r.ledger.message}`);
			break;
		default:
			out.line(`rolled back to ${target}; ledger event ${r.ledger.event_id}`);
	}
	if (r.restore !== undefined) {
		const f = r.restore.files;
		out.line(`files: ${f.added} added, ${f.modified} modified, ${f.deleted} deleted; safety ref ${r.restore.safety_ref}`);
	}
	if (r.pre_restore !== undefined) out.line(`pre-restore checkpoint ${r.pre_restore.ckpt_id} (ledger ${r.pre_restore.server})`);
	if (r.transcript !== undefined) out.line(`transcript: ${r.transcript.outcome}${r.transcript.detail === undefined ? "" : ` (${r.transcript.detail})`}`);
	if (r.memory !== undefined) {
		out.line(`memory: ${r.memory.superseded_entries} superseded, ${r.memory.forgotten_documents} forgotten${r.memory.plane_pending ? " (plane pending)" : ""}`);
	}
}

// ---------------------------------------------------------------------------
// recover and sync
// ---------------------------------------------------------------------------

/**
 * `session hook-install claude-code --settings PATH [--write]`: merges the hooks into a Claude Code settings file (see
 * `hook-install.ts`). Dry run by default: it prints the hooks it would add, never the file, which can hold credentials.
 */
async function commandHookInstall(parsed: Parsed, out: Output, failure: Failure): Promise<number> {
	const path = resolve(flagValue(parsed, "settings") as string);
	try {
		const report = await installClaudeCodeHook(path, parsed.flags.has("write"));
		const events = report.added.join(", ");
		if (report.added.length === 0) out.line(`the hooks are already in ${path}; nothing to change`);
		else if (!report.written) {
			out.line(`would add the ${events} hooks to ${path} (dry run: nothing written; rerun with --write to apply), from this configuration:`);
			out.line(renderHookConfig("claude-code").trimEnd());
		} else {
			out.line(`added the ${events} hooks to ${path}${report.backup === null ? "" : `; the previous file is kept at ${report.backup}`}`);
		}
		return EXIT_DONE;
	} catch (error) {
		if (error instanceof HookInstallError) return failure(error.code, error.message);
		throw error;
	}
}

async function commandRecover(deps: SessionDeps, out: Output, run: Runner, json: boolean, failure: Failure): Promise<number> {
	try {
		const result = await recoverRestore({ worktree: deps.worktree, now: deps.now, run, ...(deps.hooks === undefined ? {} : { hooks: deps.hooks }) });
		// The commit journalled before the interrupted restore: delivered by `sync` when the restore was finished, dropped when it was not.
		const dir = deps.pendingDir ?? (await resolvePendingDir(deps.worktree, run));
		const settled = settleInterruptedRestores(dir, result.recovered ? { id: result.id, direction: result.direction } : null);
		if (!result.recovered) {
			if (json) out.json({ ok: true, command: "recover", recovered: false, ...(settled.dropped.length > 0 ? { dropped_rollbacks: settled.dropped } : {}) });
			else out.line(settled.dropped.length > 0 ? `nothing to recover; dropped ${settled.dropped.length} rollback record(s) whose restore never began` : "nothing to recover");
			return EXIT_DONE;
		}
		const files = { added: result.counts.add, modified: result.counts.modify + result.counts.chmod + result.counts.retype, deleted: result.counts.delete };
		if (json) {
			out.json({ ok: true, command: "recover", recovered: true, id: result.id, direction: result.direction, files, safety_ref: result.safetyRef, ...(settled.completed.length > 0 ? { ledger: "pending", sync: "substrate session sync" } : {}) });
		} else {
			out.line(`recovered restore ${result.id} (${result.direction === "forward" ? "completed" : "rolled back"}): ${files.added} added, ${files.modified} modified, ${files.deleted} deleted; safety ref ${result.safetyRef}`);
			if (settled.completed.length > 0) out.line("its rollback is not yet in the ledger; run `substrate session sync` to deliver it");
		}
		return EXIT_DONE;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return failure(error instanceof WorktreeSnapshotError ? error.code : "unexpected", message);
	}
}

async function commandSync(deps: SessionDeps, out: Output, run: Runner, json: boolean, clientFor: ClientFor): Promise<number> {
	const dir = deps.pendingDir ?? (await resolvePendingDir(deps.worktree, run));
	// A crashed restore leaves its rollback record marked `restoring`, which replay holds back. Finish the restore the way
	// `recover` does (it takes the worktree lock, so a restore that is genuinely running is left alone and its record stays
	// marked) so a crash never leaves a rollback undelivered until the operator happens to know to run `recover`.
	let settleNote: string | null = null;
	if (listPending(dir).items.some((item) => item.kind === "rollback" && item.restoring === true)) {
		try {
			const result = await recoverRestore({ worktree: deps.worktree, now: deps.now, run, ...(deps.hooks === undefined ? {} : { hooks: deps.hooks }) });
			settleInterruptedRestores(dir, result.recovered ? { id: result.id, direction: result.direction } : null);
		} catch (error) {
			settleNote = `an interrupted restore could not be settled before syncing: ${error instanceof Error ? error.message : String(error)}`;
		}
	}
	const outcome = await replayPending({ dir, clientFor: (surface) => clientFor(surface, Math.max(deps.timeoutMs, ROLLBACK_MIN_TIMEOUT_MS)) });
	const clean = outcome.failed.length === 0 && outcome.skipped === 0 && outcome.corrupt.length === 0 && outcome.remaining === 0 && outcome.warnings.length === 0;
	if (json) {
		out.json({ ok: clean, command: "sync", ...outcome, ...(settleNote === null ? {} : { note: settleNote }) });
	} else {
		if (settleNote !== null) out.line(settleNote);
		if (outcome.delivered.length + outcome.plane_pending.length + outcome.failed.length + outcome.skipped + outcome.corrupt.length + outcome.warnings.length === 0) out.line("nothing pending");
		for (const item of outcome.delivered) out.line(`delivered ${item.kind} ${item.id} (event ${item.event_id})`);
		for (const item of outcome.plane_pending) out.line(`rollback ${item.id} is recorded (event ${item.event_id}); its Hindsight deletes are still pending, sent again ${item.retries} time(s) so far`);
		for (const item of outcome.failed) out.line(`not delivered ${item.kind} ${item.id}: ${item.code}: ${item.message}`);
		for (const warning of outcome.warnings) out.line(`warning: ${warning}`);
		if (outcome.skipped > 0) out.line(`${outcome.skipped} item(s) not attempted: the server was unreachable`);
		for (const bad of outcome.corrupt) out.line(`corrupt pending file ${bad.file}: ${bad.reason} (skipped, not deleted)`);
		if (outcome.remaining > 0) out.line(`${outcome.remaining} item(s) still pending`);
	}
	return clean ? EXIT_DONE : EXIT_FAILED;
}

// ---------------------------------------------------------------------------
// hook
// ---------------------------------------------------------------------------

/**
 * `session hook <trigger>`: fail-open by contract. Whatever happens, the exit is 0. Stdout stays empty, except that the
 * `context` trigger prints its digest, `room` its instruction and `nudges` its suggestions; `--verbose` adds one stderr line saying what happened. `todo`
 * and `nudges` are otherwise silent. Phase 97: a checkpoint hook that
 * recorded nothing durable is always heard, not only with `--verbose` — `failed` means no checkpoint was taken, and
 * `unrecorded` means the local checkpoint stands but neither the ledger nor the pending journal holds it. A `pending`
 * ledger is journaled for `sync`, and a skip means no checkpoint was due, so those stay verbose-only.
 */
async function commandHook(parsed: Parsed, deps: SessionDeps, out: Output, run: Runner, surface: string, clientFor: ClientFor, steerClientFor: SteerClientFor): Promise<number> {
	const trigger = parsed.positional[0] as HookTrigger;
	let line: string;
	// Phase 97: starts heard — only a durable outcome (below) may quiet it to verbose-only.
	let alwaysHeard = true;
	try {
		const timeoutMs = deps.hookTimeoutMs ?? HOOK_TIMEOUT_MS;
		const phase = flagValue(parsed, "plan-phase");
		const step = flagValue(parsed, "plan-step");
		// An empty value (a script whose `$(git rev-parse ...)` printed nothing) means no reference.
		const planRef: PlanRef | undefined = phase || step ? { ...(phase ? { phase } : {}), ...(step ? { step } : {}) } : undefined;
		const outcome = await runHook({
			trigger,
			worktree: deps.worktree,
			surface,
			url: deps.url,
			...(flagValue(parsed, "steering-session") === undefined ? {} : { steeringSessionId: flagValue(parsed, "steering-session") }),
			...(flagValue(parsed, "binding-file") === undefined ? {} : { bindingFile: flagValue(parsed, "binding-file") }),
			...(flagValue(parsed, "session") === undefined ? {} : { sessionId: flagValue(parsed, "session") }),
			...(planRef === undefined ? {} : { planRef }),
			// The client gives up before the hook's own budget, so a slow server still leaves the record in the pending journal.
			client: clientFor(surface, Math.min(deps.timeoutMs, Math.max(1, Math.floor(timeoutMs * 0.8)))),
			// The REST client of the hint reader and the digest; the other triggers never call it.
			...(trigger === "steering" || trigger === "context" || trigger === "room" ? { steer: steerClientFor(surface, Math.min(deps.timeoutMs, Math.max(1, Math.floor(timeoutMs * 0.3)))) } : {}),
			...(trigger === "todo" || trigger === "nudges"
				? { mesh: { fetchImpl: deps.fetch ?? fetch, bearer: deps.tokenFor(surface), timeoutMs: Math.min(deps.timeoutMs, Math.max(1, Math.floor(timeoutMs * 0.3))) }, env: deps.env ?? process.env }
				: {}),
			now: deps.now,
			randomBytes: deps.randomBytes,
			readStdin: deps.stdin ?? readProcessStdin,
			timeoutMs,
			run,
			pendingDir: deps.pendingDir,
			policy: deps.policy,
		});
		line = describeOutcome(trigger, outcome);
		if (trigger === "turn" || trigger === "plan-step") {
			const link = { surface, env: { ...process.env, SUBSTRATE_URL: deps.url }, fetchImpl: (deps.fetch as PlaneFetch | undefined) ?? fetch };
			if (dataplaneEnabled(link.env)) {
				const pending = deps.pendingDir ?? (await resolvePendingDir(deps.worktree, run));
				const reported = await reportWorktreePlanning({ worktree: deps.worktree, run, now: deps.now, stateFile: join(dirname(pending), "substrate-planning-report.json"), call: (tool, args) => callTool(link, tool, args) });
				if (!reported.sent && reported.error !== undefined) line += `; planning report not sent (${out.clean(reported.error)})`;
			}
		}
		// A hook that recorded nothing durable stays heard: `failed` took no checkpoint, and `unrecorded`
		// left the local checkpoint in neither the ledger nor the pending journal. `pending` is journaled
		// for `sync` and a skip means nothing was due, so those stay verbose-only. Stdout and exit are unchanged.
		alwaysHeard = outcome.status === "failed" || (outcome.status === "checkpointed" && outcome.ledger === "unrecorded");
		// The `context` trigger is the one hook that prints: the digest, already bounded, for the host to inject.
		if (outcome.status === "context") deps.out(`${out.clean(outcome.text).slice(0, MAX_DIGEST_CHARS - 1)}\n`);
		// Built by the hook from Graph IDs it matched, or from nudges it cut to single bounded lines; cutting it here would break the JSON.
		if (outcome.status === "notice") deps.out(`${outcome.text}\n`);
	} catch (error) {
		line = `substrate session hook ${trigger}: failed open (${error instanceof Error ? error.message : "unexpected"})`;
	}
	if (parsed.flags.has("verbose") || (alwaysHeard && trigger !== "todo" && trigger !== "nudges")) out.error(line);
	return EXIT_DONE;
}

// ---------------------------------------------------------------------------
// operator / conflicts (phase 83, E1)
// ---------------------------------------------------------------------------

async function commandOperator(parsed: Parsed, deps: SessionDeps, out: Output, surface: string, json: boolean, failure: Failure, usage: Usage): Promise<number> {
	const take = parsed.flags.has("take");
	const release = parsed.flags.has("release");
	if (take === release) return usage("operator takes exactly one of --take or --release");
	if (parsed.positional.length > 0) return usage("`session operator` takes no positional argument");
	const sessionId = flagValue(parsed, "session");
	if (sessionId === undefined || sessionId.length === 0 || sessionId.length > 512) return usage("operator needs --session ID (1 to 512 characters)");
	const registry = deps.registry;
	if (registry === undefined) return failure("unavailable", "the session registry client is not configured: cannot take or release an operator lease", EXIT_REFUSED);
	const leaseId = flagValue(parsed, "lease");
	if (release && leaseId === undefined) {
		return failure("lease-id-required", "release needs --lease with the id printed by --take: without it the server refuses (lease-id-required), so only the holder's token lands", EXIT_REFUSED);
	}
	let targets: Array<{ graph_id: string; node_id: string }> = [];
	const graphId = flagValue(parsed, "graph");
	const nodeId = flagValue(parsed, "node");
	try {
		if (graphId !== undefined || nodeId !== undefined) {
			if (graphId === undefined || nodeId === undefined) return usage("operator needs --graph G and --node N together, or neither (all attributed nodes)");
			targets = [{ graph_id: graphId, node_id: nodeId }];
		} else {
			const snapshot = await registry.snapshot();
			const seen = new Set<string>();
			for (const entry of snapshot.entries) {
				if (entry.session_id !== sessionId || entry.graph_id === null || entry.node_id === null || entry.lease_state !== "held") continue;
				const key = `${entry.graph_id} ${entry.node_id}`;
				if (seen.has(key)) continue;
				seen.add(key);
				targets.push({ graph_id: entry.graph_id, node_id: entry.node_id });
			}
		}
		if (targets.length === 0) return failure("no-target", `no held node is attributed to session ${sessionId}: pass --graph G --node N`, EXIT_REFUSED);
		const results = [];
		let refused = false;
		for (const target of targets) {
			const outcome = take
				? await registry.take({ graph_id: target.graph_id, node_id: target.node_id, session_id: sessionId, surface })
				: await registry.release({ graph_id: target.graph_id, node_id: target.node_id, lease_id: leaseId as string });
			const ok = take ? outcome.claimed === true : outcome.released === true || outcome.ok === true;
			if (!ok) refused = true;
			results.push({ graph_id: target.graph_id, node_id: target.node_id, ok, action: outcome.action, reason: outcome.reason, holder: outcome.holder, lease_id: outcome.lease_id });
		}
		if (json) out.json({ ok: !refused, command: "operator", session_id: sessionId, action: take ? "take" : "release", results });
		else {
			for (const result of results) {
				out.line(`${result.ok ? "operator" : "refused"} ${result.graph_id}/${result.node_id}: ${result.action ?? "unknown"}${result.lease_id !== null && take ? ` lease ${result.lease_id}` : ""}${result.reason !== null ? ` reason ${result.reason}` : ""}${result.holder !== null ? ` holder ${result.holder}` : ""}`);
			}
		}
		return refused ? EXIT_REFUSED : EXIT_DONE;
	} catch (error) {
		if (error instanceof RegistryMcpError) return failure(error.kind, error.message, error.kind === "refused" ? EXIT_REFUSED : EXIT_FAILED);
		return failure("unexpected", error instanceof Error ? error.message : String(error));
	}
}

async function commandConflicts(parsed: Parsed, deps: SessionDeps, out: Output, json: boolean, failure: Failure): Promise<number> {
	if (parsed.positional.length > 0) return failure("usage", "`session conflicts` takes no positional argument", EXIT_USAGE);
	const registry = deps.registry;
	if (registry === undefined) return failure("unavailable", "the session registry client is not configured: cannot list conflicts", EXIT_REFUSED);
	try {
		const snapshot = await registry.snapshot();
		const graph = flagValue(parsed, "graph");
		const conflicts = graph === undefined ? snapshot.conflicts : snapshot.conflicts.filter((conflict) => snapshot.entries.some((entry) => entry.graph_id === graph && entry.worktree_path === conflict.worktree_path));
		if (json) out.json({ ok: true, command: "conflicts", as_of: snapshot.as_of, degraded: snapshot.degraded, conflicts });
		else {
			if (conflicts.length === 0) out.line("no conflicting files");
			for (const conflict of conflicts) out.line(`conflict ${conflict.worktree_path} ${conflict.file} sessions ${conflict.session_ids.join(",")}`);
			if (snapshot.degraded) out.line("degraded: last-known registry, the index did not answer");
		}
		return EXIT_DONE;
	} catch (error) {
		if (error instanceof RegistryMcpError) return failure(error.kind, error.message, error.kind === "refused" ? EXIT_REFUSED : EXIT_FAILED);
		return failure("unexpected", error instanceof Error ? error.message : String(error));
	}
}
