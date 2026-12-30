import { expect } from "bun:test";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { WRITER_FIELD, type Actor, type FeatureId, type FeatureRecord, type Outcome, type TestHarness } from "../../engine/types.ts";
import { REALM_MODULES } from "./index.ts";
import { confinementSchema, policyDigestOf } from "./policy-epochs.ts";

export const daemon: Actor = { surface: "omp", isOperator: false, isServer: false };
export const reviewer: Actor = { surface: "claude-code", isOperator: false, isServer: false };
/** The artefact scanner: the only surface the rig lists as a data plane runner. */
export const scanner: Actor = { surface: "codex", isOperator: false, isServer: false };
export const operator: Actor = { surface: "claude-code", isOperator: true, isServer: false };

export const digest = (c: string): string => c.repeat(64);

export interface Rig {
	readonly h: TestHarness;
	/** Moves the clock forward. */
	tick(seconds: number): void;
	/** Stores a daemon observation and delivers it to the observers. `writer` null is an event the server did not stamp. */
	note(sessionId: string, action: string, payload?: Record<string, unknown>, surface?: Surface, writer?: Surface | null): Promise<void>;
	/** Appends a stored event of another kind. */
	event(kind: SubstrateEvent["kind"], sessionId: string, surface?: Surface): Promise<void>;
}

export function rig(): Rig {
	let now = Date.parse("2026-01-01T00:00:00.000Z");
	let next = 0;
	const h = testHarness(REALM_MODULES, {
		now: () => new Date(now),
		config: { dataplane: { enabled: true, surfaces: null, runners: new Set([scanner.surface]) } },
	});
	async function store(kind: SubstrateEvent["kind"], sessionId: string, surface: Surface, payload: Record<string, unknown>): Promise<void> {
		now += 1;
		next += 1;
		await h.observe({
			id: `seed-${String(next)}`,
			ts: new Date(now).toISOString(),
			surface,
			session_id: sessionId,
			graph_id: null,
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: null,
			branch: null,
			actor: "agent",
			kind,
			summary: kind,
			payload,
			hash: digest("0"),
			prev: null,
		});
	}
	return {
		h,
		tick: (seconds) => {
			now += seconds * 1000;
		},
		note: (sessionId, action, payload = {}, surface = daemon.surface, writer = surface) =>
			store("note", sessionId, surface, { ...payload, action, ...(writer === null ? {} : { [WRITER_FIELD]: writer }) }),
		event: (kind, sessionId, surface = daemon.surface) => store(kind, sessionId, surface, { [WRITER_FIELD]: surface }),
	};
}

export function record<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

export async function create<D = unknown>(r: Rig, feature: FeatureId, input: unknown, actor: Actor = daemon): Promise<FeatureRecord<D>> {
	return record(await r.h.create<D>(actor, feature, input));
}

export async function move<D = unknown>(r: Rig, actor: Actor, feature: FeatureId, key: string, action: string, input: unknown = {}): Promise<FeatureRecord<D>> {
	return record(await r.h.act<D>(actor, feature, key, action, input));
}

export async function stateOf(r: Rig, feature: FeatureId, key: string): Promise<string | undefined> {
	return (await r.h.features.get(feature, key))?.state;
}

export function refused(outcome: Outcome<unknown>, pattern?: RegExp): void {
	expect(outcome.ok).toBe(false);
	if (!outcome.ok && pattern !== undefined) expect(outcome.error).toMatch(pattern);
}

/** Proposes, approves and activates a policy epoch that binds no session, the way an operator declares ceilings. */
export async function activate(r: Rig, partial: Record<string, unknown>, epoch = 1): Promise<void> {
	const confinement = confinementSchema.parse(partial);
	const made = await create(r, "CF-REALM-03", { epoch, policyDigest: policyDigestOf(confinement), confinement, sessions: [] }, operator);
	await move(r, operator, "CF-REALM-03", made.key, "approve");
	await r.h.sweep();
	await r.h.sweep();
	expect(await stateOf(r, "CF-REALM-03", made.key)).toBe("active");
}
