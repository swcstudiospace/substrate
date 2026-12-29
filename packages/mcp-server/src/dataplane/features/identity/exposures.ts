/** CF-IDENTITY-14: a detected secret becomes an incident someone owns until the credential is dead. The secret is never stored. */
import { z } from "zod";
import { redact, REDACTED, redactKnown } from "../../../redact.ts";
import { SURFACES } from "../../../types.ts";
import type { IdentityCredentialExposure, IdentityExposureResolution } from "../../catalogue/identity.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { configuredOperator, DIGEST, digestOf, message, NO_INPUT, note, ownOrOperator, SHORT } from "./shared.ts";

export const EXPOSURE = "CF-IDENTITY-14";
/** Shorter configured values are not matched: they would scrub ordinary text. */
const MIN_TOKEN = 8;

interface Incident {
	readonly kind: "incident";
	readonly writer: string;
	readonly rules: readonly string[];
	readonly spanDigest: string;
	readonly sourceEventId: string;
	readonly detectedBy: IdentityCredentialExposure["detectedBy"];
	readonly credentialDigest?: string | undefined;
	readonly linked?: { readonly feature: "CF-IDENTITY-02" | "CF-IDENTITY-03"; readonly key: string };
	readonly resolution?: Pick<IdentityExposureResolution, "action" | "evidence" | "resolvedBy">;
}
interface Sighting {
	readonly kind: "sighting";
	readonly incident: string;
	readonly writer: string;
	readonly sourceEventId: string;
}
type Data = Incident | Sighting;

const INCIDENT = z.object({
	kind: z.literal("incident"),
	writer: SHORT,
	rules: z.array(SHORT).min(1).max(10),
	spanDigest: DIGEST,
	sourceEventId: SHORT,
	detectedBy: z.enum(["event-gate", "memory-quarantine", "known-token"]),
	credentialDigest: DIGEST.optional(),
});
const INPUT = z.discriminatedUnion("kind", [INCIDENT, z.object({ kind: z.literal("sighting"), incident: SHORT, writer: SHORT, sourceEventId: SHORT })]);
const LINK = z.object({ revocationKey: SHORT.optional(), rotationKey: SHORT.optional() });
const EVIDENCE = z.object({ evidence: z.string().min(1).max(500) });

const incidentKey = (writer: string, rules: readonly string[], spanDigest: string): string => `exp:${digestOf(`${writer}|${[...rules].sort().join("+")}|${spanDigest}`)}`;

export interface Detection {
	readonly writer: string;
	readonly rules: readonly string[];
	/** The matched text; only its digest leaves this call. */
	readonly span: string;
	readonly sourceEventId: string;
	readonly detectedBy: IdentityCredentialExposure["detectedBy"];
}

/**
 * The parts of a text the redactor replaced, so one secret names one incident whatever text surrounds it. The whole
 * text when they cannot be told apart.
 */
function secretOf(text: string): string {
	const kept = redact(text).split(REDACTED);
	const head = kept[0] ?? "";
	if (kept.length < 2 || !text.startsWith(head)) return text;
	const spans = new Set<string>();
	let at = head.length;
	for (let index = 1; index < kept.length; index += 1) {
		const next = kept[index] ?? "";
		let end = next === "" ? -1 : text.indexOf(next, at);
		if (index === kept.length - 1) end = text.endsWith(next) ? text.length - next.length : -1;
		if (end < at) return text;
		spans.add(text.slice(at, end));
		at = end + next.length;
	}
	return [...spans].sort().join("\n");
}

export class Exposures {
	/** Detections whose incident could not be stored. The redaction or refusal still applied. */
	missed = 0;

	async report(context: ServerContext, found: Detection, credentialDigest?: string): Promise<string | null> {
		try {
			const spanDigest = digestOf(found.detectedBy === "known-token" ? found.span : secretOf(found.span));
			const made = await context.features.create(EXPOSURE, {
				kind: "incident",
				writer: found.writer,
				rules: [...found.rules].sort(),
				spanDigest,
				sourceEventId: found.sourceEventId,
				detectedBy: found.detectedBy,
				...(credentialDigest === undefined ? {} : { credentialDigest }),
			});
			if (!made.ok) throw new Error(made.error);
			const seen = await context.features.create(EXPOSURE, { kind: "sighting", incident: made.record.key, writer: found.writer, sourceEventId: found.sourceEventId });
			if (!seen.ok) throw new Error(seen.error);
			return made.record.key;
		} catch (cause) {
			this.missed += 1;
			process.stderr.write(`[substrate] credential exposure not recorded: ${message(cause)}\n`);
			return null;
		}
	}

	/** Removes this server's own configured bearers from a text about to be stored, and opens an incident for each. */
	async scrub(context: ServerContext, text: string, writer: string, sourceEventId: string): Promise<string> {
		let out = text;
		for (const token of context.deps.config.tokens.keys()) {
			if (token.length < MIN_TOKEN || !out.includes(token)) continue;
			out = redactKnown(out, [token]);
			await this.report(context, { writer, rules: ["known-token"], span: token, sourceEventId, detectedBy: "known-token" }, digestOf(token));
		}
		return out;
	}
}

async function sightings(context: ServerContext, incident: string): Promise<number> {
	let count = 0;
	for await (const _record of walkRecords(context, EXPOSURE, { keyPrefix: `sight:${incident}:` })) count += 1;
	return count;
}

export function exposureModule(): FeatureModule {
	const incident = (data: Data): Incident => {
		if (data.kind !== "incident") throw new Error("only an incident moves");
		return data;
	};
	const linkedState = async (context: ServerContext, data: Incident): Promise<string | null> =>
		data.linked === undefined ? null : ((await context.features.get(data.linked.feature, data.linked.key))?.state ?? null);
	const dismiss = (from: "open" | "acknowledged") =>
		action<Data, { evidence: string }>({
			from: [from],
			to: "dismissed",
			role: "peer",
			input: EVIDENCE,
			guard: ({ actor, record, deps }) => {
				if (!configuredOperator(deps.config, actor)) return "only an operator dismisses an exposure";
				return actor.surface === incident(record.data).writer ? "the writer may not dismiss its own exposure" : null;
			},
			data: ({ record, actor, input }) => ({ ...incident(record.data), resolution: { action: "not-a-secret", evidence: input.evidence, resolvedBy: actor.surface } }),
			event: "identity.exposure.dismissed",
		});

	return feature<Data>({
		id: EXPOSURE,
		read: (actor, record) => ownOrOperator(actor, record.data.writer),
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "server",
			input: INPUT,
			key: (input) => (input.kind === "incident" ? incidentKey(input.writer, input.rules, input.spanDigest) : `sight:${input.incident}:${input.sourceEventId}`),
			data: ({ input }) => input,
			effect: async (context) => {
				const data = context.record.data;
				if (data.kind !== "incident") return;
				const writer = SURFACES.find((surface) => surface === data.writer) ?? "substrate";
				await note(context, "identity.exposure.opened", `a secret written by ${data.writer} was detected`, { exposureId: context.record.key, rules: data.rules, detectedBy: data.detectedBy, sourceEventId: data.sourceEventId }, writer);
			},
		}),
		actions: {
			acknowledge: action<Data, unknown>({
				from: ["open"],
				to: "acknowledged",
				role: "surface",
				input: NO_INPUT,
				guard: ({ actor, record }) => (record.data.kind === "incident" && ownOrOperator(actor, record.data.writer) ? null : "only the writer's owner or an operator takes an incident"),
				event: "identity.exposure.acknowledged",
			}),
			link: action<Data, z.infer<typeof LINK>>({
				from: ["acknowledged"],
				to: "resolving",
				role: "surface",
				input: LINK,
				guard: async (context) => {
					const data = incident(context.record.data);
					const { actor, input } = context;
					if (!actor.isServer && !ownOrOperator(actor, data.writer)) return "only the writer's owner or an operator links a credential";
					if ((input.revocationKey === undefined) === (input.rotationKey === undefined)) return "name one revocation or one rotation";
					// With no digest to compare, another operator vouches, and only for work begun after the detection.
					const unnamed = data.credentialDigest === undefined;
					if (unnamed && (!configuredOperator(context.deps.config, actor) || actor.surface === data.writer)) return "the incident names no credential: only an operator other than its writer links one";
					const older = (createdAt: string): boolean => unnamed && createdAt < context.record.createdAt;
					if (input.revocationKey !== undefined) {
						const found = await context.features.get<{ credentialDigest: string }>("CF-IDENTITY-02", input.revocationKey);
						if (found === null || found.state === "rejected") return "no such revocation";
						if (older(found.createdAt)) return "that revocation predates the incident";
						return unnamed || found.data.credentialDigest === data.credentialDigest ? null : "that revocation is of another credential";
					}
					const found = await context.features.get<{ oldDigest: string }>("CF-IDENTITY-03", input.rotationKey ?? "");
					if (found === null || found.state === "aborted") return "no such rotation";
					if (older(found.createdAt)) return "that rotation predates the incident";
					return unnamed || found.data.oldDigest === data.credentialDigest ? null : "that rotation is of another credential";
				},
				data: ({ record, input }) => ({
					...incident(record.data),
					linked: input.revocationKey !== undefined ? { feature: "CF-IDENTITY-02" as const, key: input.revocationKey } : { feature: "CF-IDENTITY-03" as const, key: input.rotationKey ?? "" },
				}),
			}),
			resolve: action<Data, unknown>({
				from: ["resolving"],
				to: "resolved",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => {
					const data = incident(context.record.data);
					if (!context.actor.isServer && !ownOrOperator(context.actor, data.writer)) return "only the writer's owner or an operator resolves";
					const state = await linkedState(context, data);
					if (data.linked?.feature === "CF-IDENTITY-02") return state === "active" ? null : "the linked credential is not revoked";
					return state === "revoked" ? null : "the linked rotation is not completed";
				},
				data: ({ record, actor }) => {
					const data = incident(record.data);
					const how = data.linked?.feature === "CF-IDENTITY-02" ? "revoked" : "rotated";
					return { ...data, resolution: { action: how, evidence: data.linked?.key ?? "", resolvedBy: actor.surface } };
				},
				event: "identity.exposure.resolved",
			}),
			unlink: action<Data, unknown>({
				from: ["resolving"],
				to: "acknowledged",
				role: "server",
				input: NO_INPUT,
				guard: async (context) => {
					const data = incident(context.record.data);
					return data.linked?.feature === "CF-IDENTITY-03" && (await linkedState(context, data)) === "aborted" ? null : "the linked rotation is not aborted";
				},
				data: ({ record }) => {
					const { linked: _linked, ...data } = incident(record.data);
					return data;
				},
			}),
			dismiss: dismiss("open"),
			dismiss_acknowledged: dismiss("acknowledged"),
		},
		queries: {
			incident: query<{ key: string }>({
				role: "surface",
				input: z.object({ key: SHORT }),
				run: async (context) => {
					const record: FeatureRecord<Data> | null = await context.features.get<Data>(EXPOSURE, context.input.key);
					if (record === null || record.data.kind !== "incident" || !ownOrOperator(context.actor, record.data.writer)) return { incident: null };
					return { incident: { ...record.data, state: record.state, sightings: await sightings(context, record.key) } };
				},
			}),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for await (const record of walkRecords(context, EXPOSURE, { keyPrefix: "exp:", state: "resolving" })) {
					if (!(await context.features.act(EXPOSURE, record.key, "resolve")).ok) await context.features.act(EXPOSURE, record.key, "unlink");
				}
			},
		},
	});
}
