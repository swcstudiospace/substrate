/** Shared by the core feature tests: actors, a clock, ledger events and a git repository answered from memory. */
import type { GitRunner } from "../../../planning/checkout.ts";
import type { SubstrateConfig } from "../../../config.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { EventKind, GraphView, SubstrateEvent, Surface } from "../../../types.ts";
import { WRITER_FIELD, type Actor, type Writer } from "../../engine/types.ts";

export const actor = (surface: Surface, isOperator = false): Actor => ({ surface, isOperator, isServer: false });
export const omp = actor("omp");
export const codex = actor("codex");
export const claude = actor("claude-code");
export const operator = actor("cursor", true);

export const START = Date.parse("2026-01-10T00:00:00.000Z");

export function clock() {
	let ms = START;
	return {
		now: () => new Date(ms),
		advance: (seconds: number) => {
			ms += seconds * 1000;
		},
		at: (seconds: number) => new Date(START + seconds * 1000).toISOString(),
	};
}

let sequence = 0;

/** A stored event, stamped as the server stamps a client's: `writer` defaults to the event's surface; null leaves it unstamped. */
export function ledgerEvent(fields: { surface?: Surface; writer?: Writer | null; session_id?: string; graph_id?: string; kind?: EventKind; payload?: Record<string, unknown>; ts?: string }): SubstrateEvent {
	sequence += 1;
	const writer = fields.writer === undefined ? (fields.surface ?? "omp") : fields.writer;
	const payload: Record<string, unknown> = { ...fields.payload, ...(writer === null ? {} : { [WRITER_FIELD]: writer }) };
	return {
		id: `evt-${sequence}`,
		ts: fields.ts ?? new Date(START - 60_000 + sequence).toISOString(),
		surface: fields.surface ?? "omp",
		session_id: fields.session_id ?? null,
		graph_id: fields.graph_id ?? null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: fields.kind ?? "note",
		summary: "test event",
		payload,
		...(typeof payload["action"] === "string" ? { action: payload["action"] } : {}),
		hash: "0".repeat(64),
		prev: null,
	};
}

/** A graph registry holding one graph, whatever its id: who registered it and its nodes' claims and states. */
export function registry(surface: Surface, nodes: readonly Partial<GraphView["nodes"][number]>[] = []): Partial<Substrate> {
	const full = nodes.map((node) => ({ claimed_by: null, claim_session: null, state: "started", ...node }));
	return stub<Substrate>({ getGraph: async () => ({ surface, nodes: full }) });
}

export function transition(runId: string, node: string, seq: number, to: string, phase = "execute"): SubstrateEvent {
	return ledgerEvent({
		graph_id: runId,
		payload: { action: "loop.transition", graph_id: runId, node_id: node, phase, seq, from_state: "planned", to_state: to, actor: "driver", idempotency_key: `${runId}-${node}-${seq}`, evidence_refs: [], wall_ts: new Date(START + seq).toISOString() },
	});
}

export const sha = (digit: string): string => digit.repeat(40);

export interface FakeRepo {
	head: string;
	files: Record<string, string>;
	/** Submodule pins by commit. */
	pins: Record<string, Record<string, string>>;
	branches: Record<string, string>;
	/** Commits reachable from the head, and each commit's first parent. */
	ancestors: Set<string>;
	parents: Record<string, string>;
}

export function fakeRepo(repo = "acme/app"): { state: FakeRepo; run: GitRunner; config: Partial<SubstrateConfig> } {
	const state: FakeRepo = { head: sha("a"), files: {}, pins: {}, branches: {}, ancestors: new Set(), parents: {} };
	const ok = (stdout = "") => ({ kind: "exit" as const, code: 0, stdout });
	const no = (code = 1) => ({ kind: "exit" as const, code, stdout: "" });
	const run: GitRunner = async (_root, args) => {
		const last = args.at(-1) ?? "";
		switch (args[0]) {
			case "config":
				return ok(`git@example.invalid:${repo}.git\n`);
			case "rev-parse": {
				if (args[1] === "--abbrev-ref") return ok("origin/main\n");
				if (last.startsWith("refs/remotes/origin/")) {
					const found = state.branches[last.slice("refs/remotes/origin/".length).replace("^{commit}", "")];
					return found === undefined ? no() : ok(found);
				}
				if (last.endsWith("^1")) {
					const parent = state.parents[last.slice(0, -2)];
					return parent === undefined ? no() : ok(parent);
				}
				return ok(state.head);
			}
			case "show": {
				const content = state.files[last.slice(last.indexOf(":") + 1)];
				return content === undefined ? no(128) : ok(content);
			}
			case "cat-file":
				return last.endsWith("^{commit}") || state.files[last.slice(last.indexOf(":") + 1)] !== undefined ? ok() : no(128);
			case "ls-tree": {
				if (args.includes("--name-only")) return ok(Object.keys(state.files).filter((path) => path.startsWith(last)).join("\n"));
				const pins = state.pins[last] ?? state.pins[state.head] ?? {};
				return ok(
					Object.entries(pins)
						.map(([path, commit]) => `160000 commit ${commit}\t${path}`)
						.join("\n"),
				);
			}
			case "log":
				return ok("2026-01-09T00:00:00+00:00\n");
			case "merge-tree":
				return ok();
			case "merge-base":
				return state.ancestors.has(args[2] ?? "") ? ok() : no();
			default:
				return no(128);
		}
	};
	const config = { planning: { ok: true, settings: { enabled: true, checkouts: [{ root: "/work/app", key: "wt-app" }], presenceTtlS: 90, maxFiles: 500, maxBytes: 262_144, scanIntervalMs: 15_000 } } } satisfies Partial<SubstrateConfig>;
	return { state, run, config };
}
