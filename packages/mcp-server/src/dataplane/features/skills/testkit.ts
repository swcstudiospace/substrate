/** Fakes for the skills tests: the registry, the library, and the service methods the features call. */
import { forgetMarker } from "../../../memory-forget.ts";
import type { SkillRegistryRow } from "../../../skills/registry.ts";
import type { Substrate } from "../../../service.ts";
import type { MemoryEntry, SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { type Actor, type Outcome, type TestHarness, type TestHarnessOptions, WRITER_FIELD, type Writer } from "../../engine/types.ts";
import { skillsModules } from "./index.ts";
import type { PullRequest, SkillLibrary, Tree } from "./shared.ts";

export const actor = (surface: Surface, isOperator = false): Actor => ({ surface, isOperator, isServer: false });
export const omp = actor("omp");
export const cursor = actor("cursor");
export const hermes = actor("hermes");
export const projector = actor("substrate");
export const operator = actor("claude-code", true);
export const second = actor("muse", true);

export const sha = (n: number): string => n.toString(16).padStart(40, "0");
export const sha64 = (n: number): string => n.toString(16).padStart(64, "0");

export function row(over: Partial<SkillRegistryRow> & Pick<SkillRegistryRow, "name" | "pr_number">): SkillRegistryRow {
	return {
		repo: "library",
		content_sha256: sha64(over.pr_number),
		state: "proposed",
		proposed_by: "omp",
		pr_url: null,
		branch: null,
		merge_sha: null,
		decided_by: null,
		decided_at: null,
		reason: null,
		version: 1,
		created: "2026-01-01T00:00:00.000Z",
		updated: "2026-01-01T00:00:00.000Z",
		...over,
	};
}

export const skillMd = (name: string, body: string): string => `---\nname: ${name}\ndescription: ${name} steps\n---\n\n${body}\n`;

export class World {
	time = Date.parse("2026-01-01T00:00:00.000Z");
	readonly rows: SkillRegistryRow[] = [];
	readonly prs = new Map<number, PullRequest>();
	/** `<commit>` to skill name to files. */
	readonly trees = new Map<string, Map<string, Record<string, string>>>();
	main = sha(1);
	readonly introducedBy = new Map<string, { mergeSha: string; prNumber: number | null }>();
	libraryDown = false;
	teiDown = false;
	readonly ledger: SubstrateEvent[] = [];
	readonly entries: MemoryEntry[] = [];
	readonly questions: string[] = [];
	readonly approvals: number[] = [];
	readonly substrate: Record<string, unknown> = {};
	private sequence = 0;

	constructor() {
		const bus = {
			ask: async (input: { question_id: string }) => {
				if (!this.questions.includes(input.question_id)) this.questions.push(input.question_id);
				return { item: input, deduped: false };
			},
		};
		Object.assign(this.substrate, {
			index: {
				listSkills: async () => this.rows.map((entry) => ({ ...entry })),
				htilBus: () => bus,
				readEntry: async (id: string) => this.entries.find((entry) => entry.id === id) ?? null,
				searchMemoryPage: async (search: { subjectPrefix?: string }) => ({
					entries: this.entries.filter((entry) => entry.subject?.startsWith(search.subjectPrefix ?? "") && !entry.superseded_by),
					next: null,
				}),
			},
			teachablesForSurface: async (surface: string) => this.entries.filter((entry) => entry.writer === surface && entry.subject?.startsWith("teachable:") && !entry.superseded_by),
			memoryForget: async (request: { entry_ids: string[] }) => {
				for (const entry of this.entries) if (request.entry_ids.includes(entry.id)) entry.superseded_by = forgetMarker(`fg_${"0".repeat(26)}`);
				return {};
			},
			approveSkill: async (request: { name: string; pr_number: number; decision: string }) => {
				const held = this.rows.find((entry) => entry.name === request.name && entry.pr_number === request.pr_number);
				const to = request.decision === "approve" ? "approved" : request.decision === "retire" ? "retired" : "declined";
				if (held?.state === to) return { status: "exists" };
				this.approvals.push(request.pr_number);
				if (held) held.state = to;
				else this.rows.push(row({ name: request.name, pr_number: request.pr_number, state: to }));
				return { status: to };
			},
		});
	}

	pr(number: number, over: Partial<PullRequest> = {}): void {
		this.prs.set(number, { state: "OPEN", mergeSha: null, headSha: sha(1000 + number), firstSha: sha(1000 + number), files: [], ...over });
	}

	tree(commit: string, name: string, files: Record<string, string>): void {
		const at = this.trees.get(commit) ?? new Map<string, Record<string, string>>();
		at.set(name, files);
		this.trees.set(commit, at);
	}

	entry(id: string, subject: string, text: string, writer: Surface = "omp"): MemoryEntry {
		const created = new Date(this.time).toISOString();
		const entry: MemoryEntry = { id, scope: `agent:${writer}`, kind: "fact", text, writer, subject, actor: "agent", trust: "observed" as MemoryEntry["trust"], ttl: "permanent", created, version: 1, entry_hash: sha64(1), needs_reverification: false };
		this.entries.push(entry);
		return entry;
	}

	/** A ledger event as `writer` appended it. */
	event(writer: Writer | null, action: string, payload: Record<string, unknown> = {}, over: Partial<SubstrateEvent> = {}): SubstrateEvent {
		this.sequence += 1;
		const event: SubstrateEvent = {
			id: `evt_${this.sequence}`,
			ts: new Date(this.time).toISOString(),
			surface: writer === null || writer === "server" ? "omp" : writer,
			session_id: null,
			graph_id: null,
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: null,
			branch: null,
			actor: "agent",
			kind: "note",
			summary: action,
			payload: { action, ...payload, ...(writer === null ? {} : { [WRITER_FIELD]: writer }) },
			hash: "",
			prev: null,
			...over,
		};
		this.ledger.push(event);
		return event;
	}

	readonly library: SkillLibrary = {
		pr: async (number) => {
			this.up();
			const pr = this.prs.get(number);
			if (!pr) throw new Error(`no pull request ${number}`);
			return pr;
		},
		mainSha: async () => {
			this.up();
			return this.main;
		},
		names: async (commit) => {
			this.up();
			return [...(this.trees.get(commit)?.keys() ?? [])];
		},
		tree: async (commit, name): Promise<Tree> => {
			this.up();
			return new Map(Object.entries(this.trees.get(commit)?.get(name) ?? {}));
		},
		file: async (commit, name, path) => {
			this.up();
			return this.trees.get(commit)?.get(name)?.[path] ?? null;
		},
		introduced: async (name) => this.introducedBy.get(name) ?? null,
		contains: async (commit, ancestor) => commit >= ancestor,
	};

	private up(): void {
		if (this.libraryDown) throw new Error("mirror unreadable");
	}

	harness(options: Omit<TestHarnessOptions, "substrate" | "ledger" | "now"> = {}): TestHarness {
		const embedder = () => ({
			// Words as dimensions: texts that share most words score high.
			embed: async (texts: readonly string[]) => {
				if (this.teiDown) return { ok: false as const, reason: "unreachable" as never };
				const vectors = texts.map((text) => {
					const vector = new Float32Array(256);
					for (const word of text.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
						let slot = 0;
						for (const char of word) slot = (slot * 31 + char.charCodeAt(0)) % 256;
						vector[slot] = (vector[slot] ?? 0) + 1;
					}
					return vector;
				});
				return { ok: true as const, vectors };
			},
		});
		return testHarness(skillsModules(() => this.library, embedder as never), { ...options, now: () => new Date(this.time), ledger: this.ledger, substrate: this.substrate as Partial<Substrate> });
	}
}

export function ok<D>(outcome: Outcome<D>): Outcome<D> & { ok: true } {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome;
}
