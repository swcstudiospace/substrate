/** Rules every memory feature shares: the walk over a feature's records, and what a tree bank may hold. */
import type { SubstrateConfig } from "../../../config.ts";
import { canonicalMemoryScope } from "../../../memory-scope.ts";
import { REDACTED, redact } from "../../../redact.ts";
import type { MemoryEntry } from "../../../types.ts";
import { walkRecords, type FeatureFilter, type FeatureId, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { isPrivateScope } from "./early/shared.ts";

/** Every matching record, longest-unchanged first, not just one page. */
export async function allRecords<D = unknown>(context: Pick<ServerContext, "features" | "deps">, feature: FeatureId, filter: Pick<FeatureFilter, "state" | "owner" | "keyPrefix"> = {}): Promise<FeatureRecord<D>[]> {
	const found: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, filter)) found.push(record);
	return found;
}

/** Whether only some surfaces may read what `scope` and `repo` hold: the rule `BankSink` withholds a source by. */
function restricted(config: Pick<SubstrateConfig, "memoryScope" | "repoScope">, scope: string, repo: string | null): boolean {
	const canonical = canonicalMemoryScope(scope);
	if (canonical !== null && config.memoryScope.registry.has(canonical)) return true;
	return config.repoScope.enforced && (repo !== null || canonical?.startsWith("repo:") === true || canonical?.startsWith("graph:") === true);
}

export const scrub = (text: string, pattern: string): string => text.replace(new RegExp(pattern, "g"), REDACTED);

/** `text` with every CF-MEMORY-12 secret rule applied, so no later write puts back what a rewrite removed. */
export async function redactionRules(context: Pick<ServerContext, "features" | "deps">): Promise<(text: string) => string> {
	const patterns = new Set((await allRecords<{ pattern: string }>(context, "CF-MEMORY-12")).map((record) => record.data.pattern));
	return (text) => [...patterns].reduce(scrub, text);
}

/**
 * The one rule for every path that writes into a tree bank, which every surface reads: the entry as the bank may hold
 * it, or null when it is private, restricted to some surfaces, or text the redactor would change.
 */
export async function treeView(context: Pick<ServerContext, "features" | "deps">): Promise<(entry: MemoryEntry) => MemoryEntry | null> {
	const rules = await redactionRules(context);
	const { config } = context.deps;
	return (entry) => {
		if (isPrivateScope(entry.scope) || restricted(config, entry.scope, entry.repo ?? null)) return null;
		if (redact(entry.text) !== entry.text || (entry.subject !== undefined && redact(entry.subject) !== entry.subject)) return null;
		const text = rules(entry.text);
		return text === entry.text ? entry : { ...entry, text };
	};
}
