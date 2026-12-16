/**
 * Causal recall enrichment (MF10).
 *
 * From a recall hit's ledger reference, walk at most two hops of event → decision → outcome and render the verified part as
 * `because:` lines. Every event is verified by hash: its stored hash must be the hash of its content, and an event's
 * `prev` must name the stored hash of the event before it. A decision is linked by its exact idempotency key. A link that
 * does not verify ends the walk with `chain: broken`; nothing past it is inferred.
 *
 * Reads are fail-open: a read that errors or misses its deadline yields `unavailable`, which renders no lines.
 */
import { utf8Bytes } from "./brief-profile.ts";
import { eventHash } from "./event.ts";
import type { AndaDecisionLinkRow } from "./greptime.ts";
import type { SubstrateEvent } from "./types.ts";

/** The most hops a walk takes from its root: event → decision → outcome. */
export const CAUSAL_MAX_HOPS = 2;
/** The byte budget for every `because:` line of one reply, UTF-8, newlines included. */
export const MAX_BECAUSE_BYTES = 2048;
/** The most memory entries one search walks: each walk is a few ledger reads. */
export const CAUSAL_MAX_ROOTS = 5;
/** The wait for one walk's reads. The walks run together, so this bounds the whole enrichment. */
export const CAUSAL_DEADLINE_MS = 250;
const MAX_LABEL_CHARS = 120;
const HASH = /^[0-9a-f]{64}$/;
const BROKEN_LINE = "chain: broken";

/** Where a walk starts: a ledger event by id, or an Anda decision by its idempotency key. */
export type CausalRoot = { kind: "event"; id: string } | { kind: "decision"; idempotencyKey: string };

export type CausalNode = { kind: "event"; id: string; hash: string } | { kind: "decision"; idempotencyKey: string } | { kind: "outcome"; txRef: string };

export type CausalChain = { status: "verified"; nodes: CausalNode[] } | { status: "broken"; nodes: CausalNode[]; reason: string } | { status: "unavailable" };

/** The reads a walk makes. Greptime's client satisfies the decision read; the event reads map rows with `rowToEvent`. */
export interface CausalReader {
	eventById(id: string): Promise<SubstrateEvent | null>;
	eventByHash(hash: string): Promise<SubstrateEvent | null>;
	decisionByKey(idempotencyKey: string): Promise<AndaDecisionLinkRow | null>;
}

export interface CausalOptions {
	/** Hops from the root, capped at {@link CAUSAL_MAX_HOPS}. */
	maxDepth?: number;
	/** The whole walk's budget: every read shares it, and a read still running when it ends is unavailable. */
	deadlineMs: number;
}

class ReadUnavailable extends Error {}

/** Whether an event's stored hash is the hash of its content. */
function hashHolds(event: SubstrateEvent): boolean {
	const { hash, ...rest } = event;
	return HASH.test(hash) && eventHash(rest) === hash;
}

/** `read` settled, or failed as unavailable: it errors, or it has not settled when the remaining budget runs out. */
async function within<T>(read: Promise<T>, remainingMs: number): Promise<T> {
	const expiry = Promise.withResolvers<never>();
	const timer = setTimeout(() => expiry.reject(new ReadUnavailable("deadline")), Math.max(0, remainingMs));
	try {
		return await Promise.race([read, expiry.promise]);
	} catch {
		throw new ReadUnavailable("read");
	} finally {
		clearTimeout(timer);
	}
}

/** The step a walk is standing on: an event whose hash has verified, or a decision whose key has matched. */
type Step = { kind: "event"; event: SubstrateEvent } | { kind: "decision"; row: AndaDecisionLinkRow };

/** Walk one hop from `step`: the next node and step, `null` at the end of the chain, or a broken reason. */
async function nextHop(step: Step, reader: CausalReader, remaining: () => number): Promise<{ node: CausalNode; step: Step | null } | { broken: string } | null> {
	if (step.kind === "decision") {
		if (step.row.tx_ref === null) return null;
		return { node: { kind: "outcome", txRef: step.row.tx_ref }, step: null };
	}
	const { event } = step;
	const key = event.payload.idempotency_key;
	if (typeof key === "string" && key.length > 0) {
		const row = await within(reader.decisionByKey(key), remaining());
		if (row === null) return { broken: "the decision the event names is not recorded" };
		if (row.idempotency_key !== key) return { broken: "the decision the event names does not carry its key" };
		return { node: { kind: "decision", idempotencyKey: key }, step: { kind: "decision", row } };
	}
	if (event.prev === null) return null;
	const previous = await within(reader.eventByHash(event.prev), remaining());
	if (previous === null) return { broken: "the event before this one is not in the ledger" };
	if (previous.hash !== event.prev) return { broken: "the event before this one does not carry the hash this one names" };
	if (!hashHolds(previous)) return { broken: "the event before this one no longer hashes to its stored hash" };
	return { node: { kind: "event", id: previous.id, hash: previous.hash }, step: { kind: "event", event: previous } };
}

/**
 * The verified chain from `root`, at most `maxDepth` hops long. A root that does not resolve, a hash that does not hold or a
 * link that does not match is `broken`, and the nodes before it stay as verified. A read that fails or runs out of time is
 * `unavailable`. Never throws.
 */
export async function buildCausalChain(root: CausalRoot, reader: CausalReader, options: CausalOptions): Promise<CausalChain> {
	const maxDepth = Math.min(Math.max(0, Math.floor(options.maxDepth ?? CAUSAL_MAX_HOPS)), CAUSAL_MAX_HOPS);
	const deadlineAt = Date.now() + options.deadlineMs;
	const remaining = (): number => deadlineAt - Date.now();
	try {
		const nodes: CausalNode[] = [];
		let step: Step;
		if (root.kind === "event") {
			const event = await within(reader.eventById(root.id), remaining());
			if (event === null) return { status: "broken", nodes, reason: "the referenced event is not in the ledger" };
			if (!hashHolds(event)) return { status: "broken", nodes, reason: "the event no longer hashes to its stored hash" };
			nodes.push({ kind: "event", id: event.id, hash: event.hash });
			step = { kind: "event", event };
		} else {
			const row = await within(reader.decisionByKey(root.idempotencyKey), remaining());
			if (row === null) return { status: "broken", nodes, reason: "the referenced decision is not recorded" };
			if (row.idempotency_key !== root.idempotencyKey) return { status: "broken", nodes, reason: "the referenced decision does not carry its key" };
			nodes.push({ kind: "decision", idempotencyKey: row.idempotency_key });
			step = { kind: "decision", row };
		}
		for (let hop = 0; hop < maxDepth; hop += 1) {
			const next = await nextHop(step, reader, remaining);
			if (next === null) break;
			if ("broken" in next) return { status: "broken", nodes, reason: next.broken };
			nodes.push(next.node);
			if (next.step === null) break;
			step = next.step;
		}
		return { status: "verified", nodes };
	} catch {
		return { status: "unavailable" };
	}
}

/** One node as a short label. The ids come from the ledger, so whitespace folds and the label is clipped. */
function label(node: CausalNode): string {
	const fold = (text: string): string => {
		const flat = text.replace(/\s+/g, " ").trim();
		return flat.length > MAX_LABEL_CHARS ? `${flat.slice(0, MAX_LABEL_CHARS - 1)}…` : flat;
	};
	if (node.kind === "event") return `event ${fold(node.id)}`;
	if (node.kind === "decision") return `decision ${fold(node.idempotencyKey)}`;
	return `outcome ${fold(node.txRef)}`;
}

/**
 * The lines one chain renders: `because: event … -> decision … -> outcome …` for a verified chain with a cause, and
 * `chain: broken` after the verified part when a link did not verify. A chain with no cause, or an unavailable one, renders
 * nothing.
 */
export function renderBecauseLines(chain: CausalChain): string[] {
	if (chain.status === "unavailable") return [];
	const path = chain.nodes.map(label).join(" -> ");
	if (chain.status === "broken") return chain.nodes.length > 1 ? [`because: ${path}`, BROKEN_LINE] : [BROKEN_LINE];
	return chain.nodes.length > 1 ? [`because: ${path}`] : [];
}

/**
 * Keep the whole units that fit `maxBytes` UTF-8 bytes in order, and empty the rest. A unit is one chain's lines: a chain is
 * kept entirely or not at all, so a reader never sees part of one.
 */
export function fitBecauseUnits(units: readonly (readonly string[])[], maxBytes: number = MAX_BECAUSE_BYTES): string[][] {
	let used = 0;
	return units.map((unit) => {
		const size = unit.reduce((total, line) => total + utf8Bytes(line) + 1, 0);
		if (unit.length === 0 || used + size > maxBytes) return [];
		used += size;
		return [...unit];
	});
}
