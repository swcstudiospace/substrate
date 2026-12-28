/**
 * The Delta CLI runner the rooms client should be built over: it answers thread creation from the registry (CF-THREADS-01), refuses sends
 * into an exposed room (CF-THREADS-12) and leaves removed people out of invitations (CF-THREADS-11). A send or an invitation that cannot
 * be checked because the registry does not answer is not made.
 */
import { DELTA_ROOM_SOURCE, type DeltaRunner, type DeltaRunOptions, type DeltaRunResult, INVITE_RETRY_MS } from "../../../../delta-rooms.ts";
import { type ServerContext, walkRecords } from "../../../engine/types.ts";
import { audienceRefusal } from "./audience.ts";
import { BINDINGS, type BindingData, bindingKey, parseExternalId } from "./bindings.ts";
import { MEMBERSHIP, type MembershipData, membershipKey } from "./membership.ts";

export type Schedule = (ms: number, work: () => void) => void;

const later: Schedule = (ms, work) => {
	setTimeout(work, ms).unref();
};
const INVITE_BACKOFF_MAX_MS = 60 * 60_000;

const answer = (stdout: unknown, code = 0): DeltaRunResult => ({ code, stdout: JSON.stringify(stdout), stderr: "" });
const flag = (args: readonly string[], name: string): string | null => args[args.indexOf(name) + 1] ?? null;

function lines(stdout: string): Array<Record<string, unknown>> {
	return stdout.split("\n").flatMap((line) => {
		try {
			const value: unknown = JSON.parse(line);
			return typeof value === "object" && value !== null ? [value as Record<string, unknown>] : [];
		} catch {
			return [];
		}
	});
}

export function threadsRunner(run: DeltaRunner, context: ServerContext, schedule: Schedule = later): DeltaRunner {
	const { features } = context;
	/** Per thread, failed invitations in a row. */
	const failures = new Map<string, number>();
	/** Per thread, when an invitation may next be tried. */
	const retryAt = new Map<string, number>();
	/** The task of each thread: every thread the rooms client uses passes through `create` first. */
	const graphs = new Map<string, string>();

	/** The task a thread belongs to, or null when it is no task's thread. Throws when the registry cannot be read. */
	const graphOfThread = async (thread: string): Promise<string | null> => {
		const known = graphs.get(thread);
		if (known !== undefined) return known;
		for await (const record of walkRecords<BindingData>(context, BINDINGS, { state: "bound" })) {
			const { externalId, room, inbox, graphId } = record.data;
			if ((externalId.startsWith("agent:") ? inbox : room) !== thread) continue;
			graphs.set(thread, graphId);
			return graphId;
		}
		return null;
	};

	const create = async (args: readonly string[], options: DeltaRunOptions): Promise<DeltaRunResult> => {
		const externalId = flag(args, "--external-id");
		const named = externalId === null ? null : parseExternalId(externalId);
		if (externalId === null || named === null || flag(args, "--source") !== DELTA_ROOM_SOURCE) return run(args, options);
		const key = bindingKey(externalId);
		const stored = await features.get<BindingData>(BINDINGS, key).catch(() => null);
		const inbox = named.surface !== null;
		if (stored?.state === "bound") {
			const thread = inbox ? stored.data.inbox : stored.data.room;
			graphs.set(thread, named.graphId);
			return answer({ thread_id: thread });
		}
		if (stored?.state === "orphaned") await features.act(BINDINGS, key, "reopen");
		const result = await run(args, options);
		const id = lines(result.stdout).map((line) => line["thread_id"]).find((value): value is string => typeof value === "string" && value !== "");
		if (result.code === 0 && id !== undefined) {
			graphs.set(id, named.graphId);
			// Best effort: a registry that cannot be written never fails a room call; the binding is stored at a later use.
			try {
				const surface = named.surface ?? context.deps.config.deltaRooms.surfaces[0];
				const made = await features.create(BINDINGS, { graph_id: named.graphId, inbox, surface, defer: true });
				if (made.ok) await features.act(BINDINGS, key, "bind", { thread_id: id });
			} catch {
				process.stderr.write("[substrate] thread registry: a binding was not stored\n");
			}
		}
		return result;
	};

	const send = async (args: readonly string[], options: DeltaRunOptions): Promise<DeltaRunResult> => {
		const target = args[2];
		let refused: string | null;
		try {
			const graphId = target === undefined ? null : await graphOfThread(target);
			refused = graphId === null ? null : await audienceRefusal(context, graphId);
		} catch {
			refused = "audience-unknown: the thread registry could not be read, so it is treated as narrowed";
		}
		return refused === null ? run(args, options) : answer({ error: { code: "audience-exposed", message: refused } }, 1);
	};

	const invite = async (args: readonly string[], options: DeltaRunOptions): Promise<DeltaRunResult> => {
		const [, , thread, ...emails] = args;
		if (thread === undefined || context.deps.now().getTime() < (retryAt.get(thread) ?? 0)) return answer({ results: [] });
		const gone = new Set<string>();
		try {
			for await (const record of walkRecords<MembershipData>(context, MEMBERSHIP, { state: ["drifted", "removed"] })) gone.add(record.data.invitee);
		} catch {
			// Who was removed is unknown: nobody is invited, and the rooms client tries again at a later use.
			return { code: 1, stdout: "", stderr: "the membership registry could not be read" };
		}
		const wanted: string[] = [];
		for (const email of emails) {
			if (gone.has(email)) continue;
			const made = await features.create(MEMBERSHIP, { room: thread, invitee: email });
			const stored = await features.get(MEMBERSHIP, membershipKey(thread, email));
			if (made.ok && stored?.state === "pending") wanted.push(email);
		}
		if (wanted.length === 0) return answer({ results: [] });
		const command = ["thread", "invite", thread, ...wanted];
		const result = await run(command, options);
		let failed = result.code !== 0;
		for (const entry of lines(result.stdout).flatMap((line): unknown[] => (Array.isArray(line["results"]) ? line["results"] : []))) {
			const { email, status, reason } = entry as { email?: unknown; status?: unknown; reason?: unknown };
			const joined = status === "invited" ? "invited" : reason === "already_member" ? "already_member" : null;
			if (typeof email !== "string" || joined === null) failed = true;
			else await features.act(MEMBERSHIP, membershipKey(thread, email), "join", { status: joined });
		}
		if (!failed) {
			failures.delete(thread);
			retryAt.delete(thread);
			return result;
		}
		const count = (failures.get(thread) ?? 0) + 1;
		failures.set(thread, count);
		const delay = Math.min(INVITE_BACKOFF_MAX_MS, INVITE_RETRY_MS * 2 ** (count - 1));
		retryAt.set(thread, context.deps.now().getTime() + delay);
		schedule(delay, () => {
			retryAt.delete(thread);
			void invite(args, options).catch(() => undefined);
		});
		return result;
	};

	return (args, options) => {
		if (args[0] !== "thread") return run(args, options);
		if (args[1] === "create") return create(args, options);
		if (args[1] === "send") return send(args, options);
		return args[1] === "invite" ? invite(args, options) : run(args, options);
	};
}
