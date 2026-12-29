/** CF-IDENTITY-02: refusing a leaked bearer without a restart. Only digests are accepted or stored. */
import { z } from "zod";
import { operatorSurfaces, type SubstrateConfig } from "../../../config.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { configuredOperator, configuredSurface, DIGEST, digestOf, message, NO_INPUT, NOTE, note } from "./shared.ts";

export const REVOCATION = "CF-IDENTITY-02";
/** An exposure in one of these states still needs its revocation. */
const OPEN_EXPOSURE = ["open", "acknowledged", "resolving"];
export const REFRESH_MS = 5_000;
const LOCK = "identity:revocations";

export interface RevocationData {
	readonly credentialDigest: string;
	readonly surface: string | null;
	readonly reason: string;
	readonly requestedBy: string;
	readonly requestedAt: string;
	readonly generation: number;
	/** The requester says the credential is lost, so it may not approve its own report. */
	readonly lost: boolean;
	readonly approvedBy?: string;
}

const INPUT = z.object({ credentialDigest: DIGEST, generation: z.number().int().min(1).max(1000).default(1), reason: NOTE, lost: z.boolean().default(false) });

/** The set every instance refuses from. It is only replaced by a complete load, so a failing database drops nothing. */
export class Revocations {
	private digests = new Set<string>();
	private loadedAt = Number.NEGATIVE_INFINITY;
	private loading: Promise<void> | null = null;
	private readonly noted = new Map<string, number>();

	has(digest: string): boolean {
		return this.digests.has(digest);
	}

	refresh(context: ServerContext): Promise<void> {
		this.loading ??= this.load(context).finally(() => {
			this.loading = null;
		});
		return this.loading;
	}

	private async load(context: ServerContext): Promise<void> {
		this.loadedAt = context.deps.now().getTime();
		try {
			const next = new Set<string>();
			for await (const record of walkRecords<RevocationData>(context, REVOCATION, { state: "active" }, Number.MAX_SAFE_INTEGER)) next.add(record.data.credentialDigest);
			this.digests = next;
		} catch (cause) {
			process.stderr.write(`[substrate] revocations not reloaded, keeping ${this.digests.size}: ${message(cause)}\n`);
		}
	}

	/** Whether a presented bearer is revoked. The MCP and REST doors answer 401 on true. */
	async refuses(context: ServerContext, token: string, route: string): Promise<boolean> {
		const now = context.deps.now().getTime();
		if (now - this.loadedAt >= REFRESH_MS) await this.refresh(context);
		const digest = digestOf(token);
		if (!this.digests.has(digest)) return false;
		if (now - (this.noted.get(digest) ?? Number.NEGATIVE_INFINITY) >= 60_000) {
			this.noted.set(digest, now);
			await note(context, "identity.revocation.refused", "a revoked bearer was refused", { credentialDigest: digest, surface: configuredSurface(context.deps.config, digest), route, refusedAt: context.deps.now().toISOString() });
		}
		return true;
	}
}

/** Whether, with `digest` revoked too, some configured operator token would still be accepted. */
function leavesAnOperator(config: SubstrateConfig, revocations: Revocations, digest: string): boolean {
	const operators = operatorSurfaces(config);
	if (operators.size === 0) return true;
	return [...config.operatorTokens].some((token) => {
		const surface = config.tokens.get(token);
		if (surface === undefined || !operators.has(surface)) return false;
		const own = digestOf(token);
		return own !== digest && !revocations.has(own);
	});
}

export function revocationModule(revocations: Revocations): FeatureModule {
	return feature<RevocationData>({
		id: REVOCATION,
		read: (actor, record) => actor.isOperator || actor.surface === record.data.surface || actor.surface === record.data.requestedBy,
		create: creation<RevocationData, z.infer<typeof INPUT>>({
			role: "surface",
			input: INPUT,
			key: (input) => `${input.credentialDigest}:${input.generation}`,
			lock: () => LOCK,
			guard: async (context) => {
				const { input, actor, deps } = context;
				const surface = configuredSurface(deps.config, input.credentialDigest);
				if (!actor.isOperator && !actor.isServer && surface !== null && surface !== actor.surface) return "a surface may request revocation of its own token only";
				let count = 0;
				for await (const record of walkRecords(context, REVOCATION, { keyPrefix: `${input.credentialDigest}:` })) {
					if (record.state === "requested" || record.state === "active") return `this digest already has a ${record.state} revocation (${record.key})`;
					count += 1;
				}
				return input.generation === count + 1 ? null : `the next revocation generation of this digest is ${count + 1}`;
			},
			data: ({ input, actor, deps }) => ({
				credentialDigest: input.credentialDigest,
				surface: configuredSurface(deps.config, input.credentialDigest),
				reason: input.reason,
				requestedBy: actor.surface,
				requestedAt: deps.now().toISOString(),
				generation: input.generation,
				lost: input.lost,
			}),
			event: "identity.revocation.requested",
			effect: async ({ deps, features, record }) => {
				if (configuredSurface(deps.config, record.data.credentialDigest) === null) await features.act(REVOCATION, record.key, "reject");
			},
		}),
		actions: {
			approve: action<RevocationData, unknown>({
				from: ["requested"],
				to: "active",
				role: "operator",
				input: NO_INPUT,
				lock: () => LOCK,
				guard: async (context) => {
					const { record, actor, deps } = context;
					if (!configuredOperator(deps.config, actor)) return "only a configured operator approves a revocation";
					if (configuredSurface(deps.config, record.data.credentialDigest) === null) return "the digest matches no configured token";
					if (record.data.lost && !actor.isServer && actor.surface === record.data.requestedBy) return "the reporter of a lost credential may not approve its revocation";
					await revocations.refresh(context);
					return leavesAnOperator(deps.config, revocations, record.data.credentialDigest) ? null : "that would leave no operator credential accepted";
				},
				data: ({ record, actor }) => ({ ...record.data, approvedBy: actor.surface }),
				effect: (context) => revocations.refresh(context),
				event: "identity.revocation.activated",
			}),
			reject: action<RevocationData, unknown>({
				from: ["requested"],
				to: "rejected",
				role: "surface",
				input: NO_INPUT,
				guard: ({ record, actor, deps }) => {
					if (!actor.isOperator && !actor.isServer) return "only an operator rejects a revocation";
					return configuredSurface(deps.config, record.data.credentialDigest) === null ? null : "the digest matches a configured token";
				},
				event: "identity.revocation.refused",
			}),
			lift: action<RevocationData, unknown>({
				from: ["active"],
				to: "lifted",
				role: "operator",
				input: NO_INPUT,
				lock: () => LOCK,
				guard: async (context) => {
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator lifts a revocation";
					for await (const exposure of walkRecords<{ credentialDigest?: string }>(context, "CF-IDENTITY-14", { state: OPEN_EXPOSURE })) {
						if (exposure.data.credentialDigest === context.record.data.credentialDigest) return `open exposure ${exposure.key} names this digest`;
					}
					return null;
				},
				effect: (context) => revocations.refresh(context),
				event: "identity.revocation.lifted",
			}),
		},
		sweep: {
			everySeconds: 5,
			run: (context) => revocations.refresh(context),
		},
	});
}
