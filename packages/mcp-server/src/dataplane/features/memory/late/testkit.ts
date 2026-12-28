/** In-memory stand-ins for the index, the nexus and Hindsight behind the real client boundaries. */
import type { NexusPort, RecallHit as NexusHit } from "../../../../anda/port.ts";
import { HindsightFake } from "../../../../hindsight-fake.ts";
import type { IndexStore } from "../../../../index-store.ts";
import { HtilBus, InMemoryHtilBusDriver, type HtilBusOptions } from "../../../../loop-htil-bus.ts";
import type { MemoryBank, MemoryBankEdge } from "../../../../memory-banks.ts";
import type { LoggedReceipt } from "../../../../memory-receipts-store.ts";
import { clearEnsuredBanks } from "../../../../planes/hindsight.ts";
import type { Substrate } from "../../../../service.ts";
import type { MemoryEntry, SubstrateEvent } from "../../../../types.ts";
import type { Actor } from "../../../engine/types.ts";
import type { LatePorts } from "./shared.ts";

export const omp: Actor = { surface: "omp", isOperator: false, isServer: false };
export const muse: Actor = { surface: "muse", isOperator: false, isServer: false };
export const codex: Actor = { surface: "codex", isOperator: false, isServer: false };
export const operator: Actor = { surface: "claude-code", isOperator: true, isServer: false };

export const NOW = "2026-12-20T12:00:00.000Z";

export function entry(fields: Partial<MemoryEntry> & Pick<MemoryEntry, "id" | "text">): MemoryEntry {
	return { scope: "global", kind: "fact", writer: "omp", actor: "agent", trust: "agent-claimed", ttl: "permanent", created: "2026-12-01T00:00:00.000Z", version: 1, entry_hash: "0".repeat(64), needs_reverification: false, ...fields };
}

export function event(fields: Partial<SubstrateEvent> & Pick<SubstrateEvent, "id" | "kind">): SubstrateEvent {
	return { ts: NOW, surface: "omp", session_id: "s1", graph_id: null, node_id: null, linear_identifier: null, step: null, repo: null, branch: null, actor: "agent", summary: "", payload: {}, hash: "0".repeat(64), prev: null, ...fields };
}

export class World {
	readonly entries: MemoryEntry[] = [];
	readonly banks: MemoryBank[] = [];
	readonly edges: MemoryBankEdge[] = [];
	readonly receipts: LoggedReceipt[] = [];
	readonly hindsight = new HindsightFake();
	readonly htil = new InMemoryHtilBusDriver();
	/** What the nexus recalls, per space. */
	readonly nexus = new Map<string, NexusHit[]>();
	nexusDown = false;
	hindsightUp = true;

	constructor() {
		clearEnsuredBanks();
	}

	readonly ports: LatePorts = {
		hindsight: () => (this.hindsightUp ? { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" } : null),
		fetchImpl: (input, init) => this.hindsight.fetch(input, init),
		prefix: () => "sub-",
	};

	/** Puts one document straight into a fake bank. */
	document(bank: string, documentId: string, text: string): void {
		const held = this.hindsight.banks.get(bank) ?? { mode: "chunks", memories: [] };
		held.memories.push({ id: documentId, document_id: documentId, text, tags: [], metadata: {} });
		this.hindsight.banks.set(bank, held);
	}

	bank(name: string, readers: string[], createdBy = "omp"): void {
		this.banks.push({ bank: name, kind: "topic", repo: null, mission: null, readers, created_by: createdBy, created_at: NOW });
	}

	edge(from: string, to: string, weight = 1): void {
		this.edges.push({ from_bank: from, to_bank: to, kind: "informs", weight, evidence_ref: null, created_by: "omp", by_operator: true, created_at: NOW });
	}

	private readonly index = {
		readEntry: async (id: string) => this.entries.find((found) => found.id === id) ?? null,
		searchMemory: async (query: string, scope?: string, limit = 20) =>
			this.entries
				.filter((found) => (scope === undefined || found.scope === scope) && found.superseded_by === undefined && `${found.subject ?? ""} ${found.source_event ?? ""} ${found.text}`.toLowerCase().includes(query.toLowerCase()))
				.slice(0, limit),
		searchMemoryPage: async (search: { scope?: string; kind?: string; subjectPrefix?: string }) => ({
			entries: this.entries.filter(
				(found) => (search.scope === undefined || found.scope === search.scope) && (search.kind === undefined || found.kind === search.kind) && (search.subjectPrefix === undefined || found.subject?.startsWith(search.subjectPrefix) === true) && found.superseded_by === undefined,
			),
			next: null,
		}),
		memoryEntriesAfterCursor: async (cursor: string | null) => {
			const live = this.entries.filter((found) => found.superseded_by === undefined);
			const start = cursor === null ? 0 : live.findIndex((found) => found.id === cursor) + 1;
			const entries = live.slice(start);
			return { entries, nextCursor: null };
		},
		successorCreated: async (id: string) => this.entries.find((found) => found.supersedes === id)?.created ?? null,
		readMemoryBanks: async (names: readonly string[]) => this.banks.filter((found) => names.includes(found.bank)),
		listMemoryBanks: async () => [...this.banks],
		listMemoryBankEdges: async () => [...this.edges],
		memoryReceiptStore: () => ({ list: async () => [...this.receipts] }),
		htilBus: (options: HtilBusOptions) => new HtilBus(this.htil, options),
	};

	private readonly anda: Pick<NexusPort, "configured" | "recall" | "forget"> = {
		configured: true,
		recall: async (input) => (this.nexusDown ? { ok: false, reason: "unavailable" } : { ok: true, value: { hits: this.nexus.get(input.space) ?? [], briefing: null } }),
		forget: async (input) => {
			const hits = this.nexus.get(input.space) ?? [];
			this.nexus.set(input.space, hits.filter((hit) => (hit.provenance ?? hit.concept) !== input.assertionId));
			return { ok: true, value: { forgotten: true, dryRun: input.dryRun } };
		},
	};

	substrate(extra: Partial<Substrate> = {}): Partial<Substrate> {
		return {
			index: this.index as unknown as IndexStore,
			andaPort: () => this.anda as NexusPort,
			memoryForget: (async (request: { entry_ids: string[] }) => {
				for (const found of this.entries) if (request.entry_ids.includes(found.id)) found.superseded_by = `forgotten:fg_${"0".repeat(26)}`;
				return {};
			}) as unknown as Substrate["memoryForget"],
			memoryBankLink: (async (_surface: unknown, _operator: boolean, input: { from_bank: string; to_bank: string; weight?: number }) => {
				this.edge(input.from_bank, input.to_bank, input.weight ?? 1);
				return { ok: true };
			}) as unknown as Substrate["memoryBankLink"],
			emit: (async () => ({ stored: true })) as unknown as Substrate["emit"],
			...extra,
		};
	}
}
