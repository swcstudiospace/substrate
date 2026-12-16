/**
 * The MF28 canary's plane ports and its flag-gated run (v1.17 phase 117). Each port answers the top ids of one recall plane for one
 * query, from the recall call the substrate already makes on that plane. A call that fails or answers nothing usable throws, and
 * the canary counts that plane as unavailable for the run: it is never a regression. The adapters take their recall calls as
 * arguments, so they are pure and tested without a network.
 *
 * {@link runGoldenCanary} is the whole run. Off loads nothing and calls no plane. A missing or invalid golden set is skipped.
 */
import type { NexusResult, RecallInput, RecallOutput } from "./anda/port.ts";
import { type CanaryAlertPort, type CanaryPlane, type CanaryPlanePort, type CanaryRunOutcome, runCanary } from "./canary-golden.ts";
import type { IntentParity } from "./canary-parity.ts";
import type { GoldenSet } from "./canary-golden-set.ts";
import type { HindsightResult, RecallHit as HindsightHit } from "./planes/hindsight.ts";
import type { RagLightragChunk } from "./types.ts";

/** A port for a plane that is not configured: every call is unavailable, with the reason named for the log. */
export function unavailablePlanePort(reason: string): CanaryPlanePort {
	return {
		topIds: async () => {
			throw new Error(reason);
		},
	};
}

/** The anda plane: the concepts of the Nexus recall in the surface's space. A null space (no surface) is unavailable. */
export function andaPlanePort(recall: (input: RecallInput) => Promise<NexusResult<RecallOutput>>, space: string | null): CanaryPlanePort {
	return {
		topIds: async (query, k) => {
			if (space === null) throw new Error("anda: the golden set names no surface");
			const answer = await recall({ space, query, limit: k });
			if (!answer.ok) throw new Error(`anda recall: ${answer.reason}`);
			return answer.value.hits.slice(0, k).map((hit) => hit.concept);
		},
	};
}

/** The hindsight plane: the memory ids of each configured bank, in bank order, first occurrence kept. No bank is unavailable. */
export function hindsightPlanePort(banks: readonly string[], recall: (bank: string, query: string) => Promise<HindsightResult<readonly HindsightHit[]>>): CanaryPlanePort {
	return {
		topIds: async (query, k) => {
			if (banks.length === 0) throw new Error("hindsight: no bank is configured");
			const ids: string[] = [];
			for (const bank of banks) {
				const answer = await recall(bank, query);
				if (!answer.ok) throw new Error(`hindsight recall failed: bank ${bank} ${answer.error.kind}: ${answer.error.message}`);
				for (const hit of answer.value) if (!ids.includes(hit.id)) ids.push(hit.id);
			}
			return ids.slice(0, k);
		},
	};
}

/** The lightrag plane: each chunk's source url, else its title, in the order the plane returned them. */
export function lightragPlanePort(query: (question: string, topK: number) => Promise<readonly RagLightragChunk[]>): CanaryPlanePort {
	return {
		topIds: async (question, k) => {
			const chunks = await query(question, k);
			return chunks
				.map((chunk) => (chunk.sourceUrl.trim() !== "" ? chunk.sourceUrl.trim() : chunk.title.trim()))
				.filter((id) => id !== "")
				.slice(0, k);
		},
	};
}

export interface GoldenCanaryInput {
	/** `SUBSTRATE_CANARY_GOLDEN`, already parsed. Off loads nothing and calls no plane. */
	enabled: boolean;
	/** `SUBSTRATE_CANARY_GOLDEN_FILE`, or null when unset. */
	goldenFile: string | null;
	/** Reads the golden set at a path; `null` when it cannot be used. */
	load: (path: string) => GoldenSet | null;
	/** The plane ports for the set's surface. */
	planes: (surface: string | null) => Readonly<Record<CanaryPlane, CanaryPlanePort>>;
	/** The alert path; null publishes nothing. */
	alerts: CanaryAlertPort | null;
	/** The deadline for each plane's sweep, in ms. */
	deadlineMs: number;
	/** Names the run; the alert it publishes is idempotent under it. */
	runId: string;
	/** Receives each labelled intent's parity after a run (MF8). A failure is ignored: the run is already measured. */
	onParity?: ((feed: IntentParity) => Promise<void>) | undefined;
}

export type GoldenCanaryOutcome = { state: "skipped"; reason: "off" | "no-golden-set" } | CanaryRunOutcome;

/** One golden-set canary run. Never throws: the canary itself never rejects, and a set that does not load is a skip. */
export async function runGoldenCanary(input: GoldenCanaryInput): Promise<GoldenCanaryOutcome> {
	if (!input.enabled) return { state: "skipped", reason: "off" };
	if (input.goldenFile === null) return { state: "skipped", reason: "no-golden-set" };
	const set = input.load(input.goldenFile);
	if (set === null) return { state: "skipped", reason: "no-golden-set" };
	const outcome = await runCanary({ golden: set.rows, planes: input.planes(set.surface), alerts: input.alerts }, input.deadlineMs, { enabled: true, runId: input.runId });
	if (outcome.state === "ran" && input.onParity !== undefined) {
		for (const feed of outcome.parity) await input.onParity(feed).catch(() => undefined);
	}
	return outcome;
}

/** The nightly cadence of the MF28 canary. */
export const CANARY_INTERVAL_MS = 86_400_000;
/** The deadline for one plane's sweep of the golden set, in ms. A plane that misses it is unavailable for the run. */
export const CANARY_PLANE_DEADLINE_MS = 60_000;
