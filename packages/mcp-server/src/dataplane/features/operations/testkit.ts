/** Shared by the operations tests: actors, a clock, believable host reports and the client's view of the harness. */
import type { Plane } from "../../../../../cli/src/operations-host.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, FeatureId, TestHarness, TestHarnessOptions } from "../../engine/types.ts";
import { operationsModules, type OperationsPorts } from "./index.ts";

export const START = Date.parse("2026-01-10T00:00:00.000Z");
export const host: Actor = { surface: "substrate", isOperator: false, isServer: false };
export const agent: Actor = { surface: "omp", isOperator: false, isServer: false };
export const operator: Actor = { surface: "cursor", isOperator: true, isServer: false };
export const commit = (digit: string): string => digit.repeat(40);
export const digest = (digit: string): string => digit.repeat(64);

export function setup(options: Omit<TestHarnessOptions, "ledger" | "now" | "substrate"> & { substrate?: Record<string, unknown>; ports?: Partial<OperationsPorts> } = {}) {
	let ms = START;
	const ledger: SubstrateEvent[] = [];
	const warnings: string[] = [];
	let sequence = 0;
	const { substrate, ports, ...rest } = options;
	const harness: TestHarness = testHarness(operationsModules({ sleep: async () => undefined, ...ports }), {
		...rest,
		now: () => new Date(ms),
		ledger,
		substrate: stub<Substrate>({
			emit: async (input: { summary: string }) => {
				warnings.push(input.summary);
				return { stored: true };
			},
			health: async () => ({ index: true, eventsWritable: true, planes: {} }),
			...substrate,
		}),
	});
	/** A stored report with the writer the server would have stamped. */
	const event = (action: string, payload: Record<string, unknown> = {}, writer: Surface | "server" = "substrate"): SubstrateEvent => {
		sequence += 1;
		const stored: SubstrateEvent = {
			id: `evt-${sequence}`,
			ts: new Date(ms).toISOString(),
			surface: writer === "server" ? "substrate" : writer,
			session_id: null,
			graph_id: null,
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: null,
			branch: null,
			actor: "agent",
			kind: "note",
			summary: action,
			payload: { ...payload, action, substrate_writer: writer },
			action,
			hash: "0".repeat(64),
			prev: null,
		};
		ledger.push(stored);
		return stored;
	};
	const deliver = async (action: string, payload: Record<string, unknown>, writer?: Surface | "server"): Promise<SubstrateEvent> => {
		const stored = event(action, payload, writer);
		await harness.observe(stored);
		return stored;
	};
	const plane: Plane = {
		act: async (feature, action, key, input) => ({ ...(action === "create" ? await harness.create(host, feature as FeatureId, input) : await harness.act(host, feature as FeatureId, key ?? "", action, input)) }),
		async query(feature, name, input) {
			const outcome = await harness.query(host, feature as FeatureId, name, input);
			return outcome.ok ? outcome.result : null;
		},
		report: async (action, payload) => {
			await deliver(action, payload);
			return true;
		},
	};
	return {
		harness,
		plane,
		ledger,
		warnings,
		event,
		deliver,
		now: () => new Date(ms),
		at: (seconds = 0) => new Date(ms + seconds * 1000).toISOString(),
		advance: (seconds: number) => {
			ms += seconds * 1000;
		},
		record: async <D = Record<string, unknown>>(feature: FeatureId, key: string) => {
			const found = await harness.features.get<D>(feature, key);
			if (found === null) throw new Error(`no record ${feature} ${key}`);
			return found;
		},
	};
}
