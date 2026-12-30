/**
 * The Delta runner as a room and huddle resident (docs/delta-rooms.md#the-runner-resident).
 *
 * It holds one live steering session per allowlisted repository as surface `delta`, so the existing room and huddle notices reach it. A notice from
 * an allowed surface starts one Delta agent turn on this host's sandboxed runner; this code, not the model, posts the turn's final answer back to the
 * room. The model holds no Substrate credential, and nothing a peer wrote can choose a repository, a command or a recipient.
 *
 * Only the notice is trusted, and only as far as the server wrote it: the body must be exactly the server's wording for the directive's own `author`,
 * so the sender is never parsed out of the text.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { z } from "zod";
import {
	createDeltaRunner,
	deltaCommand,
	DeltaError,
	DELTA_ROOM_MESSAGE_MAX,
	DELTA_ROOM_NOTICE,
	DELTA_ROOM_READ_DEFAULT,
	jsonObjects,
	type DeltaRunner,
} from "./delta-rooms.ts";
import { envFlag } from "./env-flag.ts";
import { guestGraphOwner } from "./guest-tenants.ts";
import { isSurfaceName } from "./repo-scope.ts";
import { huddleNotice, roomNotice } from "./room-wake.ts";
import { isGuestSurface } from "./types.ts";
import { httpCapsuleMcp, type CapsuleMcp } from "../../cli/src/capsule.ts";
import { bindingRecordPath, loadBindingRecord, removeBindingRecord, saveBindingRecord, serverIdentity } from "../../cli/src/steer/binding-record.ts";
import { createSteerClient, type SteerClient, type SteerDirective } from "../../cli/src/steer/client.ts";
import { resolveBearer } from "../../cli/src/token.ts";
import { substrateUrl } from "../../cli/src/worktree/deps.ts";

export const DELTA_SURFACE = "delta";
/** The producer source of the anchor threads turns are started from. */
export const ANCHOR_SOURCE = "substrate-runner";
/** The most turns one huddle gets from this resident. */
export const HUDDLE_TURNS_PER_RESIDENT = 2;
export const HANDLED_MAX = 1_000;
/** Huddle turn counts kept, oldest dropped first. */
const HUDDLES_MAX = 200;
const HEARTBEAT_MS = 5 * 60_000;
const WAIT_MS = 25_000;
/** A long poll answered sooner than this with nothing is spaced out, so a misbehaving server cannot spin the loop. */
const MIN_POLL_MS = 200;
const BACKOFF_MAX_MS = 30_000;
/** The prompt is one argv entry of `thread create`, so it is bounded well under the kernel's per-argument limit. */
const PROMPT_MAX = 32_000;
const COMMAND_TIMEOUT_MS = 60_000;
const MCP_TIMEOUT_MS = 60_000;

export interface DeltaResidentConfig {
	/** `owner/name` (lower case) to the runner's checkout of it: the repository allowlist. */
	repos: Record<string, string>;
	wakeFrom: readonly string[];
	/** `SUBSTRATE_DELTA_ORG`; empty takes the runner account's current organization. */
	organization: string;
	turnsPerDay: number;
	turnTimeoutMs: number;
	cli: string;
	/** The runner user's home, where its Delta sign-in and app socket are. Only the CLI is given it: a turn can write there. */
	runnerHome: string;
}

/** The substrate tools this resident calls. */
export type ResidentTool = "room_read" | "huddle_status" | "room_post" | "huddle_say";

export type DeltaResidentSettings = { enabled: false } | { enabled: true; config: DeltaResidentConfig } | { enabled: true; errors: string[] };

const REPO_ENTRY = /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)=(\/.+)$/;

export function parseDeltaResidentSettings(env: Record<string, string | undefined>): DeltaResidentSettings {
	if (!envFlag(env.SUBSTRATE_DELTA_RUNNER)) return { enabled: false };
	const errors: string[] = [];
	const entries = (raw: string | undefined) => (raw ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
	const repos: Record<string, string> = {};
	for (const entry of entries(env.SUBSTRATE_DELTA_RUNNER_REPOS)) {
		const [, repo, path] = REPO_ENTRY.exec(entry) ?? [];
		if (repo === undefined || path === undefined) errors.push("SUBSTRATE_DELTA_RUNNER_REPOS holds an entry that is not owner/name=/absolute/path");
		else repos[repo.toLowerCase()] = path;
	}
	if (Object.keys(repos).length === 0) errors.push("SUBSTRATE_DELTA_RUNNER_REPOS names no repository");
	const organization = env.SUBSTRATE_DELTA_ORG?.trim() ?? "";
	if (organization.startsWith("-")) errors.push("SUBSTRATE_DELTA_ORG must be a Delta organization id");
	const bounded = (name: string, raw: string | undefined, fallback: number, min: number, max: number): number => {
		const text = raw?.trim() ?? "";
		if (text === "") return fallback;
		const value = Number(text);
		if (!Number.isInteger(value) || value < min || value > max) errors.push(`${name} must be a whole number from ${min} to ${max}`);
		return value;
	};
	const turnsPerDay = bounded("SUBSTRATE_DELTA_RUNNER_TURNS_PER_DAY", env.SUBSTRATE_DELTA_RUNNER_TURNS_PER_DAY, 24, 1, 1_000);
	const turnTimeoutMs = bounded("SUBSTRATE_DELTA_RUNNER_TURN_TIMEOUT_MS", env.SUBSTRATE_DELTA_RUNNER_TURN_TIMEOUT_MS, 600_000, 10_000, 3_600_000);
	const cli = env.SUBSTRATE_DELTA_CLI?.trim() ?? "";
	if (!isAbsolute(cli)) errors.push("SUBSTRATE_DELTA_CLI must be the absolute path of the Delta CLI");
	const runnerHome = env.SUBSTRATE_DELTA_RUNNER_HOME?.trim() ?? "";
	if (!isAbsolute(runnerHome)) errors.push("SUBSTRATE_DELTA_RUNNER_HOME must be the absolute path of the runner user's home");
	if (errors.length > 0) return { enabled: true, errors };
	const wakeFrom = entries(env.SUBSTRATE_DELTA_RUNNER_WAKE_FROM).filter(
		(name) => isSurfaceName(name) && name !== DELTA_SURFACE && name !== "substrate" && !isGuestSurface(name),
	);
	return { enabled: true, config: { repos, wakeFrom, organization, turnsPerDay, turnTimeoutMs, cli, runnerHome } };
}

const NoticeJobSchema = z.object({
	directiveId: z.string(),
	author: z.string(),
	graphId: z.string(),
	/** Null for a plain room notice. */
	huddleId: z.string().nullable(),
	repo: z.string(),
});

export type NoticeJob = z.infer<typeof NoticeJobSchema>;

const ROOM_BODY = /^Delta room notice: \S+ posted about (ut-[a-z0-9]+-[0-9a-f]{8})\. /;
const HUDDLE_BODY = /^Huddle notice: \S+ posted in huddle (\S+) about (ut-[a-z0-9]+-[0-9a-f]{8}) and is waiting for your turn\. /;

/** The job a directive asks for, or null when it may not start a turn. A closed huddle's notice matches neither wording. */
export function noticeJob(directive: SteerDirective, repo: string, wakeFrom: readonly string[]): NoticeJob | null {
	const { id, author, body } = directive;
	if (!wakeFrom.includes(author) || author === DELTA_SURFACE || isGuestSurface(author)) return null;
	const huddle = HUDDLE_BODY.exec(body);
	const graphId = huddle?.[2] ?? ROOM_BODY.exec(body)?.[1];
	const huddleId = huddle?.[1] ?? null;
	if (graphId === undefined || guestGraphOwner(graphId) !== null) return null;
	const written = huddleId === null ? roomNotice(graphId, author) : huddleNotice(graphId, huddleId, author);
	return body === written ? { directiveId: id, author, graphId, huddleId, repo } : null;
}

const ResidentStateSchema = z.object({
	/** Directive ids whose job was taken up, newest last: none of them is run again. */
	handled: z.array(z.string()).default(() => []),
	/** Jobs accepted and not yet taken up, oldest first. The next start runs them: their notices are already marked read. */
	pending: z.array(NoticeJobSchema).default(() => []),
	/** The UTC day `turns` counts. */
	day: z.string().default(""),
	turns: z.number().default(0),
	huddles: z.record(z.string(), z.number()).default(() => ({})),
	/** The live session held per repository, so a restart keeps its unread notices. */
	sessions: z.record(z.string(), z.string()).default(() => ({})),
});

export type ResidentState = z.infer<typeof ResidentStateSchema>;

export const emptyState = (): ResidentState => ResidentStateSchema.parse({});

export interface StateStore {
	load: () => ResidentState;
	save: (state: ResidentState) => void;
}

/** A missing file is a first start; one that cannot be read or parsed throws, rather than forgetting what was already answered. */
export function fileStateStore(directory: string): StateStore {
	const path = join(directory, "state.json");
	return {
		load: () => {
			let text: string;
			try {
				text = readFileSync(path, "utf8");
			} catch (cause) {
				if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return emptyState();
				throw cause;
			}
			const stored: unknown = JSON.parse(text);
			return ResidentStateSchema.parse(stored);
		},
		save: (state) => {
			mkdirSync(directory, { recursive: true, mode: 0o700 });
			const next = `${path}.tmp`;
			writeFileSync(next, JSON.stringify(state), { mode: 0o600 });
			renameSync(next, path);
		},
	};
}

export interface DeltaResidentDeps {
	client: SteerClient;
	mcp: CapsuleMcp<ResidentTool>;
	delta: DeltaRunner;
	state: StateStore;
	now: () => number;
	log: (line: string) => void;
	/** Aborting stops the loops and the running turn. */
	signal: AbortSignal;
	/** Aborts `signal`: run() calls it when one repository's loop fails, so the others end too. */
	abort: () => void;
	/** The server's URL and the private directory of the session binding records. */
	url: string;
	bindingDirectory: string;
}

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const why = (cause: unknown): string => (cause instanceof DeltaError ? cause.code : cause instanceof Error ? cause.message.slice(0, 300) : "error");

export interface HeldSession {
	id: string;
	binding: string;
}

/** How the resident starts a Delta turn and reads its answer. Also what `--probe` runs. */
export function createTurns(config: DeltaResidentConfig, deps: Pick<DeltaResidentDeps, "delta" | "log" | "signal">) {
	const run = (args: readonly string[], options: { stdin?: string; timeoutMs?: number } = {}) =>
		deltaCommand(deps.delta, args, { timeoutMs: COMMAND_TIMEOUT_MS, ...options });

	const threadId = (lines: readonly Rec[]): string => {
		const id = lines.map((line) => line.thread_id).find((value): value is string => typeof value === "string" && value !== "");
		if (id === undefined) throw new DeltaError("delta-protocol", "Delta did not return a thread id");
		return id;
	};

	/** Delta refuses `thread create --visibility` without an organization. */
	async function organization(): Promise<string> {
		if (config.organization !== "") return config.organization;
		const listed: unknown = (await run(["org", "list"])).map((line) => line.organizations).find(Array.isArray);
		const all = Array.isArray(listed) ? listed.filter(isRec) : [];
		const chosen = all.find((entry) => entry.current === true) ?? (all.length === 1 ? all[0] : undefined);
		if (typeof chosen?.id !== "string" || chosen.id === "") {
			throw new DeltaError("delta-organization", "cannot tell the runner's Delta organization; set SUBSTRATE_DELTA_ORG");
		}
		return chosen.id;
	}

	/** The worktrees attached to `thread`, from the first `worktrees` event of its watch. */
	async function worktreesOf(thread: string): Promise<string[]> {
		const found: string[] = [];
		let listed = false;
		const result = await deps.delta(["thread", "watch", thread], {
			timeoutMs: COMMAND_TIMEOUT_MS,
			signal: deps.signal,
			take: (line) => {
				const event = jsonObjects(line)[0];
				if (event?.type !== "worktrees" || !Array.isArray(event.worktrees)) return false;
				for (const entry of event.worktrees) {
					// `<worktree id>#t=<thread version>`; `worktree attach` takes the id.
					const id = isRec(entry) && typeof entry.reference === "string" ? entry.reference.split("#")[0] : undefined;
					if (id !== undefined && id !== "") found.push(id);
				}
				listed = true;
				return true;
			},
		});
		// A watch that broke is not an anchor without a worktree.
		if (!listed && result.code !== 0) throw new DeltaError("delta-refused", `delta thread watch failed (${result.stderr.trim() || `exit ${result.code}`})`);
		return [...new Set(found)];
	}

	/**
	 * Starts one turn and returns its thread.
	 *
	 * `thread create --start` needs Delta's own agent to be mid-turn on `--from`, which a recorded (producer) turn is not. A message sent to a
	 * subthread does start one, and a recorded turn may send it. The parent is new for every turn: a finished subthread reports back into its
	 * parent, so a shared parent would carry one task's words into the next turn. It takes the repository's worktrees from the anchor.
	 */
	async function start(repo: string, key: string, text: string): Promise<string> {
		const owner = await organization();
		const record = (external: string) => ["--source", ANCHOR_SOURCE, "--external-id", external];
		const open = async (external: string) =>
			threadId(await run(["thread", "create", ...record(external), "--organization", owner, "--visibility", "private"]));
		const checkouts = await worktreesOf(await open(`anchor:${repo}`));
		if (checkouts.length === 0) throw new DeltaError("delta-protocol", `the anchor thread of ${repo} has no worktree; run enable-delta-runner.sh`);
		// Unique, so a parent is never reopened and its sequence always starts at 1.
		const external = `turn:${repo}:${key}:${randomUUID()}`;
		const producer = record(external);
		const parent = await open(external);
		for (const worktree of checkouts) await run(["worktree", "attach", worktree, "--thread", parent]);
		const state = (sequence: number, update: Rec) =>
			run(["thread", "append", parent, ...producer, "--producer-name", "Substrate"], {
				stdin: `${JSON.stringify({ schemaVersion: 1, historical: false, sequence, turnSequence: 1, update: { sessionUpdate: "state_update", ...update } })}\n`,
			});
		await state(1, { state: "running" });
		try {
			const child = threadId(await run(["thread", "fork", parent, "--subthread"]));
			// The subthread has its own copy now. The parent's later turn on its report gets no repository; a failed detach sends nothing.
			for (const worktree of checkouts) await run(["worktree", "detach", worktree, "--thread", parent]);
			const sent = await run(["thread", "send", child, "--from", parent], { stdin: text, timeoutMs: config.turnTimeoutMs });
			const wake = sent.map((line) => line.wake).find(isRec);
			if (wake?.status !== "answering") {
				throw new DeltaError("delta-not-answering", `Delta did not start the turn (${typeof wake?.reason === "string" ? wake.reason : "no reason given"})`);
			}
			return child;
		} finally {
			await state(2, { state: "idle", stopReason: "end_turn" }).catch((cause) => deps.log(`parent turn left open (${why(cause)})`));
		}
	}

	/** Watches `thread` until its turn is over and answers its last agent message; null, with the turn stopped, when it did not finish in time. */
	async function answer(thread: string): Promise<string | null> {
		const items: Record<string, { kind: string; text: string; at: number }> = {};
		let live = false;
		let ran = false;
		let idle = false;
		let done = false;
		const spoken = () => Object.values(items).filter((item) => item.kind === "agent_message" && item.text.trim() !== "");
		const result = await deps.delta(["thread", "watch", thread], {
			timeoutMs: config.turnTimeoutMs,
			signal: deps.signal,
			take: (line) => {
				const event = jsonObjects(line)[0];
				if (event === undefined) return false;
				if (event.type === "live") live = true;
				else if (event.type === "turn") {
					idle = event.state === "idle";
					ran ||= event.state === "running";
				} else if (event.type === "item" && isRec(event.item) && typeof event.item.id === "string") {
					const { id, kind, content, created_at: at } = event.item;
					items[id] = { kind: String(kind), text: isRec(content) && typeof content.text === "string" ? content.text : "", at: typeof at === "number" ? at : 0 };
				} else if (event.type === "item.append" && typeof event.id === "string" && typeof event.text === "string") {
					const item = items[event.id];
					if (item !== undefined) item.text += event.text;
				} else if (event.type === "remove" && typeof event.id === "string") delete items[event.id];
				// Idle before the agent has started is not the end of the turn.
				done = live && idle && (ran || spoken().length > 0);
				return done;
			},
		});
		if (!done) {
			deps.log(`turn on ${thread} did not finish (${result.code === 124 ? "timed out or stopped" : `watch exited ${result.code}`}); stopping it`);
			await deltaCommand(deps.delta, ["thread", "stop", thread], { timeoutMs: COMMAND_TIMEOUT_MS }).catch((cause) => deps.log(`thread stop failed (${why(cause)})`));
			return null;
		}
		const last = spoken().reduce<{ text: string; at: number } | null>((newest, item) => (newest === null || item.at >= newest.at ? item : newest), null);
		return last === null ? null : last.text.trim().slice(0, DELTA_ROOM_MESSAGE_MAX);
	}

	return { start, answer };
}

export function createDeltaResident(config: DeltaResidentConfig, deps: DeltaResidentDeps) {
	const state = deps.state.load();
	const { start, answer } = createTurns(config, deps);
	/** One turn at a time, across repositories. */
	let turns: Promise<void> = Promise.resolve();

	const save = () => deps.state.save(state);

	async function call(tool: ResidentTool, args: Rec): Promise<Rec> {
		const reply = await deps.mcp.call(tool, args);
		if (!isRec(reply) || reply.ok !== true) throw new Error(`${tool} was refused${isRec(reply) && typeof reply.error === "string" ? `: ${reply.error}` : ""}`);
		return reply;
	}

	/** The room's and the inbox's newest words, oldest first, without any guest's. */
	async function messages(graphId: string): Promise<Array<{ from: string; text: string; at: string }>> {
		const seen: Record<string, { from: string; text: string; at: string }> = {};
		for (const source of ["room", "inbox"]) {
			const reply = await call("room_read", { graph_id: graphId, source, limit: DELTA_ROOM_READ_DEFAULT });
			for (const message of Array.isArray(reply.messages) ? reply.messages : []) {
				if (!isRec(message) || typeof message.from !== "string" || typeof message.text !== "string" || isGuestSurface(message.from)) continue;
				const id = typeof message.message_id === "string" ? message.message_id : `${message.from}\n${message.text}`;
				seen[id] = { from: message.from, text: message.text, at: typeof message.sent_at === "string" ? message.sent_at : "" };
			}
		}
		return Object.values(seen).sort((a, b) => a.at.localeCompare(b.at));
	}

	function prompt(job: NoticeJob, said: ReadonlyArray<{ from: string; text: string }>): string {
		const header =
			`You are the Delta runner resident for ${job.repo}, answering ${job.huddleId === null ? "a room message" : "a huddle"} about task ${job.graphId}. ` +
			`Read the repository as far as you need. Your final message is posted verbatim to the room as your answer: keep it under ${DELTA_ROOM_MESSAGE_MAX} characters. ` +
			`Do not push, publish or send anything anywhere else.\n\n${DELTA_ROOM_NOTICE}\n`;
		// Newest first until the budget is used, then back in the order they were said.
		const quoted: string[] = [];
		let size = header.length;
		for (let index = said.length - 1; index >= 0; index -= 1) {
			const message = said[index];
			if (message === undefined) continue;
			const block = `\nFrom ${message.from}:\n${message.text.replace(/^/gm, "> ")}\n`;
			if (size + block.length > PROMPT_MAX) break;
			size += block.length;
			quoted.push(block);
		}
		return header + quoted.reverse().join("");
	}

	async function runJob(job: NoticeJob): Promise<void> {
		// Stopped before it began: it stays pending for the next start.
		if (deps.signal.aborted) return;
		// Moved to handled in one write, before any work: a crash mid-turn never posts the same answer twice.
		state.pending = state.pending.filter((waiting) => waiting.directiveId !== job.directiveId);
		state.handled.push(job.directiveId);
		if (state.handled.length > HANDLED_MAX) state.handled.splice(0, state.handled.length - HANDLED_MAX);
		save();
		// The allowlists may have changed since a pending job was accepted.
		if (!Object.hasOwn(config.repos, job.repo) || !config.wakeFrom.includes(job.author)) return deps.log(`skipped ${job.graphId}: ${job.author} or ${job.repo} is no longer allowed`);
		const today = new Date(deps.now()).toISOString().slice(0, 10);
		if (state.day !== today) {
			state.day = today;
			state.turns = 0;
		}
		if (state.turns >= config.turnsPerDay) return deps.log(`skipped ${job.graphId}: the day's ${config.turnsPerDay} turns are used`);
		if (job.huddleId !== null) {
			if ((state.huddles[job.huddleId] ?? 0) >= HUDDLE_TURNS_PER_RESIDENT) return deps.log(`skipped ${job.graphId}: huddle ${job.huddleId} has had its ${HUDDLE_TURNS_PER_RESIDENT} turns`);
			const { huddle } = await call("huddle_status", { graph_id: job.graphId });
			if (!isRec(huddle) || huddle.huddle_id !== job.huddleId || huddle.state !== "active") return deps.log(`skipped ${job.graphId}: huddle ${job.huddleId} is not active`);
		}
		const said = await messages(job.graphId);
		if (said.length === 0) return deps.log(`skipped ${job.graphId}: nothing to read`);
		state.turns += 1;
		if (job.huddleId !== null) {
			state.huddles[job.huddleId] = (state.huddles[job.huddleId] ?? 0) + 1;
			const ids = Object.keys(state.huddles);
			for (const id of ids.slice(0, Math.max(0, ids.length - HUDDLES_MAX))) delete state.huddles[id];
		}
		save();
		const text = await answer(await start(job.repo, job.directiveId, prompt(job, said)));
		if (text === null || text === "") return deps.log(`no answer for ${job.graphId}; nothing posted`);
		if (job.huddleId === null) await call("room_post", { graph_id: job.graphId, to: job.author, text });
		else await call("huddle_say", { graph_id: job.graphId, huddle_id: job.huddleId, text });
		deps.log(`answered ${job.graphId}`);
	}

	const enqueue = (job: NoticeJob) => {
		turns = turns.then(() => runJob(job)).catch((cause) => deps.log(`turn for ${job.graphId} failed: ${why(cause)}`));
	};

	/**
	 * Takes one directive off the session. A job it may start is saved as pending first, then the directive is marked read at once (the server sends
	 * no second notice before that), then the job is queued, so a stop at any point loses nothing.
	 */
	async function accept(directive: SteerDirective, session: HeldSession, repo: string): Promise<void> {
		if (state.handled.includes(directive.id)) return;
		const waiting = state.pending.some((job) => job.directiveId === directive.id);
		const job = waiting ? null : noticeJob(directive, repo, config.wakeFrom);
		if (job !== null) {
			state.pending.push(job);
			save();
		}
		const read = await deps.client.markRead({ sessionId: session.id, sessionBinding: session.binding, directiveId: directive.id });
		if (!read.ok) deps.log(`mark-read failed: ${read.message}`);
		if (job !== null) enqueue(job);
	}

	// What a previous process accepted and never took up.
	for (const job of state.pending) enqueue(job);

	/** The session held before a restart when the server still knows it, else a new one. */
	async function session(repo: string): Promise<HeldSession | null> {
		const identity = serverIdentity(deps.url);
		const saved = state.sessions[repo];
		if (saved !== undefined) {
			try {
				const path = bindingRecordPath(identity, DELTA_SURFACE, saved, { directory: deps.bindingDirectory });
				const record = loadBindingRecord(path, { server_identity: identity, surface: DELTA_SURFACE, session_id: saved });
				const alive = await deps.client.heartbeat({ sessionId: saved, sessionBinding: record.session_binding });
				if (alive.ok) return { id: saved, binding: record.session_binding };
				// An unreachable server says nothing about the session: keep it and try again.
				if (alive.code === "unreachable" || alive.code === "timeout" || alive.code === "server-error" || alive.code === "session-unavailable") return null;
				removeBindingRecord(path, record);
			} catch (cause) {
				deps.log(`saved session of ${repo} is unusable (${why(cause)}); opening a new one`);
			}
		}
		const opened = await deps.client.open({ repoId: repo });
		if (!opened.ok) {
			deps.log(`steer open ${repo} failed: ${opened.message}`);
			return null;
		}
		const { session_id, session_binding, expires_at } = opened.value;
		saveBindingRecord({ version: 1, server_identity: identity, surface: DELTA_SURFACE, session_id, session_binding, expires_at }, { directory: deps.bindingDirectory });
		state.sessions[repo] = session_id;
		save();
		return { id: session_id, binding: session_binding };
	}

	async function listen(repo: string): Promise<void> {
		let held: HeldSession | null = null;
		let after: string | undefined;
		let beat = 0;
		let backoff = 1_000;
		const wait = async (ms: number) => {
			await pause(ms, undefined, { signal: deps.signal }).catch(() => undefined);
		};
		const retry = async () => {
			await wait(backoff);
			backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
		};
		while (!deps.signal.aborted) {
			if (held === null) {
				held = await session(repo);
				if (held === null) {
					await retry();
					continue;
				}
				beat = deps.now();
				after = undefined;
			}
			if (deps.now() - beat >= HEARTBEAT_MS) {
				const alive = await deps.client.heartbeat({ sessionId: held.id, sessionBinding: held.binding });
				if (alive.ok) beat = deps.now();
				else if (alive.code === "session-not-found" || alive.code === "refused") {
					held = null;
					continue;
				}
			}
			const asked = deps.now();
			const next = await deps.client.wait({ sessionId: held.id, sessionBinding: held.binding, after, timeoutMs: WAIT_MS });
			if (deps.signal.aborted) break;
			if (!next.ok) {
				deps.log(`steer wait ${repo} failed: ${next.message}`);
				if (next.code === "session-not-found") held = null;
				await retry();
				continue;
			}
			backoff = 1_000;
			const { directive } = next.value;
			if (directive !== null) {
				after = directive.id;
				await accept(directive, held, repo);
			} else if (deps.now() - asked < MIN_POLL_MS) await wait(MIN_POLL_MS);
		}
	}

	return {
		accept,
		/** Resolves when every queued turn is over. */
		settled: () => turns,
		session,
		/** Ends once `signal` aborts. A loop that fails stops the others, and its error is thrown after they and the running turn ended. */
		async run(): Promise<void> {
			const failures: unknown[] = [];
			await Promise.all(
				Object.keys(config.repos).map((repo) =>
					listen(repo).catch((cause: unknown) => {
						failures.push(cause);
						deps.abort();
					}),
				),
			);
			await turns;
			if (failures.length > 0) throw failures[0];
		},
	};
}

export async function runResident(
	env: Record<string, string | undefined>,
	io: { out: (text: string) => void; err: (text: string) => void; signal: AbortSignal },
): Promise<number> {
	const settings = parseDeltaResidentSettings(env);
	if (!settings.enabled) {
		io.out("delta resident: off (SUBSTRATE_DELTA_RUNNER)\n");
		return 0;
	}
	if ("errors" in settings) {
		for (const error of settings.errors) io.err(`delta resident: ${error}\n`);
		return 2;
	}
	if (env.SUBSTRATE_DELTA_RUNNER_MODEL?.trim()) {
		io.err("delta resident: SUBSTRATE_DELTA_RUNNER_MODEL is ignored; a turn runs on the Delta account's default model\n");
	}
	const token = resolveBearer(DELTA_SURFACE, env);
	if (token === null) {
		io.err("delta resident: no delta token (SUBSTRATE_TOKEN_FILE)\n");
		return 1;
	}
	const url = substrateUrl(env);
	// The resident's own home (the unit's state directory), which no turn can read or write.
	const directory = env.HOME ?? "/var/lib/substrate-delta-waker";
	// The caller's stop, or one loop's failure.
	const failed = new AbortController();
	const signal = AbortSignal.any([io.signal, failed.signal]);
	const resident = createDeltaResident(settings.config, {
		client: createSteerClient({ url, token, signalFor: (ms) => AbortSignal.any([AbortSignal.timeout(ms), signal]) }),
		mcp: httpCapsuleMcp({ url, token, timeoutMs: MCP_TIMEOUT_MS }),
		delta: createDeltaRunner(settings.config.cli, { HOME: settings.config.runnerHome }),
		state: fileStateStore(directory),
		now: Date.now,
		log: (line) => io.err(`[substrate] delta resident: ${line}\n`),
		signal,
		abort: () => failed.abort(),
		url,
		bindingDirectory: join(directory, "live-sessions"),
	});
	await resident.run();
	return 0;
}

const PROBE = "Run `id -un; hostname` and reply with only its output. Change nothing.";

/**
 * One real turn, to check a host before the resident is switched on: it must answer with the runner's user and this host. Needs only
 * `SUBSTRATE_DELTA_CLI` and the runner user's `HOME`; `repo` is `owner/name` with an anchor thread from enable-delta-runner.sh.
 */
export async function runProbe(
	env: Record<string, string | undefined>,
	repo: string,
	io: { out: (text: string) => void; err: (text: string) => void; signal: AbortSignal },
	runner?: DeltaRunner,
): Promise<number> {
	if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) {
		io.err("delta probe: usage: --probe <owner>/<name>\n");
		return 2;
	}
	const settings = parseDeltaResidentSettings({
		...env,
		SUBSTRATE_DELTA_RUNNER: "on",
		SUBSTRATE_DELTA_RUNNER_HOME: env.SUBSTRATE_DELTA_RUNNER_HOME ?? env.HOME,
		SUBSTRATE_DELTA_RUNNER_REPOS: `${repo}=/probe`,
	});
	if (!settings.enabled || "errors" in settings) {
		for (const error of settings.enabled ? settings.errors : []) io.err(`delta probe: ${error}\n`);
		return 2;
	}
	const { config } = settings;
	const { start, answer } = createTurns(config, {
		delta: runner ?? createDeltaRunner(config.cli, { HOME: config.runnerHome }),
		log: (line) => io.err(`delta probe: ${line}\n`),
		signal: io.signal,
	});
	const [key = ""] = Object.keys(config.repos);
	let text: string | null;
	try {
		text = await answer(await start(key, "probe", PROBE));
	} catch (cause) {
		// The operator ran this and needs the reason, not only its code.
		io.err(`delta probe: ${cause instanceof Error ? cause.message : String(cause)}\n`);
		return 1;
	}
	if (text === null || text === "") {
		io.err("delta probe: the turn gave no answer\n");
		return 1;
	}
	io.out(`${text}\n`);
	return 0;
}
