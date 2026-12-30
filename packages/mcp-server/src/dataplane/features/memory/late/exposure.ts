/** CF-MEMORY-27: the closure of who reads what across bank edges, audited against each source's readers. */
import { z } from "zod";
import { mayFollowEdges, parseBankName, type MemoryBank, type MemoryBankEdge } from "../../../../memory-banks.ts";
import { isGuestSurface, SURFACES } from "../../../../types.ts";
import type { ReaderExposure } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, type FeatureDeps, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { NO_INDEX, requireIndex, sha, shortHash, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-27";

interface Violation {
	readonly from: string;
	readonly to: string;
	readonly readers: readonly string[];
}

interface AuditData {
	readonly topologyHash: string;
	readonly violations: readonly Violation[];
	/** The edges, with their ends' readers, of this topology once an audit passed it; kept when it goes stale. */
	readonly edges?: readonly string[];
}

interface Topology {
	readonly banks: readonly MemoryBank[];
	readonly edges: readonly MemoryBankEdge[];
	readonly hash: string;
}

export const edgeKey = (edge: Pick<MemoryBankEdge, "from_bank" | "to_bank" | "kind">): string => `${edge.from_bank} ${edge.to_bank} ${edge.kind}`;

export function exposureModule(ports: LatePorts) {
	async function topology(deps: FeatureDeps): Promise<Topology> {
		const index = requireIndex(deps);
		const banks = await index.listMemoryBanks(null, 500);
		const edges = await index.listMemoryBankEdges(null, 2000);
		const hash = sha(JSON.stringify([banks.map((bank) => [bank.bank, [...bank.readers].sort()]), edges.map((edge) => [edge.from_bank, edge.to_bank, edge.kind])]));
		return { banks, edges, hash };
	}

	/** The surfaces that read a bank; guests read none. An unregistered surface bank is its surface's alone. */
	function readersOf(banks: readonly MemoryBank[], name: string): Set<string> {
		const parsed = parseBankName(name, ports.prefix());
		const listed = banks.find((bank) => bank.bank === name)?.readers ?? ("problem" in parsed || parsed.surface === null ? [] : [parsed.surface]);
		return new Set((listed.includes("*") ? [...SURFACES] : listed).filter((reader) => !isGuestSurface(reader)));
	}

	/**
	 * An `informs` edge out of a repo or topic bank carries its content up, so everyone who reads the target reads the
	 * source. Edges out of a surface bank only widen that surface's own recall, which the readers list already gates.
	 */
	function violationsIn({ banks, edges }: Topology): Violation[] {
		return edges.flatMap((edge) => {
			const source = parseBankName(edge.from_bank, ports.prefix());
			if (edge.kind !== "informs" || ("surface" in source && source.surface !== null)) return [];
			const allowed = readersOf(banks, edge.from_bank);
			const extra = [...readersOf(banks, edge.to_bank)].filter((reader) => !allowed.has(reader));
			return extra.length === 0 ? [] : [{ from: edge.from_bank, to: edge.to_bank, readers: extra.slice(0, 64) }];
		});
	}

	/** One edge and who reads its ends: what an audit passes, so a change to either is a new edge to it. */
	const signature = (banks: readonly MemoryBank[], edge: MemoryBankEdge): string =>
		shortHash(JSON.stringify([edge.from_bank, edge.to_bank, edge.kind, [...readersOf(banks, edge.from_bank)].sort(), [...readersOf(banks, edge.to_bank)].sort()]));
	const signatures = ({ banks, edges }: Topology): string[] => edges.map((edge) => signature(banks, edge));

	const unchanged = async (deps: FeatureDeps, data: AuditData): Promise<Topology | string> => {
		if (deps.substrate.index === null) return NO_INDEX;
		const now = await topology(deps);
		return now.hash === data.topologyHash ? now : "an edge or reader list changed during the audit";
	};

	async function audit(context: ServerContext, key: string): Promise<void> {
		if ((await context.features.act(ID, key, "clean")).ok) return;
		if ((await context.features.act(ID, key, "violate")).ok) return;
		const now = await topology(context.deps);
		// The topology moved under the audit: rerun it against what is there now.
		if (now.hash !== key) await context.features.create(ID, { topologyHash: now.hash });
	}

	const judged = (to: "CLEAN" | "VIOLATING", violating: boolean, event?: string) =>
		action<AuditData, unknown>({
			from: ["UNAUDITED"],
			to,
			role: "server",
			input: z.unknown(),
			guard: async ({ record, deps }) => {
				const now = await unchanged(deps, record.data);
				if (typeof now === "string") return now;
				return violationsIn(now).length > 0 === violating ? null : violating ? "no path exceeds its source scope" : "a path exceeds its source scope";
			},
			data: async ({ record, deps }) => {
				const now = await topology(deps);
				return { ...record.data, violations: violationsIn(now).slice(0, 100), ...(violating ? {} : { edges: signatures(now) }) };
			},
			...(event === undefined ? {} : { event }),
		});

	const stale = (from: "CLEAN" | "REMEDIATED") =>
		action<AuditData, unknown>({
			from: [from],
			to: "UNAUDITED",
			role: "server",
			input: z.unknown(),
			guard: async ({ record, deps }) => ((await topology(deps)).hash !== record.data.topologyHash ? null : "nothing changed"),
		});

	return feature<AuditData>({
		id: ID,
		create: creation({
			role: "operator",
			input: z.object({ topologyHash: z.string().length(64) }),
			key: (input) => input.topologyHash,
			guard: async ({ input, deps }) => {
				const now = await unchanged(deps, { ...input, violations: [] });
				return typeof now === "string" ? now : null;
			},
			data: ({ input }) => ({ ...input, violations: [] }),
			effect: (context) => audit(context, context.record.key),
		}),
		actions: {
			clean: judged("CLEAN", false),
			violate: judged("VIOLATING", true, "memory.bank.exposure_violation"),
			remediate: action<AuditData, unknown>({
				from: ["VIOLATING"],
				to: "REMEDIATED",
				role: "operator",
				input: z.unknown(),
				guard: async ({ record, deps }) => {
					const still = violationsIn(await topology(deps)).filter((found) => record.data.violations.some((known) => known.from === found.from && known.to === found.to));
					return still.length === 0 ? null : "the violating edge is still there";
				},
				// The record now describes the remediated topology, so a later change is what stales it.
				data: async ({ deps }) => {
					const now = await topology(deps);
					return { topologyHash: now.hash, violations: [], edges: signatures(now) };
				},
			}),
			staleClean: stale("CLEAN"),
			staleRemediated: stale("REMEDIATED"),
		},
		queries: {
			topology: query({
				role: "operator",
				input: z.object({}),
				run: async (context) => {
					const now = await topology(context.deps);
					const records = await allRecords<AuditData>(context, ID);
					const passed = records.some((record) => (record.state === "CLEAN" || record.state === "REMEDIATED") && record.data.topologyHash === now.hash);
					if (passed) return { topologyHash: now.hash, edgeMode: "enforce", shadowed: [] };
					// Until a clean audit of this exact topology exists, the edges changed since the last one stay in shadow.
					const last = records.filter((record) => record.data.edges !== undefined).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
					const audited = new Set(last?.data.edges);
					const shadowed = now.edges.filter((edge) => !audited.has(signature(now.banks, edge))).map((edge) => edgeKey(edge));
					return { topologyHash: now.hash, edgeMode: "shadow", shadowed };
				},
			}),
			closure: query({
				role: "surface",
				input: z.object({ surface: z.string().min(1).max(64) }),
				run: async ({ input, deps }): Promise<ReaderExposure[]> => {
					if (!mayFollowEdges(input.surface)) return [];
					const { banks, edges } = await topology(deps);
					const reached: ReaderExposure[] = [];
					for (const bank of banks) {
						if (!readersOf(banks, bank.bank).has(input.surface)) continue;
						reached.push({ bank: bank.bank, reader: input.surface, via: "direct", allowed: true });
						for (const edge of edges.filter((found) => found.from_bank === bank.bank)) {
							reached.push({ bank: edge.to_bank, reader: input.surface, via: "edge", allowed: readersOf(banks, edge.to_bank).has(input.surface) });
						}
					}
					return reached;
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				if (context.deps.substrate.index === null) return;
				const { hash } = await topology(context.deps);
				for (const record of await allRecords<AuditData>(context, ID, { state: ["CLEAN", "REMEDIATED"] })) {
					if (record.data.topologyHash !== hash) await context.features.act(ID, record.key, record.state === "CLEAN" ? "staleClean" : "staleRemediated");
				}
				const current = await context.features.get(ID, hash);
				if (current === null) await context.features.create(ID, { topologyHash: hash });
				else if (current.state === "UNAUDITED") await audit(context, hash);
			},
		},
	});
}
