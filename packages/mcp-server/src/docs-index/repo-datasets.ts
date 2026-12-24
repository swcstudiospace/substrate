/**
 * Which datasets a caller's repository owns, so the documents leg of memory recall can stay inside it (ADR 0029). A planning
 * dataset is named after its checkout's directory, which need not be its repository's name, so each checkout's `origin` is
 * read once.
 */
import { datasetIdentity } from "../dataset-identity.ts";
import type { PlanningDatasetRegistry } from "../docs-datasets.ts";
import { repoOf } from "../planning/checkout.ts";
import type { PlanningCheckout } from "../planning/config.ts";
import type { PlanningFs } from "../planning/index.ts";

/** `owner/name` (lower case) of each checkout's origin to the datasets those checkouts file under. Never throws. */
export async function datasetsByOrigin(checkouts: readonly PlanningCheckout[], registry: Promise<PlanningDatasetRegistry>, fs: PlanningFs): Promise<ReadonlyMap<string, readonly string[]>> {
	const { datasetOf } = await registry;
	const byOrigin = new Map<string, Set<string>>();
	for (const checkout of checkouts) {
		const found = await repoOf(fs, checkout.root).catch(() => null);
		if (found === null || found.state !== "known") continue;
		const key = found.repo.toLowerCase();
		const held = byOrigin.get(key) ?? new Set<string>();
		held.add(datasetOf.get(checkout.key) ?? checkout.key);
		byOrigin.set(key, held);
	}
	return new Map([...byOrigin].map(([repo, datasets]) => [repo, [...datasets]]));
}

/**
 * The datasets recall reads for a caller. With no repository named, every known dataset, as `docs_search` reads them. With one,
 * only its own: the datasets of the checkouts whose origin it is, and the dataset whose identity it is (`datasetIdentity`). A
 * shared name is not enough, so another owner's repository of the same name gets none of these pages.
 */
export function recallDatasets(known: readonly string[], repo: string | undefined, origins: ReadonlyMap<string, readonly string[]> = new Map()): readonly string[] {
	if (repo === undefined) return known;
	const asked = repo.toLowerCase();
	const owned = new Set(origins.get(asked) ?? []);
	return known.filter((dataset) => owned.has(dataset) || datasetIdentity(dataset).toLowerCase() === asked);
}
