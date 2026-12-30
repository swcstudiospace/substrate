/** CF-MEMORY-01: the declared manifest of a bank generation, provisioned, read back and reconciled. */
import { z } from "zod";
import { canonicalJson, sha256Hex } from "../../../../event.ts";
import { parseBankName } from "../../../../memory-banks.ts";
import { bankConfig, ensureBank, send } from "../../../../planes/hindsight.ts";
import type { Surface } from "../../../../types.ts";
import { BANK_TREE } from "../../../bank-tree.ts";
import type { BankGenerationManifest, BankNode } from "../../../catalogue/memory.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { indexOf, message, NO_INPUT, type Plane } from "./shared.ts";

const FEATURE = "CF-MEMORY-01";
const EDGE_LIMIT = 2000;

type HierarchyData = BankGenerationManifest & { readonly drift: readonly string[] };

const KEY = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(40);
const MANIFEST = z.object({
	generation: z.string().regex(/^[a-z0-9]{1,12}$/),
	nodes: z.array(z.object({ key: KEY, level: z.enum(["top", "area", "leaf"]), parent: KEY.nullable() })).min(1).max(64).optional(),
	edges: z.array(z.object({ from: KEY, to: KEY, weight: z.number().min(0).max(1) })).max(256).optional(),
});
type ManifestInput = z.infer<typeof MANIFEST>;

/** The declared manifest by node key; the ct2 tree and its hierarchy edges when the input names none. */
function declared(input: ManifestInput) {
	const nodes = input.nodes ?? BANK_TREE.map(({ key, level, parent }) => ({ key: String(key), level, parent: parent === null ? null : String(parent) }));
	const top = nodes.find((node) => node.level === "top")?.key;
	const edges =
		input.edges ??
		nodes.flatMap((node) => {
			if (node.parent === null) return [];
			const up = { from: node.key, to: node.parent, weight: 1 };
			return node.level === "leaf" && top !== undefined ? [up, { from: node.key, to: top, weight: 0.5 }] : [up];
		});
	return {
		nodes: [...nodes].sort((a, b) => a.key.localeCompare(b.key)),
		edges: [...edges].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
	};
}

const manifestHash = (input: ManifestInput): string => sha256Hex(canonicalJson(declared(input)));

/** Every difference between the manifest and what Hindsight and the index hold. Throws when either cannot be read. */
async function differences(plane: Plane, deps: FeatureDeps, manifest: BankGenerationManifest): Promise<string[]> {
	const config = plane.config();
	if (config === null) throw new Error("hindsight is not configured");
	const found = await Promise.all(
		manifest.nodes.map(async (node) => {
			const read = await bankConfig(config, node.bank, plane.fetch);
			if (read.ok) return null;
			if (read.error.status === 404) return `missing bank ${node.bank}`;
			throw new Error(`hindsight ${read.error.kind}`);
		}),
	);
	const problems = found.filter((problem) => problem !== null);
	const held = await indexOf(deps).listMemoryBankEdges(manifest.nodes.map((node) => node.bank), EDGE_LIMIT);
	const informs = new Map(held.filter((edge) => edge.kind === "informs").map((edge) => [`${edge.from_bank} -> ${edge.to_bank}`, edge.weight]));
	for (const edge of manifest.edges) {
		const name = `${edge.from} -> ${edge.to}`;
		const weight = informs.get(name);
		if (weight === undefined) problems.push(`missing edge ${name}`);
		else if (weight !== edge.weight) problems.push(`edge ${name} weighs ${weight}, declared ${edge.weight}`);
		informs.delete(name);
	}
	for (const name of informs.keys()) problems.push(`extra edge ${name}`);
	return problems;
}

/** Creates the missing banks and writes the missing or differing edges; safe to repeat. */
async function provision(plane: Plane, deps: FeatureDeps, manifest: BankGenerationManifest, surface: Surface): Promise<void> {
	const config = plane.config();
	if (config === null) return;
	for (const node of manifest.nodes) {
		const ensured = await ensureBank(config, node.bank, plane.fetch);
		if (!ensured.ok) return;
		const mission = BANK_TREE.find((tree) => tree.key === node.key)?.mission;
		if (ensured.value.created && mission !== undefined) {
			await send(config, "PATCH", `/v1/default/banks/${encodeURIComponent(node.bank)}/config`, { updates: { reflect_mission: mission } }, { fetchImpl: plane.fetch, timeoutMs: 4000 });
		}
	}
	const held = await indexOf(deps).listMemoryBankEdges(manifest.nodes.map((node) => node.bank), EDGE_LIMIT);
	for (const edge of manifest.edges) {
		if (held.some((row) => row.from_bank === edge.from && row.to_bank === edge.to && row.kind === "informs" && row.weight === edge.weight)) continue;
		const reply = await deps.substrate.memoryBankLink(surface, true, { from_bank: edge.from, to_bank: edge.to, kind: "informs", weight: edge.weight, from_readers: ["*"], to_readers: ["*"] });
		if (!reply.ok) throw new Error(`bank link refused: ${reply.reason}`);
	}
}

export function hierarchyModule(plane: Plane): FeatureModule {
	/** Generation to the hash that first claimed it, so two concurrent applies cannot both pass the guard. */
	const claims = new Map<string, string>();

	const readBack = async (deps: FeatureDeps, data: HierarchyData): Promise<string | null> => {
		try {
			const problems = await differences(plane, deps, data);
			return problems.length === 0 ? null : problems.slice(0, 10).join("; ");
		} catch (cause) {
			return `read back failed: ${message(cause)}`;
		}
	};
	/** A failed write leaves the generation where it is; the sweep retries. */
	const provisionAndMove = async (context: ServerContext, key: string, data: HierarchyData, surface: Surface, move: "verify" | "repair"): Promise<void> => {
		await provision(plane, context.deps, data, surface);
		await context.features.act(FEATURE, key, move);
	};

	return feature<HierarchyData>({
		id: FEATURE,
		create: creation<HierarchyData, ManifestInput>({
			role: "operator",
			input: MANIFEST,
			key: (input) => `${input.generation}:${manifestHash(input).slice(0, 32)}`,
			guard: ({ input }) => {
				const manifest = declared(input);
				const keys = new Set(manifest.nodes.map((node) => node.key));
				if (keys.size !== manifest.nodes.length) return "a bank key is declared twice";
				for (const node of manifest.nodes) {
					const parsed = parseBankName(`${plane.prefix()}topic-${input.generation}-${node.key}`, plane.prefix());
					if ("problem" in parsed) return `${node.key}: ${parsed.problem}`;
					if (node.parent !== null && !keys.has(node.parent)) return `${node.key}: parent ${node.parent} is not declared`;
				}
				return manifest.edges.every((edge) => keys.has(edge.from) && keys.has(edge.to)) ? null : "an edge names an undeclared bank";
			},
			data: ({ input }) => {
				const manifest = declared(input);
				const bank = (key: string): string => `${plane.prefix()}topic-${input.generation}-${key}`;
				const nodes: BankNode[] = manifest.nodes.map((node) => ({ ...node, bank: bank(node.key) }));
				return {
					generation: input.generation,
					nodes,
					edges: manifest.edges.map((edge) => ({ from: bank(edge.from), to: bank(edge.to), weight: edge.weight })),
					manifestHash: manifestHash(input),
					drift: [],
				};
			},
		}),
		actions: {
			apply: action<HierarchyData, object>({
				from: ["DECLARED"],
				to: "PROVISIONING",
				role: "operator",
				input: NO_INPUT,
				guard: async (context) => {
					const { generation, manifestHash: hash } = context.record.data;
					const applied = await allRecords<HierarchyData>(context, FEATURE, { state: ["PROVISIONING", "LIVE", "DRIFTED", "RETIRED"] });
					const other = applied.find((row) => row.data.generation === generation && row.data.manifestHash !== hash)?.data.manifestHash ?? claims.get(generation);
					if (other !== undefined && other !== hash) return `refused on manifest hash: generation ${generation} is applied with ${other.slice(0, 16)}, not ${hash.slice(0, 16)}`;
					claims.set(generation, hash);
					return null;
				},
				effect: async (context) => provisionAndMove(context, context.record.key, context.record.data, context.actor.surface, "verify"),
			}),
			verify: action<HierarchyData, object>({
				from: ["PROVISIONING"],
				to: "LIVE",
				role: "operator",
				input: NO_INPUT,
				guard: ({ deps, record }) => readBack(deps, record.data),
				effect: async (context) => {
					for (const older of await allRecords(context, FEATURE, { state: "LIVE" })) {
						if (older.key !== context.record.key) await context.features.act(FEATURE, older.key, "retire");
					}
				},
				event: "memory.bank.provisioned",
			}),
			reconcile: action<HierarchyData, object>({
				from: ["LIVE"],
				to: "DRIFTED",
				role: "operator",
				input: NO_INPUT,
				guard: async ({ deps, record }) => {
					try {
						return (await differences(plane, deps, record.data)).length === 0 ? "no drift: every node and edge reads back equal" : null;
					} catch (cause) {
						return `read back failed: ${message(cause)}`;
					}
				},
				data: async ({ deps, record }) => ({ ...record.data, drift: (await differences(plane, deps, record.data)).slice(0, 50) }),
				event: "memory.bank.drift",
			}),
			repair: action<HierarchyData, object>({
				from: ["DRIFTED"],
				to: "LIVE",
				role: "operator",
				input: NO_INPUT,
				guard: ({ deps, record }) => readBack(deps, record.data),
				data: ({ record }) => ({ ...record.data, drift: [] }),
			}),
			retire: action<HierarchyData, object>({
				from: ["LIVE"],
				to: "RETIRED",
				role: "operator",
				input: NO_INPUT,
				guard: async (context) => {
					const { record } = context;
					const live = await allRecords(context, FEATURE, { state: "LIVE" });
					return live.some((row) => row.key !== record.key && row.createdAt >= record.createdAt) ? null : "no newer generation is live";
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for (const row of await allRecords<HierarchyData>(context, FEATURE, { state: "PROVISIONING" })) {
					await provisionAndMove(context, row.key, row.data, row.owner, "verify");
				}
				for (const row of await allRecords<HierarchyData>(context, FEATURE, { state: "DRIFTED" })) {
					await provisionAndMove(context, row.key, row.data, row.owner, "repair");
				}
				for (const row of await allRecords(context, FEATURE, { state: "LIVE" })) {
					await context.features.act(FEATURE, row.key, "reconcile");
				}
			},
		},
	});
}
