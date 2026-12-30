/**
 * Which ct2 leaf banks a ledger event, memory entry or tool receipt belongs in (ADR 0033, decision 5). Pure.
 */
import type { MemoryEntry, MemoryKind, SubstrateEvent } from "../types.ts";
import type { LeafKey } from "./bank-tree.ts";
import { memberForTool, type ContinuumMember } from "./contracts.ts";
import { captureOf } from "./receipts.ts";

export function routeReceipt(member: ContinuumMember | null): LeafKey[] {
	return member === null ? ["tools"] : [member, "tools"];
}

const KIND_LEAVES: Readonly<Record<MemoryKind, LeafKey>> = {
	decision: "decisions",
	warning: "warnings",
	handoff: "handoffs",
	todo: "plans",
	fact: "facts",
};

/** A subject under one of these prefixes goes to that leaf instead of its kind's. */
const SUBJECT_LEAVES: ReadonlyArray<readonly [string, LeafKey]> = [
	["lessons:", "lessons-learnt"],
	["teachable:", "teachable-moments"],
	["research:", "research"],
	["docs:", "docs"],
];

/** The one leaf a memory entry belongs in. */
export function routeMemory(entry: Pick<MemoryEntry, "kind" | "subject">): LeafKey {
	const override = SUBJECT_LEAVES.find(([prefix]) => entry.subject?.startsWith(prefix));
	return override === undefined ? KIND_LEAVES[entry.kind] : override[1];
}

const ACTION_ROUTES: ReadonlyArray<readonly [RegExp, LeafKey]> = [
	[/^steering\./, "steering"],
	[/^(room|huddle)\./, "threads"],
	[/^(loop\.transition$|gpc\.)/, "continuums"],
	[/^anchor(\.|$)/, "ledger"],
	[/^skills(\.|$)/, "skills"],
];

function actionLeaves(event: SubstrateEvent): LeafKey[] {
	const capture = captureOf(event);
	if (capture !== null) return routeReceipt(memberForTool(capture.tool));
	const action = event.action ?? event.payload["action"];
	if (typeof action !== "string") return [];
	const route = ACTION_ROUTES.find(([pattern]) => pattern.test(action));
	return route === undefined ? [] : [route[1]];
}

export function routeEvent(event: SubstrateEvent): LeafKey[] {
	const leaves = actionLeaves(event);
	if (event.kind === "warning") leaves.push("observability");
	return leaves;
}
