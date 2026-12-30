/** CF-GOVERNANCE-07 blackboard close-out obligation and CF-GOVERNANCE-08 blackboard todo claim and carry-over. */
import { z } from "zod";
import type { GovernanceBoardCloseout, GovernanceBoardPromotion, GovernanceBoardTodo, GovernanceTodoCarryover } from "../../catalogue/governance.ts";
import { CLOSED_SUBJECT, distil } from "../../../blackboard.ts";
import { operatorSurfaces } from "../../../config.ts";
import { parseScope } from "../../../memory-policy.ts";
import type { MemoryEntry, Surface } from "../../../types.ts";
import { action, creation, feature, writerOf, type Actor, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { after, attempt, events, graphEnded, graphOf, Id, isTerminal, memoryEntries, past, Reason, records, Scope, scopeAllows, sha256, stash } from "./common.ts";

const CLOSEOUT = "CF-GOVERNANCE-07";
const TODO = "CF-GOVERNANCE-08";
const NOTICE_SECONDS = 86_400;
const CLAIM_SECONDS = 3600;
export const TODO_REPORT_ACTION = "governance.board_todo.report";

export interface CloseoutData extends GovernanceBoardCloseout {
	readonly graphId: string;
	readonly registeredAt: string;
	readonly promoter: Surface | null;
	readonly promotions: readonly GovernanceBoardPromotion[];
	readonly hidden: number;
}
export interface TodoData extends GovernanceBoardTodo, Partial<Omit<GovernanceTodoCarryover, "entryId">> {
	readonly graphId: string;
	readonly dropReason?: string;
}

const graphIdOf = (board: string): string => board.slice("graph:".length);
const boardOwner = (context: ServerContext, board: string): Surface | null => {
	const registration = context.deps.config.memoryScope.registry.get(board);
	return registration?.kind === "programme" ? registration.owner : null;
};

/** The board's entries in force, the closed marker aside; hidden ones too, since a terminal graph hides them. */
async function entriesOf(context: ServerContext, board: string, surface: Surface): Promise<MemoryEntry[]> {
	return (await memoryEntries(context, surface, board, { expired: true })).filter((entry) => entry.scope === board && entry.superseded_by === undefined && entry.subject !== CLOSED_SUBJECT);
}

/** Whether the board owner or an operator closed this registration's board outside this feature (`blackboard_close`). */
async function closedByOwner(context: ServerContext, data: CloseoutData): Promise<boolean> {
	// Widened: a stored writer is any string.
	const operators: ReadonlySet<string> = operatorSurfaces(context.deps.config);
	return (await memoryEntries(context, data.owner as Surface, data.board, { expired: true, subjectPrefix: CLOSED_SUBJECT })).some(
		(entry) => entry.scope === data.board && entry.subject === CLOSED_SUBJECT && entry.superseded_by === undefined && (entry.writer === data.owner || operators.has(entry.writer)) && Date.parse(entry.created) >= Date.parse(data.registeredAt),
	);
}

/** Close-outs whose last promotion run did not land, by record key. */
const failed = new Set<string>();
const promoted = stash<GovernanceBoardPromotion[]>();

const Destination = z.strictObject({ destination: Scope });
type Destination = z.infer<typeof Destination>;
const CloseoutInput = z.strictObject({ board: Scope, registeredAt: z.string().max(40) });
type CloseoutInput = z.infer<typeof CloseoutInput>;
const none = z.strictObject({});

const planned = stash<CloseoutData>();
/** `due`/`missed` to `promoting`: the owner or an operator names a destination they may write. */
const promote = (from: "due" | "missed") =>
	action<CloseoutData, Destination>({
		from: [from],
		to: "promoting",
		role: from === "due" ? "surface" : "operator",
		input: Destination,
		async guard(context) {
			const { record, actor, input } = context;
			if (!actor.isOperator && actor.surface !== record.data.owner) return "only the board owner or an operator names a destination";
			const kind = parseScope(input.destination)?.class;
			if (input.destination === record.data.board || (kind !== "repo" && kind !== "agent")) return "the destination is a repo: or agent: memory scope";
			if (!scopeAllows(context, actor.surface, input.destination, "write")) return "no write grant for the destination";
			if (from === "missed" && (await graphEnded(context, record.data.graphId))) return "re-register the graph before recovering a missed board";
			const entries = await entriesOf(context, record.data.board, record.data.owner as Surface);
			const plan = distil(record.data.graphId, record.data.board, entries);
			return planned.put(context, { ...record.data, destination: input.destination, promoter: actor.surface, entriesAtPlan: plan.promotions.map((item) => item.source_id), promotions: [] });
		},
		data: (context) => planned.take(context) ?? context.record.data,
		async effect(context) {
			await attempt(context, CLOSEOUT, context.record.key, ["complete", "reopen"]);
		},
	});

/** Entries that arrived after the plan and would be promoted. */
async function unplanned(context: ServerContext, data: CloseoutData): Promise<string[]> {
	const plan = distil(data.graphId, data.board, await entriesOf(context, data.board, data.owner as Surface));
	return plan.promotions.map((item) => item.source_id).filter((id) => !data.entriesAtPlan.includes(id));
}

const closeout = feature<CloseoutData>({
	id: CLOSEOUT,
	read: "surface",
	create: creation<CloseoutData, CloseoutInput>({
		role: "surface",
		input: CloseoutInput,
		key: (input) => `${input.board}|${input.registeredAt}`,
		async guard(context) {
			const { input } = context;
			if (boardOwner(context, input.board) === null) return "the board is not a registered programme scope";
			const graph = await graphOf(context, graphIdOf(input.board));
			return graph?.created === input.registeredAt ? null : "the programme graph has no such registration";
		},
		data(context) {
			const { board, registeredAt } = context.input;
			return { board, graphId: graphIdOf(board), owner: boardOwner(context, board) ?? "substrate", entriesAtPlan: [], destination: null, registeredAt, promoter: null, promotions: [], hidden: 0 };
		},
		async effect(context) {
			await attempt(context, CLOSEOUT, context.record.key, ["closedOut", "miss", "markDue"]);
		},
	}),
	actions: {
		closedOut: action<CloseoutData, Record<string, never>>({
			from: ["open", "due"],
			to: "closed",
			role: "server",
			input: none,
			async guard(context) {
				return (await closedByOwner(context, context.record.data)) ? null : "the board owner has not closed the board";
			},
			event: "governance.board_closeout.closed",
		}),
		markDue: action<CloseoutData, Record<string, never>>({
			from: ["open"],
			to: "due",
			role: "surface",
			input: none,
			async guard(context) {
				const { record, actor } = context;
				if (!actor.isServer && (actor.isOperator || actor.surface === record.data.owner)) return null;
				const graph = await graphOf(context, record.data.graphId);
				if (graph === null) return "the programme graph cannot be read";
				const open = graph.nodes.filter((node) => !isTerminal(node.state)).length;
				const expires = (graph as { readonly expires_at?: string }).expires_at;
				if (open <= 1 && open < graph.nodes.length) return null;
				return expires !== undefined && past(context, new Date(Date.parse(expires) - NOTICE_SECONDS * 1000).toISOString()) ? null : "the programme is not near its end";
			},
			event: "governance.board_closeout.due",
		}),
		miss: action<CloseoutData, Record<string, never>>({
			from: ["open", "due"],
			to: "missed",
			role: "server",
			input: none,
			async guard(context) {
				const { data } = context.record;
				if (!(await graphEnded(context, data.graphId))) return "the graph is not terminal";
				return (await entriesOf(context, data.board, data.owner as Surface)).length > 0 ? null : "no entry is unpromoted";
			},
			data: async (context) => ({ ...context.record.data, hidden: (await entriesOf(context, context.record.data.board, context.record.data.owner as Surface)).length }),
			event: "governance.board_closeout.missed",
		}),
		promote: promote("due"),
		recover: promote("missed"),
		complete: action<CloseoutData, Record<string, never>>({
			from: ["promoting"],
			to: "closed",
			role: "surface",
			input: none,
			lock: ({ record }) => `closeout|${record.data.board}`,
			async guard(context) {
				const { record, actor } = context;
				const { data } = record;
				const { promoter, destination } = data;
				if (promoter === null || destination === null) return "no destination is named";
				if (!actor.isServer && !actor.isOperator && actor.surface !== data.owner) return "only the board owner or an operator runs the promotion";
				const refuse = (why: string): string => {
					failed.add(record.key);
					return why;
				};
				const plan = distil(data.graphId, data.board, await entriesOf(context, data.board, data.owner as Surface));
				const done: GovernanceBoardPromotion[] = [];
				for (const item of plan.promotions) {
					if (!data.entriesAtPlan.includes(item.source_id)) continue;
					// `verified_persisted` is the server reading the destination entry back.
					const written = await context.deps.substrate.writeMemory(
						{ scope: destination, kind: item.kind as "decision" | "fact" | "warning", text: item.text, writer: promoter, ttl: "permanent", idempotency_key: item.idempotency_key, ...(item.subject === null ? {} : { subject: item.subject }) },
						promoter,
					);
					if (written.outcome !== "accepted" || !written.verified_persisted || written.entry === undefined) return refuse(`a promotion failed: ${written.reason}`);
					done.push({ board: data.board, sourceEntryId: item.source_id, destinationEntryId: written.entry.id, outcome: "promoted" });
				}
				if (done.length !== data.entriesAtPlan.length) return refuse("a planned entry is no longer on the board");
				if ((await unplanned(context, data)).length > 0) return "an entry arrived after the plan";
				const marker = await context.deps.substrate.writeMemory({ scope: data.board, kind: "fact", subject: CLOSED_SUBJECT, text: `closed out to ${destination} by ${promoter}`, writer: promoter, ttl: "graph" }, promoter);
				if (marker.outcome !== "accepted" || !marker.verified_persisted) return refuse(`the closed marker was refused: ${marker.reason}`);
				failed.delete(record.key);
				return promoted.put(context, done);
			},
			data: (context) => ({ ...context.record.data, promotions: promoted.take(context) ?? [] }),
			async effect(context) {
				const { key, data } = context.moved;
				await context.deps.substrate.emit(
					{ surface: data.promoter ?? "substrate", kind: "note", summary: `board ${data.board} promoted`, action: "governance.board_closeout.promoted", payload: { action: "governance.board_closeout.promoted", key, promoted: data.promotions.length }, idempotency_key: `closeout-promoted:${sha256(key)}` },
					{ writer: "server" },
				);
			},
			event: "governance.board_closeout.closed",
		}),
		reopen: action<CloseoutData, Record<string, never>>({
			from: ["promoting"],
			to: "due",
			role: "server",
			input: none,
			async guard(context) {
				const { key, data } = context.record;
				if (failed.has(key)) return null;
				return (await unplanned(context, data)).length > 0 ? null : "nothing failed and nothing arrived";
			},
			event: "governance.board_closeout.due",
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const registration of context.deps.config.memoryScope.registry.values()) {
				if (registration.kind !== "programme") continue;
				const graph = await graphOf(context, graphIdOf(registration.scope));
				if (graph?.created != null) await context.features.create(CLOSEOUT, { board: registration.scope, registeredAt: graph.created });
			}
			for (const record of await records<CloseoutData>(context, CLOSEOUT, ["open", "due", "promoting"])) {
				await attempt(context, CLOSEOUT, record.key, record.state === "open" ? ["closedOut", "miss", "markDue"] : record.state === "due" ? ["closedOut", "miss"] : ["complete", "reopen"]);
			}
		},
	},
});

/** Whether the board's owner, or an operator, is calling. */
const owns = (context: ServerContext, board: string, actor: Actor): boolean => actor.isOperator || boardOwner(context, board) === actor.surface;

async function todoEntry(context: ServerContext, board: string, entryId: string, surface: Surface): Promise<MemoryEntry | null> {
	return (await entriesOf(context, board, surface)).find((entry) => entry.id === entryId && entry.kind === "todo") ?? null;
}

const TodoInput = z.strictObject({ board: Scope, entryId: Id });
type TodoInput = z.infer<typeof TodoInput>;
const Carry = z.strictObject({ destinationGraphId: Id });
type Carry = z.infer<typeof Carry>;
const Drop = z.strictObject({ reason: Reason });
type Drop = z.infer<typeof Drop>;
const todoLock = ({ record }: { record: { key: string } }) => `todo|${record.key}`;
const copied = stash<string>();

const todo = feature<TodoData>({
	id: TODO,
	read: "surface",
	create: creation<TodoData, TodoInput>({
		role: "surface",
		input: TodoInput,
		key: (input) => `${input.board}|${input.entryId}`,
		async guard(context) {
			const { input, actor } = context;
			if (boardOwner(context, input.board) === null) return "the board is not a registered programme scope";
			if (!actor.isServer && !scopeAllows(context, actor.surface, input.board, "write")) return "no write grant for the board";
			return (await todoEntry(context, input.board, input.entryId, actor.surface)) === null ? "no todo in force with that id" : null;
		},
		data: ({ input }) => ({ board: input.board, graphId: graphIdOf(input.board), entryId: input.entryId, claimant: null, claimExpiresAt: null }),
	}),
	actions: {
		claim: action<TodoData, Record<string, never>>({
			from: ["open"],
			to: "claimed",
			role: "surface",
			input: none,
			lock: todoLock,
			async guard(context) {
				const { record, actor } = context;
				if (!scopeAllows(context, actor.surface, record.data.board, "write")) return "no write grant for the board";
				return (await todoEntry(context, record.data.board, record.data.entryId, actor.surface)) === null ? "the todo is no longer in force" : null;
			},
			data: (context) => ({ ...context.record.data, claimant: context.actor.surface, claimExpiresAt: after(context, CLAIM_SECONDS) }),
			event: "governance.board_todo.claimed",
		}),
		release: action<TodoData, Record<string, never>>({
			from: ["claimed"],
			to: "open",
			role: "surface",
			input: none,
			guard(context) {
				const { record, actor } = context;
				if (actor.surface === record.data.claimant) return null;
				return record.data.claimExpiresAt !== null && past(context, record.data.claimExpiresAt) ? null : "only the claimant releases a live claim";
			},
			data: ({ record }) => ({ ...record.data, claimant: null, claimExpiresAt: null }),
			event: "governance.board_todo.released",
		}),
		done: action<TodoData, Record<string, never>>({
			from: ["claimed"],
			to: "done",
			role: "surface",
			input: none,
			async guard(context) {
				const { record, actor } = context;
				const { claimant, claimExpiresAt, board, entryId } = record.data;
				if (actor.surface === claimant) return "a claimant does not confirm its own item";
				if (!owns(context, board, actor) && !scopeAllows(context, actor.surface, board, "write")) return "no write grant for the board";
				if (claimExpiresAt === null || past(context, claimExpiresAt)) return "the claim has lapsed";
				const reports = await events(context, { action: TODO_REPORT_ACTION });
				return reports.some((note) => writerOf(note) === claimant && note.payload["board"] === board && note.payload["entry_id"] === entryId) ? null : "the claimant has not reported completion";
			},
			event: "governance.board_todo.done",
		}),
		carry: action<TodoData, Carry>({
			from: ["open", "claimed"],
			to: "carried",
			role: "surface",
			input: Carry,
			lock: todoLock,
			async guard(context) {
				const { record, actor, input } = context;
				const { board, entryId } = record.data;
				if (!owns(context, board, actor)) return "only the board owner or an operator carries a todo";
				if (record.state === "claimed") {
					const closing = await records<CloseoutData>(context, CLOSEOUT, ["due", "promoting"], `${board}|`);
					if (closing.length === 0) return "a claimed todo is carried only while the board is closing";
				}
				const destination = `graph:${input.destinationGraphId}`;
				if (destination === board || boardOwner(context, destination) === null || (await graphOf(context, input.destinationGraphId)) === null) return "the destination is not a registered programme graph";
				const source = await todoEntry(context, board, entryId, actor.surface);
				if (source === null) return "the todo is no longer in force";
				const posted = await context.deps.substrate.blackboardPost(actor.surface, {
					board: destination,
					kind: "todo",
					subject: `carry:${record.data.graphId}:${entryId}`,
					text: `${source.text.slice(0, 3800)}\n\n[carried from blackboard ${board}, entry ${entryId}]`,
					idempotency_key: `carry:${board}:${entryId}`,
				});
				const id = posted.body["entry_id"];
				if (posted.status !== 200 || typeof id !== "string") return "the copy was not stored";
				return (await todoEntry(context, destination, id, actor.surface)) === null ? "the copy was not read back" : copied.put(context, id);
			},
			data: (context) => ({ ...context.record.data, destinationGraphId: context.input.destinationGraphId, destinationEntryId: copied.take(context) ?? null }),
			event: "governance.board_todo.carried",
		}),
		drop: action<TodoData, Drop>({
			from: ["open"],
			to: "dropped",
			role: "surface",
			input: Drop,
			guard: (context) => (owns(context, context.record.data.board, context.actor) ? null : "only the board owner or an operator drops a todo"),
			data: ({ record, input }) => ({ ...record.data, dropReason: input.reason }),
			event: "governance.board_todo.dropped",
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await records<TodoData>(context, TODO, "claimed")) await context.features.act(TODO, record.key, "release", {});
		},
	},
});

export const boardModules: readonly FeatureModule[] = [closeout, todo];
