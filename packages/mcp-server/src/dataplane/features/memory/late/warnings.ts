/** CF-MEMORY-28: the warning about a call is recalled just before the call, under a short deadline, once. */
import { z } from "zod";
import { recallBank } from "../../../../planes/hindsight.ts";
import { redact } from "../../../../redact.ts";
import { isGuestSurface } from "../../../../types.ts";
import type { PreActionWarning } from "../../../catalogue/memory.ts";
import { treeBankName } from "../../../bank-tree.ts";
import { action, creation, feature } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { shortHash, tokens, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-28";
export const WARNING_DEADLINE_MS = 800;
const THRESHOLD = 0.5;

interface Warning {
	readonly id: string;
	readonly text: string;
}

type WarningData = PreActionWarning & { readonly sessionId: string; readonly call: string; readonly warnings: readonly Warning[] };

/** How much of the call's own words a warning repeats. */
function score(call: string, warning: string): number {
	const wanted = tokens(call);
	if (wanted.size === 0) return 0;
	const found = tokens(warning);
	let shared = 0;
	for (const word of wanted) if (found.has(word)) shared += 1;
	return shared / wanted.size;
}

export function warningModule(ports: LatePorts) {
	/** Matching warnings, or none when Hindsight is absent, fails or is slower than the deadline. */
	async function match(call: string): Promise<Warning[]> {
		const config = ports.hindsight();
		if (config === null) return [];
		const found = await recallBank(config, treeBankName(ports.prefix(), "warnings"), { query: call }, ports.fetchImpl, WARNING_DEADLINE_MS).catch(() => null);
		if (found?.ok !== true) return [];
		return found.value.filter((hit) => score(call, hit.text) >= THRESHOLD).map((hit) => ({ id: hit.document_id ?? hit.id, text: redact(hit.text).slice(0, 1000) }));
	}

	return feature<WarningData>({
		id: ID,
		create: creation({
			role: "surface",
			input: z.object({ sessionId: z.string().min(1).max(128), tool: z.string().min(1).max(100), args: z.string().max(4000) }),
			key: (input) => shortHash(`${input.sessionId}|${input.tool}|${redact(input.args)}`),
			guard: ({ actor }) => (isGuestSurface(actor.surface) ? "a guest cannot read the warnings bank" : null),
			data: ({ input }) => {
				const args = redact(input.args);
				return { sessionId: input.sessionId, tool: input.tool, argsFingerprint: shortHash(args), call: `${input.tool} ${args}`.slice(0, 1000), warningEntryIds: [], deliveredBeforeCall: false, warnings: [] };
			},
		}),
		actions: {
			present: action<WarningData, unknown>({
				from: ["IDLE"],
				to: "MATCHING",
				role: "owner",
				input: z.unknown(),
				effect: async (context) => {
					const warnings = await match(context.moved.data.call);
					await context.features.act(ID, context.record.key, warnings.length > 0 ? "warn" : "skip", { warnings });
				},
			}),
			warn: action<WarningData, { warnings: Warning[] }>({
				from: ["MATCHING"],
				to: "WARNED",
				role: "server",
				input: z.object({ warnings: z.array(z.object({ id: z.string().max(200), text: z.string().max(1000) })).max(10) }),
				guard: ({ record, input }) => (input.warnings.some((warning) => score(record.data.call, warning.text) >= THRESHOLD) ? null : "no warning scores above the threshold"),
				data: ({ record, input }) => ({ ...record.data, warnings: input.warnings, warningEntryIds: input.warnings.map((warning) => warning.id), deliveredBeforeCall: true }),
				event: "memory.warning.delivered",
			}),
			skip: action<WarningData, unknown>({ from: ["MATCHING"], to: "SKIPPED", role: "server", input: z.unknown() }),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const record of await allRecords(context, ID, { state: "MATCHING" })) {
					if (context.deps.now().getTime() - Date.parse(record.updatedAt) > WARNING_DEADLINE_MS) await context.features.act(ID, record.key, "skip");
				}
			},
		},
	});
}
