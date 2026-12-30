/** The world the early memory features are tested in: the Hindsight fake at its fetch boundary and an in-memory index. */
import { HindsightFake } from "../../../../hindsight-fake.ts";
import type { MemoryBank, MemoryBankEdge, MemoryBankLinkWrite } from "../../../../memory-banks.ts";
import type { FetchLike } from "../../../../planes/hindsight.ts";
import type { Substrate } from "../../../../service.ts";
import { stub } from "../../../../test-support.ts";
import type { MemoryEntry, SubstrateEvent } from "../../../../types.ts";
import { testHarness } from "../../../engine/testing.ts";
import type { Actor, FeatureModule } from "../../../engine/types.ts";
import { createEarlyMemoryModules } from "./index.ts";
import { entryCopies, entryItem, planeFor, putDocument, textHash, type EarlyOptions } from "./shared.ts";

export const OMP: Actor = { surface: "omp", isOperator: false, isServer: false };
export const OTHER: Actor = { surface: "claude-code", isOperator: false, isServer: false };
export const OPERATOR: Actor = { surface: "omp", isOperator: true, isServer: false };

let worlds = 0;

class FakeIndex {
	readonly entries = new Map<string, MemoryEntry>();
	readonly banks = new Map<string, MemoryBank>();
	readonly edges: MemoryBankEdge[] = [];

	async readEntry(id: string): Promise<MemoryEntry | null> {
		return this.entries.get(id) ?? null;
	}
	async memoryEntriesRecent(limit: number): Promise<MemoryEntry[]> {
		return [...this.entries.values()].filter((entry) => !entry.superseded_by).slice(0, limit);
	}
	async searchMemoryPage(search: { scope?: string; kind?: string; subjectPrefix?: string; includeSuperseded?: boolean }) {
		const entries = [...this.entries.values()].filter(
			(entry) =>
				(search.scope === undefined || entry.scope === search.scope) &&
				(search.kind === undefined || entry.kind === search.kind) &&
				(search.subjectPrefix === undefined || entry.subject?.startsWith(search.subjectPrefix) === true) &&
				(search.includeSuperseded === true || !entry.superseded_by),
		);
		return { entries, next: null };
	}
	async memoryMarkers(ids: readonly string[]): Promise<Map<string, string | null>> {
		return new Map(ids.flatMap((id) => (this.entries.has(id) ? [[id, this.entries.get(id)?.superseded_by ?? null] as const] : [])));
	}
	async forgottenEntryIds(ids: readonly string[]): Promise<Set<string>> {
		return new Set(ids.filter((id) => this.entries.get(id)?.superseded_by?.startsWith("forgotten:")));
	}
	async memoryDocumentShared(): Promise<boolean> {
		return false;
	}
	async attachSource(id: string, sourceEvent: string): Promise<MemoryEntry | null> {
		const entry = this.entries.get(id);
		if (entry === undefined) return null;
		const next = { ...entry, source_event: sourceEvent };
		this.entries.set(id, next);
		return next;
	}
	async readMemoryBanks(names: readonly string[]): Promise<MemoryBank[]> {
		return names.flatMap((name) => this.banks.get(name) ?? []);
	}
	async listMemoryBankEdges(among: readonly string[] | null): Promise<MemoryBankEdge[]> {
		return this.edges.filter((edge) => among === null || (among.includes(edge.from_bank) && among.includes(edge.to_bank)));
	}
	async memoryBankNeighbours(from: readonly string[], reader: string) {
		return this.edges.flatMap((edge) => {
			const bank = this.banks.get(edge.to_bank);
			if (!from.includes(edge.from_bank) || bank === undefined || !(bank.readers.includes(reader) || bank.readers.includes("*"))) return [];
			return [{ ...edge, bank_kind: bank.kind, repo: bank.repo, readers: bank.readers }];
		});
	}
	link(write: Pick<MemoryBankLinkWrite, "edge">): void {
		const { from_bank, to_bank } = write.edge;
		const at = this.edges.findIndex((edge) => edge.from_bank === from_bank && edge.to_bank === to_bank);
		const edge = { ...write.edge, created_at: "2026-01-01T00:00:00.000Z" };
		if (at === -1) this.edges.push(edge);
		else this.edges[at] = edge;
	}
	register(bank: string, readers: string[] = ["*"]): void {
		this.banks.set(bank, { bank, kind: "topic", repo: null, mission: null, readers, created_by: "omp", created_at: "2026-01-01T00:00:00.000Z" });
	}
	edge(from: string, to: string, weight = 1): void {
		this.link({ edge: { from_bank: from, to_bank: to, kind: "informs", weight, evidence_ref: null, created_by: "omp", by_operator: true } });
	}
}

export interface WorldOptions {
	readonly summarise?: EarlyOptions["summarise"];
	/** Runs before every Hindsight request; a returned response replaces the fake's answer. */
	readonly intercept?: (method: string, path: string) => Promise<Response | undefined> | Response | undefined;
}

export function world(options: WorldOptions = {}) {
	worlds += 1;
	const fake = new HindsightFake();
	const index = new FakeIndex();
	const ledger: SubstrateEvent[] = [];
	const clock = { at: Date.parse("2026-06-01T00:00:00.000Z") };
	const faults = { down: false, andaDown: false };
	const config = { url: `http://hindsight-${worlds}.test`, apiKey: "test-key", bankPrefix: "sub-" };
	const fetchImpl: FetchLike = async (input, init) => {
		if (faults.down) throw new TypeError("fetch failed");
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		const answer = await options.intercept?.((init?.method ?? "GET").toUpperCase(), url.pathname);
		return answer ?? fake.fetch(input, init);
	};
	const event = (id: string, payload: Record<string, unknown>, summary = id): SubstrateEvent => ({
		id,
		ts: new Date(clock.at).toISOString(),
		surface: "omp",
		session_id: null,
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: "note",
		summary,
		payload,
		hash: id,
		prev: null,
	});
	const substrate = stub<Substrate>({
		index,
		memoryBankLink: async (surface: string, isOperator: boolean, input: { from_bank: string; to_bank: string; weight?: number }) => {
			for (const bank of [input.from_bank, input.to_bank]) index.register(bank);
			index.link({ edge: { from_bank: input.from_bank, to_bank: input.to_bank, kind: "informs", weight: input.weight ?? 1, evidence_ref: null, created_by: surface, by_operator: isOperator } });
			return { ok: true };
		},
		memoryForget: async (request: { entry_ids: string[] }) => {
			for (const id of request.entry_ids) {
				const entry = index.entries.get(id);
				if (entry !== undefined && !entry.superseded_by) index.entries.set(id, { ...entry, superseded_by: "forgotten:fg_00000000000000000000000000" });
			}
			return {};
		},
		andaPort: () => ({
			recall: async () => (faults.andaDown ? { ok: false, reason: "unreachable" } : { ok: true, value: { hits: [], briefing: null } }),
			forget: async () => ({ ok: true, value: { forgotten: true, dryRun: false } }),
		}),
		warehouseSearch: async (args: { query: string }) => ({ state: "unconfigured", query: args.query, hits: [] }),
		emit: async (input: { summary: string; payload?: Record<string, unknown> }) => {
			const minted = event(`evt_minted_${ledger.length}`, input.payload ?? {}, input.summary);
			ledger.unshift(minted);
			return { event: minted, stored: true };
		},
	});

	const earlyOptions: EarlyOptions = { hindsight: () => config, fetchImpl, ...(options.summarise === undefined ? {} : { summarise: options.summarise }) };
	const plane = planeFor(earlyOptions);
	const build = (modules: readonly FeatureModule[] = createEarlyMemoryModules(earlyOptions)) =>
		testHarness(modules, { substrate, config: { bankTopology: "enforce", vmGuest: false }, ledger, now: () => new Date(clock.at) });

	const entry = (id: string, text: string, extra: Partial<MemoryEntry> = {}): MemoryEntry => {
		const made: MemoryEntry = {
			id,
			scope: "global",
			kind: "fact",
			text,
			writer: "omp",
			actor: "agent",
			trust: "agent-claimed",
			ttl: "permanent",
			created: "2026-05-01T00:00:00.000Z",
			version: 1,
			entry_hash: textHash(text),
			needs_reverification: false,
			idempotency_key: `key-${id}`,
			source_event: `evt_${id}`,
			...extra,
		};
		index.entries.set(id, made);
		ledger.push(event(`evt_${id}`, { content_sha256: textHash(text) }));
		return made;
	};
	/** An entry whose copies are already in its writer, leaf, area and top banks. */
	const retained = async (id: string, text: string, extra: Partial<MemoryEntry> = {}) => {
		const made = entry(id, text, extra);
		for (const copy of entryCopies(plane, made)) await putDocument(plane, copy.bank, entryItem(made, copy.documentId));
		return made;
	};
	const holds = (bank: string, documentId: string): boolean => fake.banks.get(bank)?.memories.some((memory) => memory.document_id === documentId) === true;
	const banksHolding = (text: string): string[] => [...fake.banks].filter(([, bank]) => bank.memories.some((memory) => memory.text.includes(text))).map(([name]) => name);

	return { fake, index, ledger, clock, faults, plane, earlyOptions, build, entry, retained, holds, banksHolding };
}

export const tree = (key: string): string => `sub-topic-ct2-${key}`;
