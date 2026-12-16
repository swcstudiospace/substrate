/**
 * The runtime behind the cognition switches (v1.18 phase 121). It owns the counters, runs the consolidation and reinforcement
 * rounds over injected reads, and is the one place their results are reported from. Every entry point is fail-open and never throws.
 */
import type { NexusPort } from "./anda/port.ts";
import { CalibrationTracker, type CalibrationReport } from "./confidence-calibration.ts";
import type { CognitionSettings } from "./cognition-settings.ts";
import { type ConsolidationReport, type EpisodeEntry, runConsolidation } from "./episode-consolidation.ts";
import { ClassTally, type ClassVerdict, type MemoryClass } from "./memory-class.ts";
import { type PlanHint, planHintFor } from "./plan-hint.ts";
import { type DueReinforcement, type ReinforceClass, dueReinforcements } from "./reinforcement.ts";
import type { MemoryEntry } from "./types.ts";

export interface CognitionStats {
	retainClass: { mode: string; total: number; disagreements: number; counts: Record<MemoryClass, number> };
	consolidation: { mode: string; rounds: number } & ConsolidationReport;
	planHint: { requests: number; hinted: number };
	calibration: CalibrationReport[];
	reinforcement: { enabled: boolean; rounds: number; due: number };
}

export interface CognitionDeps {
	settings: CognitionSettings;
	port: NexusPort;
	/** The most recent live memory entries, newest first. */
	recentEntries(limit: number): Promise<MemoryEntry[]>;
	/** One vector per text, or null when embedding is unavailable. */
	embed(texts: readonly string[]): Promise<number[][] | null>;
	/** Per-kind half-life and utility, or null when no decay state can be read. */
	kindClasses(): Promise<ReadonlyMap<string, ReinforceClass> | null>;
	/** The Nexus space for a writer, or null when the writer has none. */
	spaceFor(writer: string): string | null;
	now(): number;
}

/** Entries read per round: bounds the embed call and the clustering. */
export const CONSOLIDATION_WINDOW = 60;

export class CognitionRuntime {
	private readonly tally = new ClassTally();
	private readonly calibration = new CalibrationTracker();
	private consolidationRounds = 0;
	private readonly consolidated: ConsolidationReport = { groups: 0, planned: 0, observed: 0, refused: 0, failed: 0 };
	private hintRequests = 0;
	private hinted = 0;
	private reinforceRounds = 0;
	private lastDue: DueReinforcement[] = [];
	private readonly scheduled = new Map<string, number>();

	constructor(private readonly deps: CognitionDeps) {}

	noteClass(verdict: ClassVerdict): void {
		this.tally.note(verdict);
	}

	/** NF18: the hint for a granted claim, or null. Counted per request. */
	async hintFor(space: string, node: { linear_identifier: string | null; node_id: string }): Promise<PlanHint | null> {
		if (!this.deps.settings.planHint) return null;
		this.hintRequests += 1;
		const hint = await planHintFor(this.deps.port, { space, node });
		if (hint !== null) this.hinted += 1;
		return hint;
	}

	/** NF19: one feedback verdict against the bandit's belief. */
	observeVerdict(source: string, belief: number, success: 0 | 1): void {
		if (this.deps.settings.calibration) this.calibration.observe(source, belief, success);
	}

	/** NF17: one round. Shadow plans, enforce observes into each writer's own space. Returns the round's report, or null when off. */
	async consolidationRound(): Promise<ConsolidationReport | null> {
		const mode = this.deps.settings.consolidate;
		if (mode === "off") return null;
		const round: ConsolidationReport = { groups: 0, planned: 0, observed: 0, refused: 0, failed: 0 };
		try {
			const recent = await this.deps.recentEntries(CONSOLIDATION_WINDOW);
			if (recent.length === 0) return round;
			const vectors = await this.deps.embed(recent.map((e) => e.text));
			if (vectors === null || vectors.length !== recent.length) return round;
			const byWriter = new Map<string, EpisodeEntry[]>();
			recent.forEach((e, i) => {
				const list = byWriter.get(e.writer) ?? [];
				list.push({ id: e.id, text: e.text, vector: vectors[i] as number[], createdAt: e.created });
				byWriter.set(e.writer, list);
			});
			for (const [writer, entries] of byWriter) {
				const space = this.deps.spaceFor(writer);
				if (space === null) continue;
				const r = await runConsolidation({ mode, entries, space, actor: "substrate", port: this.deps.port });
				for (const k of Object.keys(round) as (keyof ConsolidationReport)[]) round[k] += r[k];
			}
		} catch {
			// fail-open: a round that cannot run reports what it had
		}
		this.consolidationRounds += 1;
		for (const k of Object.keys(round) as (keyof ConsolidationReport)[]) this.consolidated[k] += round[k];
		return round;
	}

	/** NF20: what is due for reinforcement now. Read-only. Remembers when each id was scheduled so the cooldown holds across rounds. */
	async reinforcementDue(limit = 20): Promise<DueReinforcement[]> {
		if (!this.deps.settings.reinforce) return [];
		try {
			const classes = await this.deps.kindClasses();
			if (classes === null || classes.size === 0) return [];
			const recent = await this.deps.recentEntries(500);
			const nowMs = this.deps.now();
			const due = dueReinforcements(recent.map((e) => ({ id: e.id, kind: e.kind, createdMs: Date.parse(e.created) })).filter((c) => Number.isFinite(c.createdMs)), { nowMs, classes, lastScheduledMs: this.scheduled, limit });
			for (const d of due) this.scheduled.set(d.id, nowMs);
			this.reinforceRounds += 1;
			this.lastDue = due;
			return due;
		} catch {
			return [];
		}
	}

	stats(): CognitionStats {
		const s = this.deps.settings;
		return {
			retainClass: { mode: s.retainClass, total: this.tally.total, disagreements: this.tally.disagreements, counts: { ...this.tally.counts } },
			consolidation: { mode: s.consolidate, rounds: this.consolidationRounds, ...this.consolidated },
			planHint: { requests: this.hintRequests, hinted: this.hinted },
			calibration: this.calibration.report(),
			reinforcement: { enabled: s.reinforce, rounds: this.reinforceRounds, due: this.lastDue.length },
		};
	}
}

export const anyCognition = (s: CognitionSettings): boolean => s.retainClass !== "off" || s.consolidate !== "off" || s.planHint || s.calibration || s.reinforce;
