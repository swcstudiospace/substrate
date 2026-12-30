/**
 * CF-MEMORY-15: topical trust from verification events. A verdict is a stored `memory.verification` ledger event whose
 * payload names `subject`, `topic` and `passed`, appended by a trusted runner other than the subject.
 */
import { z } from "zod";
import { SURFACES } from "../../../../types.ts";
import type { TrustEvidence } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, trustedRunner, walkLedger, writerOf, type FeatureDeps, type FeatureRecord, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { shortHash } from "./shared.ts";

const ID = "CF-MEMORY-15";
export const TRUST_FLOOR = 0.5;
export const TRUST_CAP = 1.15;
const TRUST_LOW = 0.75;
export const EVIDENCE_MAX_AGE_MS = 90 * 86_400_000;

type TrustData = TrustEvidence & { readonly at: string };

export const VERIFICATION_ACTION = "memory.verification";

const topic = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const aged = (data: TrustData, now: Date): boolean => now.getTime() - Date.parse(data.at) > EVIDENCE_MAX_AGE_MS;

const keyPrefix = (surface: string, about: string): string => `${surface}|${about}|`;

/** Fresh verdicts on one surface and topic. */
async function evidence(context: ServerContext, surface: string, about: string): Promise<FeatureRecord<TrustData>[]> {
	const all = await allRecords<TrustData>(context, ID, { keyPrefix: keyPrefix(surface, about) });
	return all.filter((record) => !aged(record.data, context.deps.now()));
}

/** What a stored verification event says, and who said it, or why it is no verdict. */
async function verdictOf(deps: FeatureDeps, eventId: string): Promise<{ subject: string; topic: string; passed: boolean; verifier: string } | string> {
	for await (const event of walkLedger(deps, { action: VERIFICATION_ACTION })) {
		if (event.id !== eventId) continue;
		const writer = writerOf(event);
		if (!trustedRunner(deps.config, writer)) return "that event was not appended by a trusted runner";
		const { subject, topic: about, passed } = event.payload;
		if (typeof subject !== "string" || typeof about !== "string" || typeof passed !== "boolean") return "that event names no subject, topic and verdict";
		return { subject, topic: about, passed, verifier: writer === "server" || writer === null ? "substrate" : writer };
	}
	return "the ledger holds no verification event with that id";
}

const passRate = (records: readonly FeatureRecord<TrustData>[]): number => records.filter((record) => record.data.passed).length / records.length;

/** Laplace-smoothed pass rate, clamped: no evidence is exactly neutral. */
export function topicFactor(records: readonly FeatureRecord<TrustData>[]): number {
	if (records.length === 0) return 1;
	const passes = records.filter((record) => record.data.passed).length;
	return Math.min(TRUST_CAP, Math.max(TRUST_LOW, 0.5 + (passes + 1) / (records.length + 2)));
}

async function settle(context: ServerContext, surface: string, about: string): Promise<void> {
	const records = await evidence(context, surface, about);
	if (records.length === 0) return;
	const good = passRate(records) >= TRUST_FLOOR;
	for (const record of records) {
		if (good && record.state === "NEUTRAL") await context.features.act(ID, record.key, "trust");
		if (!good && (record.state === "NEUTRAL" || record.state === "TRUSTED")) await context.features.act(ID, record.key, "doubt");
	}
}

export const trustModule = feature<TrustData>({
	id: ID,
	read: "surface",
	create: creation({
		role: "surface",
		input: z.object({ subject: z.enum(SURFACES), topic, eventId: z.string().min(1).max(128) }),
		key: (input) => `${keyPrefix(input.subject, input.topic)}${shortHash(input.eventId)}`,
		guard: async ({ input, actor, deps }) => {
			if (input.subject === actor.surface) return "a surface cannot verify itself";
			const verdict = await verdictOf(deps, input.eventId);
			if (typeof verdict === "string") return verdict;
			if (verdict.subject !== input.subject || verdict.topic !== input.topic) return "the event judges another surface or topic";
			return verdict.verifier === verdict.subject ? "a surface cannot verify itself" : null;
		},
		data: async ({ input, deps }) => {
			const verdict = await verdictOf(deps, input.eventId);
			if (typeof verdict === "string") throw new Error(verdict);
			return { surface: input.subject, topic: input.topic, verifierSurface: verdict.verifier, passed: verdict.passed, eventId: input.eventId, at: deps.now().toISOString() };
		},
		effect: (context) => settle(context, context.record.data.surface, context.record.data.topic),
		event: "memory.trust.evidence",
	}),
	actions: {
		trust: action<TrustData, unknown>({
			from: ["NEUTRAL"],
			to: "TRUSTED",
			role: "server",
			input: z.unknown(),
			guard: async (context) => {
				const records = await evidence(context, context.record.data.surface, context.record.data.topic);
				return records.length > 0 && passRate(records) >= TRUST_FLOOR ? null : "independent verifiers have not passed this surface on this topic";
			},
		}),
		doubt: action<TrustData, unknown>({
			from: ["NEUTRAL", "TRUSTED"],
			to: "DOUBTED",
			role: "server",
			input: z.unknown(),
			guard: async (context) => {
				const records = await evidence(context, context.record.data.surface, context.record.data.topic);
				return records.length > 0 && passRate(records) < TRUST_FLOOR ? null : "the pass rate is not below the floor";
			},
		}),
		expire: action<TrustData, unknown>({
			from: ["TRUSTED"],
			to: "EXPIRED",
			role: "server",
			input: z.unknown(),
			guard: ({ record, deps }) => (aged(record.data, deps.now()) ? null : "the evidence has not aged out"),
		}),
		release: action<TrustData, unknown>({
			from: ["DOUBTED"],
			to: "NEUTRAL",
			role: "server",
			input: z.unknown(),
			guard: ({ record, deps }) => (aged(record.data, deps.now()) ? null : "the evidence has not aged out"),
		}),
		recompute: action<TrustData, unknown>({ from: ["EXPIRED"], to: "NEUTRAL", role: "server", input: z.unknown() }),
	},
	queries: {
		rank: query({
			role: "surface",
			input: z.object({ topic, hits: z.array(z.object({ id: z.string().max(128), surface: z.string().max(64), score: z.number() })).max(100) }),
			run: async (context) => {
				const factors = new Map<string, number>();
				for (const surface of new Set(context.input.hits.map((hit) => hit.surface))) {
					// A store that cannot be read is neutral: no hit is dropped or moved by missing evidence.
					factors.set(surface, await evidence(context, surface, context.input.topic).then(topicFactor, () => 1));
				}
				return context.input.hits
					.map((hit) => {
						const factor = factors.get(hit.surface) ?? 1;
						return { ...hit, score: hit.score * factor, factor };
					})
					.sort((a, b) => b.score - a.score);
			},
		}),
	},
	sweep: {
		everySeconds: 3600,
		run: async (context) => {
			for (const record of await allRecords<TrustData>(context, ID, { state: ["TRUSTED", "DOUBTED", "EXPIRED"] })) {
				if (record.state === "EXPIRED") await context.features.act(ID, record.key, "recompute");
				else if (aged(record.data, context.deps.now())) await context.features.act(ID, record.key, record.state === "TRUSTED" ? "expire" : "release");
			}
		},
	},
});
