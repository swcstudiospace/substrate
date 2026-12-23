/**
 * Delta rooms: private Delta (delta.dev) threads where the agents working one Graph ID talk to each other. Substrate stays the record of what agents
 * do; Delta carries the conversation only.
 *
 * One room per Graph ID (a private parent thread) and one child thread per surface, its inbox. Both are created through Delta's producer binding
 * (`--source`/`--external-id`), so a retry or a restart finds the same threads and nothing needs persisting here. Delta sends a message only while the
 * sender's turn is open, so a post opens a turn on the sender's thread, sends, and closes it again; receiving is a pull (`thread watch` up to `live`).
 *
 * Everything goes through the Delta CLI, which talks to the Delta app signed in as the service's own user. The CLI gets a minimal environment (none
 * of the service's variables), an empty working directory (so Delta has no checkout to sync), and message text on stdin (never in argv).
 *
 * Callers redact and record a message before it reaches this module ({@link DeltaRooms.post}); this module does neither.
 */
import { mkdtempSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

export type DeltaRoomsMode = "off" | "on";

export interface DeltaRoomsConfig {
	mode: DeltaRoomsMode;
	/** The Delta organization that owns room threads (`delta org list`). Empty when unset. */
	organization: string;
	/** Absolute path to the Delta CLI. Empty when unset. */
	cli: string;
}

export const DELTA_ROOM_SOURCE = "substrate";
export const DELTA_ROOM_MESSAGE_MAX = 4000;
export const DELTA_ROOM_READ_DEFAULT = 20;
export const DELTA_ROOM_READ_MAX = 50;
const COMMAND_TIMEOUT_MS = 60_000;
const WATCH_TIMEOUT_MS = 30_000;
/** The most a command's output is read before it is stopped: a long room replays every item. */
const OUTPUT_MAX_BYTES = 4 * 1024 * 1024;

/** `SUBSTRATE_DELTA_ROOMS`: off unless `on` (case- and space-insensitive). */
export function parseDeltaRoomsMode(raw: string | undefined): DeltaRoomsMode {
	return raw?.trim().toLowerCase() === "on" ? "on" : "off";
}

export function parseDeltaRoomsConfig(env: Record<string, string | undefined>): DeltaRoomsConfig {
	return {
		mode: parseDeltaRoomsMode(env.SUBSTRATE_DELTA_ROOMS),
		organization: env.SUBSTRATE_DELTA_ORG?.trim() ?? "",
		cli: env.SUBSTRATE_DELTA_CLI?.trim() ?? "",
	};
}

export interface DeltaRunOptions {
	stdin?: string;
	timeoutMs: number;
	/** Stop the command once a stdout line satisfies this (for streams that never end on their own). */
	until?: (line: string) => boolean;
}

export interface DeltaRunResult {
	code: number;
	stdout: string;
	stderr: string;
}

export type DeltaRunner = (args: readonly string[], options: DeltaRunOptions) => Promise<DeltaRunResult>;

export interface FileFacts {
	uid: number;
	gid: number;
	mode: number;
}

/**
 * Why the service must not run `path`, or null. The service may be root, so the binary and every directory above it must be changeable only by the
 * service's own user or root: otherwise any local user who can swap the file runs code as the service.
 */
export function untrustedExecutable(
	path: string,
	identity: { uid: number; gid: number },
	fs: { realpath: (path: string) => string; stat: (path: string) => FileFacts } = { realpath: (p) => realpathSync(p), stat: (p) => statSync(p) },
): string | null {
	if (!isAbsolute(path)) return "it is not an absolute path";
	let current: string;
	try {
		current = fs.realpath(path);
	} catch {
		return "it does not exist";
	}
	for (;;) {
		const facts = fs.stat(current);
		if (facts.uid !== 0 && facts.uid !== identity.uid) return `${current} belongs to another user`;
		const sticky = (facts.mode & 0o1000) !== 0;
		const othersWrite = (facts.mode & 0o002) !== 0 || ((facts.mode & 0o020) !== 0 && facts.gid !== identity.gid && facts.gid !== 0);
		if (othersWrite && !sticky) return `${current} can be written by another user`;
		const parent = dirname(current);
		if (parent === current) return null;
		current = parent;
	}
}

/** The production runner: the configured CLI, `--json`, a minimal environment, an empty working directory. */
export function createDeltaRunner(cli: string, env: Record<string, string | undefined> = process.env): DeltaRunner {
	let workdir: string | null = null;
	return async (args, options) => {
		workdir ??= mkdtempSync(join(tmpdir(), "substrate-delta-"));
		const child = Bun.spawn([cli, "--json", ...args], {
			cwd: workdir,
			env: { HOME: env.HOME ?? "/root", PATH: "/usr/local/bin:/usr/bin:/bin", LANG: env.LANG ?? "C.UTF-8" },
			stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
			stdout: "pipe",
			stderr: "pipe",
		});
		let stopped = false;
		const stop = () => {
			stopped = true;
			child.kill();
		};
		const timer = setTimeout(() => child.kill(), options.timeoutMs);
		try {
			const stderr = new Response(child.stderr).text();
			const decoder = new TextDecoder();
			let stdout = "";
			let scanned = 0;
			for await (const chunk of child.stdout) {
				stdout += decoder.decode(chunk, { stream: true });
				for (let end = stdout.indexOf("\n", scanned); end !== -1 && !stopped; end = stdout.indexOf("\n", scanned)) {
					if (options.until?.(stdout.slice(scanned, end))) stop();
					scanned = end + 1;
				}
				if (stdout.length > OUTPUT_MAX_BYTES) child.kill();
				if (stopped) break;
			}
			const code = await child.exited;
			return { code: stopped ? 0 : code, stdout, stderr: stopped ? "" : await stderr };
		} finally {
			clearTimeout(timer);
		}
	};
}

export class DeltaError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "DeltaError";
	}
}

export interface RoomThreads {
	room: string;
	inbox: string;
}

export interface RoomMessage {
	from: string;
	text: string;
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The JSON objects a command printed, one per line or one for the whole output; other lines are progress text. */
function jsonObjects(output: string): Json[] {
	const parse = (text: string): Json | null => {
		try {
			const value: unknown = JSON.parse(text);
			return isRecord(value) ? value : null;
		} catch {
			return null;
		}
	};
	const whole = parse(output.trim());
	if (whole !== null) return [whole];
	return output.split("\n").flatMap((line): Json[] => {
		const value = parse(line.trim());
		return value === null ? [] : [value];
	});
}

/** The line of a failed command that says why: clap's `error:` line, else the last thing printed. */
function failureLine(stderr: string): string {
	const lines = stderr.trim().split("\n");
	return lines.find((line) => line.startsWith("error:")) ?? lines.at(-1) ?? "";
}

/** Delta wraps a delivered message in an `<agent-message>` element; the sender's words are what is inside it. */
function messageBody(text: string): string {
	const match = /<agent-message\b[^>]*>\n?([\s\S]*)\n?<\/agent-message>/.exec(text);
	return (match?.[1] ?? text).trim();
}

export class DeltaRooms {
	private readonly threads = new Map<string, Promise<string>>();
	private readonly sending = new Map<string, Promise<void>>();

	constructor(
		private readonly run: DeltaRunner,
		private readonly organization: string,
	) {}

	/** The room for `graphId` and `surface`'s inbox in it, creating either if it does not exist yet. */
	async open(graphId: string, surface: string): Promise<RoomThreads> {
		const room = await this.thread(`room:${graphId}`, ["--organization", this.organization, "--visibility", "private"]);
		const inbox = await this.thread(`agent:${graphId}:${surface}`, ["--parent", room, "--name", surface]);
		return { room, inbox };
	}

	/**
	 * Send `text` from `from` to `to`'s inbox, or to the room when `to` is null. `text` must already be redacted and recorded. One send per sender
	 * thread at a time: the producer's record sequence is a single counter.
	 */
	async post(graphId: string, from: string, to: string | null, text: string): Promise<{ delivered_to: string; message_id: string | null }> {
		const mine = await this.open(graphId, from);
		const target = to === null ? mine.room : (await this.open(graphId, to)).inbox;
		return this.serialized(mine.inbox, async () => {
			const external = `agent:${graphId}:${from}`;
			const turn = await this.openTurn(mine.inbox, external, from, text, to);
			try {
				const sent = await this.command(["thread", "send", target, "--from", mine.inbox], { stdin: text, timeoutMs: COMMAND_TIMEOUT_MS });
				const receipt = sent.find((line) => line.operation === "sent");
				if (receipt === undefined) throw new DeltaError("delta-protocol", "Delta did not confirm the message");
				return { delivered_to: to ?? "room", message_id: typeof receipt.message_id === "string" ? receipt.message_id : null };
			} finally {
				await this.closeTurn(mine.inbox, external, from, turn);
			}
		});
	}

	/** The newest messages delivered to `surface`'s inbox, or to the room, oldest first. */
	async read(graphId: string, surface: string, source: "inbox" | "room", limit: number): Promise<RoomMessage[]> {
		const mine = await this.open(graphId, surface);
		const lines = await this.command(["thread", "watch", source === "room" ? mine.room : mine.inbox], {
			timeoutMs: WATCH_TIMEOUT_MS,
			until: (line) => jsonObjects(line)[0]?.type === "live",
		});
		if (!lines.some((line) => line.type === "live")) throw new DeltaError("delta-protocol", "Delta did not finish listing the thread");
		const messages = lines.flatMap((line): RoomMessage[] => {
			const item = line.type === "item" && isRecord(line.item) ? line.item : null;
			const content = item?.kind === "cross_agent_message" && isRecord(item.content) ? item.content : null;
			if (content === null || typeof content.text !== "string") return [];
			return [{ from: typeof content.sender === "string" ? content.sender : "unknown", text: messageBody(content.text) }];
		});
		return messages.slice(-limit);
	}

	private async command(args: readonly string[], options: DeltaRunOptions): Promise<Json[]> {
		const result = await this.run(args, options);
		const lines = jsonObjects(result.stdout);
		const failure = lines.find((line) => isRecord(line.error));
		if (failure !== undefined && isRecord(failure.error)) {
			const { code, message } = failure.error;
			throw new DeltaError(typeof code === "string" ? code : "delta-error", typeof message === "string" ? message : "Delta refused the command");
		}
		if (result.code !== 0) throw new DeltaError("delta-unavailable", failureLine(result.stderr) || `the Delta CLI exited ${result.code}`);
		return lines;
	}

	private thread(external: string, create: readonly string[]): Promise<string> {
		const known = this.threads.get(external);
		if (known !== undefined) return known;
		const made = this.command(["thread", "create", "--source", DELTA_ROOM_SOURCE, "--external-id", external, ...create], { timeoutMs: COMMAND_TIMEOUT_MS }).then((lines) => {
			const id = lines.map((line) => line.thread_id).find((value): value is string => typeof value === "string" && value !== "");
			if (id === undefined) throw new DeltaError("delta-protocol", "Delta did not return a thread id");
			return id;
		});
		this.threads.set(external, made);
		made.catch(() => this.threads.delete(external));
		return made;
	}

	private async append(thread: string, external: string, name: string, records: readonly Json[]): Promise<void> {
		const stdin = records.map((record) => `${JSON.stringify({ schemaVersion: 1, historical: false, ...record })}\n`).join("");
		await this.command(["thread", "append", thread, "--source", DELTA_ROOM_SOURCE, "--external-id", external, "--producer-name", name], { stdin, timeoutMs: COMMAND_TIMEOUT_MS });
	}

	/** Open a turn on the sender's thread (closing one a crash left open) and record what is about to be sent. */
	private async openTurn(thread: string, external: string, name: string, text: string, to: string | null): Promise<{ turn: number; next: number }> {
		const lines = await this.command(["thread", "status", thread, "--source", DELTA_ROOM_SOURCE, "--external-id", external], { timeoutMs: COMMAND_TIMEOUT_MS });
		const producer = lines.map((line) => line.producer).find(isRecord);
		if (producer === undefined) throw new DeltaError("delta-protocol", "Delta did not report the producer's position");
		let next = typeof producer.next_sequence === "number" && producer.next_sequence >= 1 ? producer.next_sequence : 1;
		const previous = isRecord(producer.turn) ? producer.turn : null;
		if (previous !== null && previous.status !== "finished" && typeof previous.sequence === "number") {
			await this.append(thread, external, name, [{ sequence: next, turnSequence: previous.sequence, update: { sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" } }]);
			next += 1;
		}
		const turn = next;
		await this.append(thread, external, name, [
			{ sequence: turn, turnSequence: turn, update: { sessionUpdate: "state_update", state: "running" } },
			{ sequence: turn + 1, turnSequence: turn, update: { sessionUpdate: "agent_message", messageId: `post-${turn}`, content: [{ type: "text", text: `To ${to ?? "the room"}: ${text}` }] } },
		]);
		return { turn, next: turn + 2 };
	}

	/** Best effort: a turn left open is closed by the next post, and a failure here must not turn a delivered message into an error. */
	private async closeTurn(thread: string, external: string, name: string, position: { turn: number; next: number }): Promise<void> {
		try {
			await this.append(thread, external, name, [{ sequence: position.next, turnSequence: position.turn, update: { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" } }]);
		} catch (cause) {
			process.stderr.write(`[substrate] delta rooms: turn left open (${cause instanceof DeltaError ? cause.code : "error"}); the next post closes it\n`);
		}
	}

	private serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
		const result = (this.sending.get(key) ?? Promise.resolve()).then(work);
		this.sending.set(
			key,
			result.then(
				() => undefined,
				() => undefined,
			),
		);
		return result;
	}
}
