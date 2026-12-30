/** CF-SUBSTRATE-12: an answer composed from several planes says which of them it lacks. */
import { z } from "zod";
import { within } from "../../../fabric/gather.ts";
import type { ResponseCompleteness } from "../../catalogue/substrate.ts";
import { action, creation, feature } from "../../engine/types.ts";
import type { FeatureApi, FeatureModule } from "../../engine/types.ts";
import { ident } from "./shared.ts";

const ID = "CF-SUBSTRATE-12";

/** The closed set of reasons: no hostnames and no error text. */
export type MissingReason = "down" | "skipped" | "timeout";

interface CompletenessData extends ResponseCompleteness {
	readonly consulted: readonly string[];
}

const plane = ident(64);
const outcomes = z
	.object({ outcomes: z.array(z.object({ plane, status: z.enum(["ok", "down", "skipped", "timeout"]) }).strict()).max(32) })
	.strict();
type Outcomes = z.infer<typeof outcomes>;

/** A reason the outcomes do not cover exactly the consulted planes, or null. */
function uncovered(data: CompletenessData, input: Outcomes): string | null {
	const answered = input.outcomes.map((outcome) => outcome.plane).sort();
	const consulted = [...data.consulted].sort();
	return answered.length === consulted.length && answered.every((name, at) => name === consulted[at]) ? null : "every consulted plane needs one outcome";
}

export const COMPLETENESS_MODULE: FeatureModule = feature<CompletenessData>({
	id: ID,
	create: creation({
		role: "server",
		input: z.object({ requestId: ident(128), planes: z.array(plane).max(32) }).strict(),
		key: (input) => input.requestId,
		data: ({ input }) => ({ requestId: input.requestId, consulted: input.planes, missingPlanes: [] }),
	}),
	actions: {
		complete: action({
			from: ["COMPOSING"],
			to: "COMPLETE",
			role: "server",
			input: outcomes,
			guard: ({ record, input }) => uncovered(record.data, input) ?? (input.outcomes.every((outcome) => outcome.status === "ok") ? null : "a plane did not answer"),
		}),
		partial: action({
			from: ["COMPOSING"],
			to: "PARTIAL",
			role: "server",
			input: outcomes,
			event: "substrate.response.partial",
			guard: ({ record, input }) => uncovered(record.data, input) ?? (input.outcomes.some((outcome) => outcome.status !== "ok") ? null : "every plane answered"),
			data: ({ record, input }) => ({
				...record.data,
				missingPlanes: input.outcomes.filter((outcome) => outcome.status !== "ok").map((outcome) => ({ plane: outcome.plane, reason: outcome.status })),
			}),
		}),
	},
});

export interface PlaneRead<T> {
	readonly plane: string;
	/** Absent when the plane was not consulted, for example because it is switched off. */
	readonly read?: () => Promise<T>;
}

export interface Composed<T> {
	readonly state: "COMPLETE" | "PARTIAL";
	readonly missingPlanes: readonly { readonly plane: string; readonly reason: MissingReason }[];
	/** What each answering plane returned; an empty answer is an answer. */
	readonly answers: ReadonlyMap<string, T>;
}

/**
 * Reads every plane under one deadline and declares what is missing. The declaration is computed here, in process;
 * recording it is best effort and never delays or changes the answer.
 */
export async function composeWithCompleteness<T>(features: FeatureApi, requestId: string, sources: readonly PlaneRead<T>[], deadlineMs: number): Promise<Composed<T>> {
	const answers = new Map<string, T>();
	const results = await Promise.all(
		sources.map(async ({ plane, read }) => {
			if (read === undefined) return { plane, status: "skipped" as const };
			const answer = await within(read, deadlineMs);
			if (answer.ok) {
				answers.set(plane, answer.value);
				return { plane, status: "ok" as const };
			}
			return { plane, status: answer.reason === "timeout" ? ("timeout" as const) : ("down" as const) };
		}),
	);
	const missingPlanes = results.flatMap(({ plane, status }) => (status === "ok" ? [] : [{ plane, reason: status }]));
	const state = missingPlanes.length === 0 ? "COMPLETE" : "PARTIAL";
	try {
		await features.create(ID, { requestId, planes: sources.map((source) => source.plane) });
		await features.act(ID, requestId, state === "COMPLETE" ? "complete" : "partial", { outcomes: results });
	} catch {
		// The caller still gets the declaration.
	}
	return { state, missingPlanes, answers };
}
