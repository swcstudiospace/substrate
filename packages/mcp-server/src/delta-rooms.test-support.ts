/** A stand-in for the Delta app at the runner seam, with the shapes `delta` 0.33.0 prints. Shared by the room and huddle tests. */
import type { DeltaRunner, DeltaRunOptions } from "./delta-rooms.ts";

export interface Call {
	args: string[];
	stdin: string | undefined;
}

export interface FakeThread {
	id: string;
	next: number;
	turn: { sequence: number; status: string } | null;
	delivered: Array<{ sender: string; senderId: string; text: string }>;
	name: string;
	/** Items a person typed, or anything else put into the thread, listed after what was delivered. */
	typed: Array<{ text: string; userId: string | null; name: string; createdAt: number | null; sender?: string | null }>;
	/** Lose the first item of the history. */
	hole?: boolean;
	/** Give the second item no predecessor. */
	orphan?: boolean;
}

/** What Delta 0.33.0 does to a message before framing it. */
const escapeAsDelta = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** What `delta` 0.33.0 refuses at parse level on a `thread create`, before anything runs; null when the invocation parses. */
export function createParseRefusal(args: readonly string[]): { code: number; stdout: string; stderr: string } | null {
	// The real CLI refuses a visibility without the organization that owns the thread.
	if (args.includes("--visibility") && !args.includes("--organization")) return { code: 2, stdout: "", stderr: "error: the following required arguments were not provided: --organization <ORG_ID>" };
	// `--start` needs Delta's own agent mid-turn on `--from`; a recorded (producer) turn, the only kind this server has, is not one.
	if (args.includes("--start")) return { code: 1, stdout: JSON.stringify({ error: { code: "invalid_invocation", message: "no agent turn is running in this Delta app" } }), stderr: "" };
	return null;
}

/** A stand-in for the Delta app: threads keyed by producer id, a sequence per producer, and sends refused outside a turn. */
export function fakeDelta() {
	const calls: Call[] = [];
	const byExternal = new Map<string, FakeThread>();
	const byId = new Map<string, FakeThread>();
	const faults: { send: boolean; invite: boolean; asleep?: boolean; mute?: boolean } = { send: false, invite: false };
	/** The account the server is signed in as; null when the CLI cannot say. */
	const server: { account: string | null } = { account: "user_server" };
	/** The account's organizations, as `org list` prints them; a test may replace the list. */
	const orgs: { list: Array<{ id: string; current?: boolean }> } = { list: [{ id: "org-personal", current: false }, { id: "org-current", current: true }] };
	const ok = (...lines: unknown[]) => ({ code: 0, stdout: `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, stderr: "delta: progress\n" });
	const refuse = (code: string) => ({ code: 1, stdout: JSON.stringify({ error: { code, message: `refused: ${code}` } }, null, 2), stderr: "" });
	const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1] ?? "";
	/** Worktree references by thread id. An anchor starts with the one enable-delta-runner.sh attached. */
	const worktrees = new Map<string, string[]>();
	/** Subthread ids, oldest first: a message to one starts its turn. */
	const forks: string[] = [];
	const run: DeltaRunner = async (args, options: DeltaRunOptions) => {
		calls.push({ args: [...args], stdin: options.stdin });
		const [noun, verb, id = ""] = args;
		if (noun === "auth") return server.account === null ? refuse("signed_out") : { code: 0, stdout: JSON.stringify({ status: "signed_in", account: { account_id: server.account, login: "server" } }, null, 2), stderr: "" };
		if (noun === "org") return { code: 0, stdout: JSON.stringify({ organizations: orgs.list }, null, 2), stderr: "" };
		if (verb === "create") {
			const refusal = createParseRefusal(args);
			if (refusal !== null) return refusal;
			const external = flag(args, "--external-id");
			let thread = byExternal.get(external);
			if (thread === undefined) {
				// The real CLI refuses --title beside a producer binding.
				if (args.includes("--title")) return refuse("invalid_invocation");
				const name = args.includes("--name") ? flag(args, "--name") : "room";
				thread = { id: `th-${byExternal.size + 1}`, next: 1, turn: null, delivered: [], typed: [], name };
				byExternal.set(external, thread);
				byId.set(thread.id, thread);
				if (external.startsWith("anchor:")) worktrees.set(thread.id, ["wt-anchor"]);
			}
			return ok({ operation: "created", thread_id: thread.id });
		}
		if (noun === "worktree" && verb === "attach") {
			const to = flag(args, "--thread");
			worktrees.set(to, [...(worktrees.get(to) ?? []), id]);
			return ok({ operation: "attached" });
		}
		if (noun === "worktree" && verb === "detach") {
			const to = flag(args, "--thread");
			worktrees.set(to, (worktrees.get(to) ?? []).filter((worktree) => worktree !== id));
			return ok({ operation: "detached" });
		}
		if (verb === "fork") {
			if (!byId.has(id) || !args.includes("--subthread")) return refuse("unavailable");
			const child: FakeThread = { id: `turn-${forks.length + 1}`, next: 1, turn: null, delivered: [], typed: [], name: "Fork" };
			forks.push(child.id);
			byId.set(child.id, child);
			return ok({ operation: "created", thread_id: child.id });
		}
		if (verb === "invite") {
			if (faults.invite) return refuse("unavailable");
			return ok({ operation: "invited", results: args.slice(3).map((email) => ({ email, status: "invited" })) });
		}
		if (verb === "status") {
			const thread = byId.get(id);
			if (thread === undefined) return refuse("thread_not_found");
			return ok({ operation: "status", thread_id: id, producer: { next_sequence: thread.next, turn: thread.turn } });
		}
		if (verb === "append") {
			const thread = byId.get(id);
			if (thread === undefined) return refuse("thread_not_found");
			for (const line of (options.stdin ?? "").trim().split("\n")) {
				const record: { sequence: number; turnSequence: number; update: { sessionUpdate: string; state?: string } } = JSON.parse(line);
				if (record.sequence !== thread.next) return refuse("invalid_record");
				thread.next += 1;
				if (record.update.sessionUpdate === "state_update") thread.turn = { sequence: record.turnSequence, status: record.update.state === "running" ? "running" : "finished" };
			}
			return ok({ operation: "appended", disposition: "recorded" });
		}
		if (verb === "send") {
			const from = byId.get(flag(args, "--from"));
			const to = byId.get(id);
			if (from?.turn?.status !== "running") return refuse("message_rejected");
			if (faults.send || to === undefined) return refuse("unavailable");
			to.delivered.push({ sender: from.name, senderId: from.id, text: options.stdin ?? "" });
			return ok({ operation: "sent", thread_id: id, message_id: `m-${to.delivered.length}`, wake: faults.mute ? undefined : forks.includes(id) && !faults.asleep ? { status: "answering", reason: "started_turn" } : { status: "not_answering", reason: "host_not_selected" } });
		}
		if (verb === "watch") {
			const holed = byId.get(id)?.hole === true;
			const items = (byId.get(id)?.delivered ?? []).slice(holed ? 1 : 0).map((message, index) => ({
				type: "item",
				item: { id: `${id}-i${index + (holed ? 1 : 0)}`, after_id: index + (holed ? 1 : 0) === 0 || (byId.get(id)?.orphan === true && index === 1) ? null : `${id}-i${index + (holed ? 1 : 0) - 1}`, created_at: 1_800_000_000_000 + index, kind: "cross_agent_message", content: { sender: message.sender, text: `Received agent message: ${message.sender}\n<agent-message from="${message.sender}" sender_id="${message.senderId}">\n${escapeAsDelta(message.text)}\n</agent-message>` } },
			}));
			let last: string | null = items.at(-1)?.item.id ?? null;
			const typed = (byId.get(id)?.typed ?? []).map((message, index) => {
				const item = { id: `${id}-t${index}`, after_id: last, created_at: message.createdAt, kind: "user_message", author: { user_id: message.userId, name: message.name, actor_id: "actor" }, content: { text: message.text, ...(message.sender === undefined ? {} : { sender: message.sender }) } };
				last = item.id;
				return { type: "item", item };
			});
			const tail = { id: `${id}-tail`, after_id: last, kind: "agent_message", content: {} };
			const attached = worktrees.has(id) ? [{ type: "worktrees", worktrees: (worktrees.get(id) ?? []).map((worktree) => ({ reference: `${worktree}#t=1`, name: "repo" })) }] : [];
			const stream = ok({ type: "ready" }, ...items, ...typed, { type: "item", item: tail }, { type: "live" }, ...attached);
			if (options.take === undefined) return stream;
			for (const line of stream.stdout.split("\n")) if (options.take(line)) return { code: 0, stdout: "", stderr: "" };
			return stream;
		}
		return refuse("unknown_command");
	};
	return { run, calls, byExternal, byId, faults, server, orgs, worktrees };
}
