/** Shared set-up of the identity tests: configured tokens, a movable clock and the engine harness. */
import { expect } from "bun:test";
import { loadConfig, type SubstrateConfig } from "../../../config.ts";
import { stub } from "../../../test-support.ts";
import type { EventInput, SubstrateEvent } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, FeatureDeps, FeatureId, FeatureRecord, Outcome, ServerContext, TestHarness } from "../../engine/types.ts";
import { createIdentity, type IdentityPorts } from "./index.ts";
import { digestOf } from "./shared.ts";

export const OPERATOR: Actor = { surface: "claude-code", isOperator: true, isServer: false };
export const OPERATOR_B: Actor = { surface: "hermes", isOperator: true, isServer: false };
export const OMP: Actor = { surface: "omp", isOperator: false, isServer: false };
export const CODEX: Actor = { surface: "codex", isOperator: false, isServer: false };

export const TOKENS = {
	operator: "operator-token-0000000000000000",
	operatorB: "operator-token-b-00000000000000",
	omp: "omp-token-one-000000000000000000",
	ompTwo: "omp-token-two-000000000000000000",
	codex: "codex-token-00000000000000000000",
	guest: "guest-token-one-0000000000000000",
	guestNew: "guest-token-two-0000000000000000",
} as const;
export const digest = (name: keyof typeof TOKENS): string => digestOf(TOKENS[name]);

export interface World {
	readonly h: TestHarness;
	readonly identity: ReturnType<typeof createIdentity>;
	/** What a server door hands a gate. */
	readonly context: ServerContext;
	readonly config: SubstrateConfig;
	/** Events gates and tests appended themselves. */
	readonly appended: EventInput[];
	readonly ledger: SubstrateEvent[];
	now(): Date;
	advance(ms: number): void;
	/** Every event action seen, from the engine and the gates. */
	actions(): string[];
}

export function world(ports: IdentityPorts = {}, overrides: Partial<SubstrateConfig> = {}): World {
	let clock = Date.parse("2026-03-02T10:00:00.000Z");
	const now = () => new Date(clock);
	const config: SubstrateConfig = {
		...loadConfig({}),
		dataplane: { enabled: true, surfaces: null, runners: new Set() },
		tokens: new Map([
			[TOKENS.operator, "claude-code"],
			[TOKENS.operatorB, "hermes"],
			[TOKENS.omp, "omp"],
			[TOKENS.ompTwo, "omp"],
			[TOKENS.codex, "codex"],
			[TOKENS.guest, "guest-01"],
			[TOKENS.guestNew, "guest-01"],
		]),
		operatorTokens: new Set([TOKENS.operator, TOKENS.operatorB]),
		allowAnonymous: true,
		...overrides,
	};
	const identity = createIdentity(ports);
	const appended: EventInput[] = [];
	const ledger: SubstrateEvent[] = [];
	const substrate = stub<FeatureDeps["substrate"]>({
		emit: async (input: EventInput) => {
			appended.push(input);
			return { stored: true };
		},
	});
	const h = testHarness(identity.modules, { now, config, ledger, substrate });
	const context: ServerContext = { features: h.features, lock: h.lock, deps: { substrate, config, sql: null, ledger: async () => ledger, now } };
	return {
		h,
		identity,
		context,
		config,
		appended,
		ledger,
		now,
		advance: (ms) => {
			clock += ms;
		},
		actions: () => [...h.emitted, ...appended].flatMap((event) => (event.action === undefined ? [] : [event.action])),
	};
}

export function ok<D = Record<string, unknown>>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

export async function read<D = Record<string, unknown>>(w: World, feature: FeatureId, key: string): Promise<FeatureRecord<D>> {
	const record = await w.h.features.get<D>(feature, key);
	if (record === null) throw new Error(`no record ${key}`);
	return record;
}

export function refused(outcome: { readonly ok: boolean }): void {
	expect(outcome.ok).toBe(false);
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
