/** Helpers shared by the substrate data plane features (CF-SUBSTRATE-01..12). */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { FeatureApi, FeatureDeps, FeatureId, FeatureRecord } from "../../engine/types.ts";

/** An identifier safe inside a record key: the key separator `|` is not allowed. */
export function ident(max: number): z.ZodString {
	return z.string().min(1).max(max).regex(/^[A-Za-z0-9_.:/-]+$/);
}

export const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** The input of an action that takes none. */
export const noInput = z.object({}).strict().optional();

export function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/** JSON with object keys sorted, so equal values hash equally. */
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value)
			.filter(([, entry]) => entry !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : 1));
		return `{${entries.map(([name, entry]) => `${JSON.stringify(name)}:${canonical(entry)}`).join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}

const PAGE = 500;
const MAX_PAGES = 20;

/** Every record of `feature` whose key starts with `keyPrefix`, typed with its data, most recently updated first. */
export async function listByPrefix<D>(features: FeatureApi, feature: FeatureId, keyPrefix = ""): Promise<FeatureRecord<D>[]> {
	const records: FeatureRecord<D>[] = [];
	for (let pages = 0; pages < MAX_PAGES; pages += 1) {
		const after = records.at(-1);
		const page = await features.list<D>(feature, { ...(keyPrefix === "" ? {} : { keyPrefix }), limit: PAGE, ...(after === undefined ? {} : { after }) });
		records.push(...page);
		if (page.length < PAGE) break;
	}
	return records;
}

/** Whether the ledger answers, so that an event emitted now is not lost. */
export type LedgerProbe = (deps: FeatureDeps) => Promise<boolean>;

export const ledgerAnswers: LedgerProbe = async (deps) => {
	try {
		await deps.ledger({ limit: 1 });
		return true;
	} catch {
		return false;
	}
};
