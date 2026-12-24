/** A stand-in for the Delta app at the runner seam, with the shapes `delta` 0.33.0 prints. Shared by the room and huddle tests. */
import type { DeltaRunner, DeltaRunOptions } from "./delta-rooms.ts";

export interface Call {
	args: string[];
	stdin: string | undefined;
}

interface FakeThread {
	id: string;
	next: number;
	turn: { sequence: number; status: string } | null;
	delivered: Array<{ sender: string; senderId: string; text: string }>;
	name: string;
	/** Lose the first item of the history. */
	hole?: boolean;
	/** Give the second item no predecessor. */
	orphan?: boolean;
}

/** What Delta 0.33.0 does to a message before framing it. */
const escapeAsDelta = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** A stand-in for the Delta app: threads keyed by producer id, a sequence per producer, and sends refused outside a turn. */
export function fakeDelta() {
	const calls: Call[] = [];
	const byExternal = new Map<string, FakeThread>();
	const byId = new Map<string, FakeThread>();
	const faults: { send: boolean } = { send: false };
	const ok = (...lines: unknown[]) => ({ code: 0, stdout: `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, stderr: "delta: progress\n" });
	const refuse = (code: string) => ({ code: 1, stdout: JSON.stringify({ error: { code, message: `refused: ${code}` } }, null, 2), stderr: "" });
	const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1] ?? "";
	const run: DeltaRunner = async (args, options: DeltaRunOptions) => {
		calls.push({ args: [...args], stdin: options.stdin });
		const [, verb, id = ""] = args;
		if (verb === "create") {
			const external = flag(args, "--external-id");
			let thread = byExternal.get(external);
			if (thread === undefined) {
				// The real CLI refuses --title beside a producer binding.
				if (args.includes("--title")) return refuse("invalid_invocation");
				const name = args.includes("--name") ? flag(args, "--name") : "room";
				thread = { id: `th-${byExternal.size + 1}`, next: 1, turn: null, delivered: [], name };
				byExternal.set(external, thread);
				byId.set(thread.id, thread);
			}
			return ok({ operation: "created", thread_id: thread.id });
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
			return ok({ operation: "sent", thread_id: id, message_id: `m-${to.delivered.length}`, wake: { status: "not_answering" } });
		}
		if (verb === "watch") {
			const holed = byId.get(id)?.hole === true;
			const items = (byId.get(id)?.delivered ?? []).slice(holed ? 1 : 0).map((message, index) => ({
				type: "item",
				item: { id: `${id}-i${index + (holed ? 1 : 0)}`, after_id: index + (holed ? 1 : 0) === 0 || (byId.get(id)?.orphan === true && index === 1) ? null : `${id}-i${index + (holed ? 1 : 0) - 1}`, created_at: 1_800_000_000_000 + index, kind: "cross_agent_message", content: { sender: message.sender, text: `Received agent message: ${message.sender}\n<agent-message from="${message.sender}" sender_id="${message.senderId}">\n${escapeAsDelta(message.text)}\n</agent-message>` } },
			}));
			const tail = { id: `${id}-tail`, after_id: items.at(-1)?.item.id ?? null, kind: "agent_message", content: {} };
			const stream = ok({ type: "ready" }, ...items, { type: "item", item: tail }, { type: "live" });
			if (options.take === undefined) return stream;
			for (const line of stream.stdout.split("\n")) if (options.take(line)) return { code: 0, stdout: "", stderr: "" };
			return stream;
		}
		return refuse("unknown_command");
	};
	return { run, calls, byExternal, byId, faults };
}
