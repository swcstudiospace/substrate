/** Schemas, reads and gates the planning surface's features share. */
import { z } from "zod";
import { authorizeMemoryScope, canonicalMemoryScope, type MemoryAccess } from "../../../memory-scope.ts";
import { inChainOrder } from "../../../event.ts";
import { authorizeRepo } from "../../../repo-scope.ts";
import type { GraphView, SubstrateEvent, Surface } from "../../../types.ts";
import { foldVerdicts, VERDICT_RECORD_ACTION, VERDICT_SESSION } from "../../../verdict-graph.ts";
import { walkLedger, walkRecords, type Actor, type FeatureDeps, type FeatureId, type FeatureRecord, type ServerContext } from "../../engine/types.ts";

/** An identifier: no `|`, which separates the parts of a record key. */
export const Id = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@#-]+$/);
export const Short = z.string().min(1).max(400);
export const RepoName = z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const Empty = z.strictObject({});
/** A memory scope such as `repo:<name>` or `graph:<id>`. */
export const Scope = z.string().min(3).max(200);
/** A planning document or section id, as the co-edit service accepts it. */
export const DocId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
export const SectionText = z.string().min(1).max(4000);

export const sha256 = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");
export const digestOf = (value: unknown): string => sha256(JSON.stringify(value));
export const isoAfter = (context: Pick<ServerContext, "deps">, seconds: number): string => new Date(context.deps.now().getTime() + seconds * 1000).toISOString();
export const isPast = (context: Pick<ServerContext, "deps">, iso: string): boolean => context.deps.now().getTime() >= Date.parse(iso);

export async function allRecords<D>(context: ServerContext, feature: FeatureId, filter: { state?: string | readonly string[]; keyPrefix?: string; repo?: string } = {}): Promise<FeatureRecord<D>[]> {
	const records: FeatureRecord<D>[] = [];
	for await (const record of walkRecords<D>(context, feature, filter, 1_000_000)) records.push(record);
	return records;
}

export function graphIndex(deps: FeatureDeps): NonNullable<FeatureDeps["substrate"]["index"]> {
	const index = deps.substrate.index;
	if (index === null || index === undefined) throw new Error("the index is not configured");
	return index;
}

export const graphView = (deps: FeatureDeps, graphId: string): Promise<GraphView | null> => graphIndex(deps).getGraph(graphId);

/** Node states that need no further work. */
export const TERMINAL: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);
export const allTerminal = (graph: GraphView): boolean => graph.nodes.length > 0 && graph.nodes.every((node) => node.state !== null && TERMINAL.has(node.state));

export const repoGranted = (deps: FeatureDeps, surface: Surface, repo: string): boolean => authorizeRepo(deps.config.repoScope, surface, repo).ok;

export async function graphGranted(deps: FeatureDeps, actor: Actor, graphId: string): Promise<boolean> {
	return actor.isServer || (await deps.substrate.scopedGraphRefusal("dataplane_act", actor.surface, graphId)) === null;
}

/** Whether `surface` holds a claim on any node of the graph: it may not lift what judges its own landings. */
export const holdsClaim = (graph: GraphView | null, surface: Surface): boolean => graph?.nodes.some((node) => node.claimed_by === surface) ?? false;

/** Whether `surface` holds `access` on a memory scope, by the same rule as the memory gate. */
export function scopeAccess(deps: FeatureDeps, surface: Surface, scope: string, access: MemoryAccess): boolean {
	const canonical = canonicalMemoryScope(scope);
	return canonical !== null && authorizeMemoryScope(deps.substrate.memoryScopeView?.() ?? deps.config.memoryScope, surface, canonical, access).ok;
}

export interface SectionNow {
	readonly version: number;
	readonly text: string;
	readonly writer: string;
}

/** The standing section, null when none exists; throws when the co-edit service cannot answer. */
export async function readSection(deps: FeatureDeps, surface: Surface, scope: string, doc: string, section: string): Promise<SectionNow | null> {
	const reply = await deps.substrate.planningSectionRead(surface, { scope, doc, section });
	if (reply.status === 404) return null;
	const { version, text, writer } = reply.body;
	if (reply.status !== 200 || typeof version !== "number" || typeof text !== "string") throw new Error(`the section cannot be read: ${String(reply.body["error"] ?? reply.status)}`);
	return { version, text, writer: typeof writer === "string" ? writer : "" };
}

/** `written` is null when the store could not say (retry later); otherwise whether it took the write. */
export async function writeSection(
	deps: FeatureDeps,
	surface: Surface,
	ref: { scope: string; doc: string; section: string },
	text: string,
	expected: number | null,
	idempotencyKey: string,
): Promise<{ written: boolean | null; problem: string }> {
	const reply = await deps.substrate.planningSectionWrite(surface, { ...ref, text, ...(expected === null ? {} : { expected_version: expected }), idempotency_key: idempotencyKey });
	const problem = String(reply.body["problem"] ?? reply.body["reason"] ?? reply.body["error"] ?? "");
	return { written: reply.status === 200 ? true : reply.status >= 500 ? null : false, problem };
}

export const field = (event: SubstrateEvent, name: string): string | null => {
	const value = event.payload[name];
	return typeof value === "string" && value !== "" ? value : null;
};
export const actionOf = (event: SubstrateEvent): string | null => event.action ?? field(event, "action");

/** An event a feature words itself: a catalogue event of a move no single action stands for. */
export async function announce(context: ServerContext, action: string, key: string, extra: { repo?: string | null; graphId?: string; ts?: string; payload?: Record<string, unknown>; dedupe: string }): Promise<void> {
	const result = await context.deps.substrate.emit(
		{
			surface: "substrate",
			kind: "note",
			summary: `${action} ${key}`.slice(0, 400),
			action,
			...(extra.repo === undefined || extra.repo === null ? {} : { repo: extra.repo }),
			...(extra.graphId === undefined ? {} : { graph_id: extra.graphId }),
			...(extra.ts === undefined ? {} : { ts: extra.ts }),
			payload: { action, key, ...extra.payload },
			idempotency_key: `dataplane.${sha256(`${action}|${extra.dedupe}`).slice(0, 40)}`,
		},
		{ writer: "server" },
	);
	if (!result.stored && result.buffered !== true) throw new Error(`the ledger did not store ${action}: ${result.error ?? "unknown"}`);
}

export const FINDINGS_ID = "CF-PLANNING-13";

/** Brings the records of the old provenance chain over, in chain order; a record already here is left as it stands. */
export async function importChain(context: ServerContext): Promise<{ imported: number; skipped: number }> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(context.deps, { session_id: VERDICT_SESSION, action: VERDICT_RECORD_ACTION }, 1_000_000)) events.push(event);
	const ordered = inChainOrder(events);
	const graph = foldVerdicts(ordered.map((event) => ({ surface: event.surface, ts: event.ts, payload: event.payload })));
	let imported = 0;
	let skipped = ordered.length - graph.nodes.size;
	const known = graph.nodes.size === 0 ? new Set<string>() : new Set((await allRecords<unknown>(context, FINDINGS_ID)).map((record) => record.key));
	for (const node of graph.nodes.values()) {
		if (known.has(node.ref)) continue;
		const { status: _s, targets, node_kind, ...rest } = node;
		const made = await context.features.create(FINDINGS_ID, { ...rest, node_kind, ...(node_kind === "fix" ? { fixes: targets } : node_kind === "rereview" ? { of: targets } : {}) });
		if (made.ok) imported += 1;
		else skipped += 1;
	}
	const last = ordered.at(-1);
	if (imported > 0 && last !== undefined) await announce(context, "planning.verdict.imported", "history", { dedupe: last.id, payload: { importedThrough: last.id, imported, skipped } });
	return { imported, skipped };
}
