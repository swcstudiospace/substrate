/** CF-SWARM-12: a host's pinned loop contract checked against the published registry when a run starts. */
import { z } from "zod";
import { canonicalContractJson, contractArtefactDigest } from "../../../loop-contract-registry.ts";
import type { SwarmContractDrift, SwarmContractPin } from "../../catalogue/swarm.ts";
import { action, creation, feature, query } from "../../engine/types.ts";
import type { FeatureApi, FeatureDeps } from "../../engine/types.ts";
import { everyRecord, sha256Hex } from "./shared.ts";

const ID = "CF-SWARM-12";

export interface ContractData {
	readonly pin: SwarmContractPin;
	readonly host: string;
	readonly runId: string;
	/** True until the registry has answered for the current run. */
	readonly unverified: boolean;
	readonly drift: (SwarmContractDrift & { readonly localVersion: string; readonly registryVersion: string }) | null;
}

const contractName = z.string().min(1).max(100);
const version = z.string().regex(/^\d{1,6}\.\d{1,6}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const runId = z.string().min(1).max(128);
const INPUT = z.object({ name: contractName, version, digest, host: z.string().min(1).max(64), runId });
const VERIFY = z.object({ runId });
const ADOPT = z.object({ version, digest });
const NONE = z.object({}).strict();

/**
 * The published contract: its newest version and the digest of its guard catalogue, computed as the SHA-256 of the
 * canonical JSON of `{ guard_name: spec }`, which a host can compute from its own file. Null when nothing is published.
 * Throws when the registry cannot answer.
 */
async function published(deps: FeatureDeps, name: string): Promise<SwarmContractPin | null> {
	const { index } = deps.substrate;
	if (index === null) throw new Error("the contract registry is not configured");
	const snapshot = await index.contractRegistry().snapshot(name);
	if (snapshot.current_version === null) return null;
	const guards = Object.fromEntries(snapshot.guards.map((guard) => [guard.guard_name, guard.spec]));
	return { name, version: `${snapshot.current_version.major}.${snapshot.current_version.minor}`, digest: contractArtefactDigest(canonicalContractJson(guards)), source: "registry" };
}

const matches = (a: SwarmContractPin, b: SwarmContractPin): boolean => a.version === b.version && a.digest === b.digest;

async function compare(deps: FeatureDeps, pin: SwarmContractPin): Promise<{ state: "conformant" | "drifted"; registry: SwarmContractPin } | { state: "unverified"; problem: string }> {
	try {
		const registry = await published(deps, pin.name);
		if (registry === null) return { state: "unverified", problem: "the registry has not published this contract" };
		return { state: matches(pin, registry) ? "conformant" : "drifted", registry };
	} catch {
		return { state: "unverified", problem: "the contract registry is unreachable" };
	}
}

async function check(features: FeatureApi, key: string): Promise<void> {
	if (!(await features.act(ID, key, "conform")).ok) await features.act(ID, key, "drift");
}

export const contractPin = feature<ContractData>({
	id: ID,
	create: creation<ContractData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		/* One record per host and run: an earlier run's verdict is never replayed as this one's. */
		key: (input) => `${input.name}@${input.version}:${sha256Hex(JSON.stringify([input.digest, input.host, input.runId]))}`,
		data: ({ input }) => ({ pin: { name: input.name, version: input.version, digest: input.digest, source: "file" }, host: input.host, runId: input.runId, unverified: true, drift: null }),
	}),
	actions: {
		verify: action<ContractData, z.infer<typeof VERIFY>>({
			from: ["pinned"],
			to: "verifying",
			role: "surface",
			input: VERIFY,
			guard: ({ record, input }) => (input.runId === record.data.runId ? null : "this record is of another run"),
			data: ({ record }) => ({ ...record.data, unverified: true, drift: null }),
			effect: ({ features, moved }) => check(features, moved.key),
		}),
		conform: action<ContractData, z.infer<typeof NONE>>({
			from: ["verifying"],
			to: "conformant",
			role: "surface",
			input: NONE,
			guard: async ({ record, deps }) => {
				const result = await compare(deps, record.data.pin);
				if (result.state === "unverified") return result.problem;
				return result.state === "conformant" ? null : "the digests differ";
			},
			data: ({ record }) => ({ ...record.data, unverified: false }),
		}),
		drift: action<ContractData, z.infer<typeof NONE>>({
			from: ["verifying"],
			to: "drifted",
			role: "surface",
			input: NONE,
			guard: async ({ record, deps }) => {
				const result = await compare(deps, record.data.pin);
				if (result.state === "unverified") return result.problem;
				return result.state === "drifted" ? null : "the digests match";
			},
			data: async ({ record, deps }) => {
				const registry = await published(deps, record.data.pin.name);
				if (registry === null) throw new Error("the registry no longer publishes this contract");
				const { pin, host } = record.data;
				return {
					...record.data,
					unverified: false,
					drift: {
						name: pin.name,
						localDigest: pin.digest,
						registryDigest: registry.digest,
						localVersion: pin.version,
						registryVersion: registry.version,
						host,
						detectedAt: deps.now().toISOString(),
					},
				};
			},
			event: "swarm.contract.drift",
		}),
		adopt: action<ContractData, z.infer<typeof ADOPT>>({
			from: ["drifted"],
			to: "pinned",
			role: "owner",
			input: ADOPT,
			guard: async ({ record, input, deps }) => {
				const result = await compare(deps, { ...record.data.pin, ...input });
				if (result.state === "unverified") return result.problem;
				return result.state === "conformant" ? null : "that is not the published version";
			},
			data: ({ record, input }) => ({ ...record.data, pin: { name: record.data.pin.name, ...input, source: "registry" }, unverified: true, drift: null }),
		}),
	},
	queries: {
		published: query<{ name: string }>({
			role: "surface",
			input: z.object({ name: contractName }),
			run: async ({ input, deps }) => ({ published: await published(deps, input.name) }),
		}),
		/* A conformant record is a past fact; this says whether its pin still matches what is published now. */
		status: query<{ key: string }>({
			role: "surface",
			input: z.object({ key: z.string().min(1).max(256) }),
			run: async ({ input, deps, features }) => {
				const record = await features.get<ContractData>(ID, input.key);
				if (record === null) return { found: false };
				const result = await compare(deps, record.data.pin);
				return { found: true, state: record.state, live: result.state };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for (const record of await everyRecord<ContractData>(context, ID, { state: "verifying" })) await check(context.features, record.key);
		},
	},
});
