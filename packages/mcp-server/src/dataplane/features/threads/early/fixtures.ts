/** Shared test fixtures: an in-memory ledger, a fake Delta CLI and configuration. */
import { type DeltaRunner, parseDeltaRoomsConfig } from "../../../../delta-rooms.ts";
import { HuddleRunner } from "../../../../huddle-run.ts";
import { huddleSession } from "../../../../huddle.ts";
import type { MemoryScopeGrantRecord, MemoryScopeRegistration } from "../../../../memory-scope.ts";
import { ROOM_MESSAGE_ACTION, roomRecordSession } from "../../../../room-record.ts";
import type { Substrate } from "../../../../service.ts";
import type { SubstrateEvent, Surface } from "../../../../types.ts";
import type { Actor } from "../../../engine/types.ts";

export const GRAPH = "ut-test-0123abcd";
export const omp: Actor = { surface: "omp", isOperator: false, isServer: false };
export const codex: Actor = { surface: "codex", isOperator: false, isServer: false };
export const cursor: Actor = { surface: "cursor", isOperator: false, isServer: false };
export const operator: Actor = { surface: "claude-code", isOperator: true, isServer: false };

export function testClock(start = "2026-06-01T00:00:00.000Z") {
	let at = Date.parse(start);
	return {
		now: () => new Date(at),
		advance: (ms: number) => {
			at += ms;
		},
	};
}

export function testConfig(env: Record<string, string> = {}) {
	const registry = new Map<string, MemoryScopeRegistration>();
	const grants: MemoryScopeGrantRecord[] = [];
	return { memoryScope: { registry, grants }, deltaRooms: parseDeltaRoomsConfig({ SUBSTRATE_DELTA_SURFACES: "omp,codex,cursor", ...env }) };
}

let sequence = 0;

export function ledgerNote(session: string, payload: Record<string, unknown>, graphId = GRAPH): SubstrateEvent {
	sequence += 1;
	return {
		id: `evt-${sequence}`,
		ts: new Date(Date.parse("2026-06-01T00:00:00.000Z") + sequence).toISOString(),
		surface: "substrate",
		session_id: session,
		graph_id: graphId,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: "note",
		summary: "test note",
		payload: { ...payload, substrate_writer: "server" },
		hash: "0".repeat(64),
		prev: null,
	};
}

export const delivered = (threadId: string, messageId: string, from = "codex"): SubstrateEvent =>
	ledgerNote(roomRecordSession(threadId), { action: ROOM_MESSAGE_ACTION, thread_id: threadId, message_id: messageId, from, sent_at: null });

/** The real huddle runner over an array ledger (newest first), as the service wires it. */
export function huddleService(ledger: SubstrateEvent[], now: () => Date) {
	let ids = 0;
	const sent: string[] = [];
	const runner = new HuddleRunner(
		{
			notes: async (graphId) => ledger.filter((event) => event.session_id === huddleSession(graphId)),
			note: async (graphId, _summary, payload) => {
				const event = ledgerNote(huddleSession(graphId), payload, graphId);
				ledger.unshift(event);
				return event.id;
			},
			post: async (_graphId, _from, _to, words) => {
				sent.push(words);
				return { status: 200, body: { ok: true } };
			},
			thread: async () => "th-room",
			remember: async () => "kept",
		},
		() => now().getTime(),
		() => {
			ids += 1;
			return `hd-${ids}`;
		},
	);
	const substrate = {
		huddleOpen: (surface: Surface | null, input: { graph_id?: unknown; question?: unknown; surfaces?: unknown }) =>
			runner.open({ graphId: String(input.graph_id), surface: surface ?? "substrate", question: String(input.question), participants: input.surfaces as string[], minutes: 30, turns: 2 }),
		huddleSay: (surface: Surface | null, input: { graph_id?: unknown; huddle_id?: unknown; text?: unknown }) =>
			runner.say({ graphId: String(input.graph_id), surface: surface ?? "substrate", huddleId: String(input.huddle_id), words: String(input.text) }),
		huddleClose: (surface: Surface | null, input: { graph_id?: unknown; huddle_id?: unknown; summary?: unknown }) =>
			runner.close({ graphId: String(input.graph_id), surface: surface ?? "substrate", huddleId: String(input.huddle_id), summary: String(input.summary) }),
	} satisfies Partial<Substrate>;
	const open = async (surface: Surface = "omp", participants: readonly string[] = ["codex", "cursor"], turns = 2): Promise<string> => {
		const reply = await runner.open({ graphId: GRAPH, surface, question: "which way?", participants, minutes: 30, turns });
		return String(reply.body["huddle_id"]);
	};
	return { runner, substrate, sent, open };
}

/** A Delta CLI that creates threads by external id and records every command. */
export function fakeDelta() {
	const commands: string[][] = [];
	const threads = new Map<string, string>();
	const run: DeltaRunner = async (args, options) => {
		commands.push([...args]);
		const reply = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
		if (args[1] === "create") {
			const external = args[args.indexOf("--external-id") + 1] ?? "";
			const id = threads.get(external) ?? `th-${threads.size + 1}`;
			threads.set(external, id);
			return reply({ thread_id: id });
		}
		if (args[1] === "watch") {
			// A replayed, empty thread: the listing is complete at once.
			options.take?.(JSON.stringify({ type: "live" }));
			return reply({});
		}
		if (args[1] === "invite") return reply({ results: args.slice(3).map((email) => ({ email, status: "invited" })) });
		return reply({});
	};
	const count = (verb: string) => commands.filter((args) => args[1] === verb).length;
	return { run, commands, count };
}
