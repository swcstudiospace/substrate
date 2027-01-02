/**
 * The work-drift redirect limits on disk, beside the SLO checkpoint, so a restart does not annotate a stalled item again
 * inside its window. Only entries still inside the window are written.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { WorkItemMemory } from "./work-drift.ts";

const STATES: Record<WorkItemMemory["state"], true> = { pending: true, in_progress: true, completed: true, blocked: true, drifting: true, steered: true };

export function workDriftStatePath(sloCheckpointPath: string | null): string | null {
	return sloCheckpointPath === null ? null : join(dirname(sloCheckpointPath), "work-drift.json");
}

/** A missing file is an empty map; an unreadable or malformed one rejects with a short reason. */
export async function readWorkDriftState(path: string): Promise<Map<string, WorkItemMemory>> {
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (cause) {
		if ((cause as NodeJS.ErrnoException).code === "ENOENT") return new Map();
		throw cause;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error("not JSON");
	}
	const file = parsed as { version?: unknown; items?: unknown } | null;
	if (file?.version !== 1) throw new Error("version is not 1");
	if (!Array.isArray(file.items)) throw new Error("items is not a list");
	const memory = new Map<string, WorkItemMemory>();
	for (const row of file.items as unknown[]) {
		const [key, value] = Array.isArray(row) ? (row as unknown[]) : [];
		const held = value as Partial<WorkItemMemory> | null | undefined;
		if (typeof key !== "string" || typeof held?.state !== "string" || !Object.hasOwn(STATES, held.state) || typeof held.since !== "string" || !Number.isFinite(held.steeredAtMs)) {
			throw new Error("malformed item");
		}
		memory.set(key, { state: held.state as WorkItemMemory["state"], since: held.since, steeredAtMs: held.steeredAtMs as number });
	}
	return memory;
}

/** Writes `<path>.part`, then renames it over `path`. Errors propagate. */
export async function writeWorkDriftState(path: string, memory: Iterable<readonly [string, WorkItemMemory]>, nowMs: number, redirectEveryMs: number): Promise<void> {
	const items: [string, WorkItemMemory][] = [];
	for (const [key, { state, since, steeredAtMs }] of memory) {
		if (steeredAtMs !== null && nowMs - steeredAtMs < redirectEveryMs) items.push([key, { state, since, steeredAtMs }]);
	}
	await writeFile(`${path}.part`, JSON.stringify({ version: 1, items }), { encoding: "utf8", mode: 0o600 });
	await rename(`${path}.part`, path);
}
