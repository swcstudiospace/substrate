import { describe, expect, test } from "bun:test";
import type { AttentionItem, NexusPort, NexusResult, ObserveInput, ObserveReceipt } from "./anda/port.ts";
import { attentionScore, attentionSteering, mergeSteeringItems, observeGraphState, orderByScore } from "./anda-attention.ts";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const HORIZON = 3_600_000;
const DUE = new Date(NOW - 60_000).toISOString();
const LATER = new Date(NOW + 10 * HORIZON).toISOString();

const notConfigured = <T>(): Promise<NexusResult<T>> => Promise.resolve({ ok: false, reason: "not-configured" });

/** A port whose attention read answers `read`; the attention spaces it was asked for are recorded. */
function attentionPort(read: () => NexusResult<AttentionItem[]>): { port: NexusPort; spaces: string[] } {
	const spaces: string[] = [];
	const port: NexusPort = {
		configured: true,
		health: () => notConfigured(),
		executeKip: () => notConfigured(),
		observe: () => notConfigured(),
		recall: () => notConfigured(),
		revise: () => notConfigured(),
		forget: () => notConfigured(),
		probe: () => notConfigured(),
		attention: (space) => {
			spaces.push(space);
			return Promise.resolve(read());
		},
		maintain: () => notConfigured(),
		exportDigest: () => notConfigured(),
		exactRead: () => notConfigured(),
	};
	return { port, spaces };
}

const item = (id: string, kind: AttentionItem["kind"], dueAt: string | null): AttentionItem => ({ kind, id, text: `text of ${id}`, dueAt });

describe("attention scoring (MF15)", () => {
	test("a due commitment outranks a due watch, which outranks an undated commitment, which outranks an undated watch", () => {
		expect(attentionScore({ kind: "commitment", due: true })).toBe(3);
		expect(attentionScore({ kind: "watch", due: true })).toBe(2);
		expect(attentionScore({ kind: "commitment", due: false })).toBe(1);
		expect(attentionScore({ kind: "watch", due: false })).toBe(0);
	});

	test("equal scores keep one order across runs, whatever order the nexus listed them in", async () => {
		const forward = [item("watch-b", "watch", null), item("watch-a", "watch", null), item("watch-c", "watch", null)];
		const backward = [...forward].reverse();
		const first = await attentionSteering(attentionPort(() => ({ ok: true, value: forward })).port, "claude-code", { nowMs: NOW, horizonMs: HORIZON });
		const second = await attentionSteering(attentionPort(() => ({ ok: true, value: backward })).port, "claude-code", { nowMs: NOW, horizonMs: HORIZON });

		expect(first.map((directive) => directive.id)).toEqual(["watch-a", "watch-b", "watch-c"]);
		expect(second.map((directive) => directive.id)).toEqual(["watch-a", "watch-b", "watch-c"]);
	});

	test("orderByScore sorts by score descending and then by id, without mutating its input", () => {
		const input = [
			{ id: "b", score: 1 },
			{ id: "a", score: 1 },
			{ id: "c", score: 3 },
		];
		expect(orderByScore(input).map((entry) => entry.id)).toEqual(["c", "a", "b"]);
		expect(input.map((entry) => entry.id)).toEqual(["b", "a", "c"]);
	});

	test("a due commitment is ranked first in the attention steering of its surface", async () => {
		const { port, spaces } = attentionPort(() => ({
			ok: true,
			value: [item("watch-undated", "watch", null), item("commit-later", "commitment", LATER), item("commit-due", "commitment", DUE)],
		}));

		const directives = await attentionSteering(port, "claude-code", { nowMs: NOW, horizonMs: HORIZON });

		expect(spaces).toEqual(["sub-claude-code"]);
		expect(directives.map((directive) => [directive.id, directive.score])).toEqual([
			["commit-due", 3],
			["commit-later", 1],
			["watch-undated", 0],
		]);
	});
});

/** A port whose observe records every input and answers with `answer`; every other method is unconfigured. */
function observePort(answer: NexusResult<ObserveReceipt>): { port: NexusPort; observed: ObserveInput[] } {
	const observed: ObserveInput[] = [];
	const port: NexusPort = {
		configured: true,
		health: () => notConfigured(),
		executeKip: () => notConfigured(),
		observe: (input) => {
			observed.push(input);
			return Promise.resolve(answer);
		},
		recall: () => notConfigured(),
		revise: () => notConfigured(),
		forget: () => notConfigured(),
		probe: () => notConfigured(),
		attention: () => notConfigured(),
		maintain: () => notConfigured(),
		exportDigest: () => notConfigured(),
		exactRead: () => notConfigured(),
	};
	return { port, observed };
}

describe("graph-state observation (F7)", () => {
	const receipt: NexusResult<ObserveReceipt> = { ok: true, value: { receiptId: "r-2", formed: 1 } };
	const claim = { kind: "graph_claim" as const, graphId: "g-7", nodeId: "n-3", surface: "claude-code", summary: "wire attention" };

	test("a claim, its completion and its release each write their own commitment observation", async () => {
		const { port, observed } = observePort(receipt);

		expect(await observeGraphState(port, claim)).toEqual({ ok: true });
		expect(await observeGraphState(port, { ...claim, kind: "graph_complete", summary: "merged" })).toEqual({ ok: true });
		expect(await observeGraphState(port, { ...claim, kind: "graph_release", summary: "handed back" })).toEqual({ ok: true });

		expect(observed.map((input) => input.idempotencyKey)).toEqual(["graph:graph_claim:g-7:n-3", "graph:graph_complete:g-7:n-3", "graph:graph_release:g-7:n-3"]);
		expect(observed[0]).toEqual({
			space: "sub-claude-code",
			text: "commitment open graph g-7 node n-3 by claude-code: wire attention",
			actor: "claude-code",
			idempotencyKey: "graph:graph_claim:g-7:n-3",
		});
	});

	test("an event that forms no observation writes nothing and is named input-refused", async () => {
		const { port, observed } = observePort(receipt);

		expect(await observeGraphState(port, { ...claim, nodeId: "  " })).toEqual({ ok: false, reason: "input-refused" });
		expect(await observeGraphState(port, { ...claim, surface: "Not A Surface" })).toEqual({ ok: false, reason: "input-refused" });
		expect(observed).toEqual([]);
	});

	test("a refused observation carries the nexus's own reason", async () => {
		const { port } = observePort({ ok: false, reason: "unavailable" });

		expect(await observeGraphState(port, claim)).toEqual({ ok: false, reason: "unavailable" });
	});

	test("a throwing port fails open instead of rejecting", async () => {
		const { port } = observePort({ ok: true, value: { receiptId: "r-2", formed: 1 } });
		port.observe = () => {
			throw new Error("observe exploded");
		};

		expect(await observeGraphState(port, claim)).toEqual({ ok: false, reason: "unavailable" });
	});
});

describe("attention fail-open (MF15)", () => {
	const existing = [
		{ id: "steer-1", text: "a directive a human queued" },
		{ id: "steer-2", text: "another queued directive" },
	];

	test("a refused attention read yields no directives, and every existing steering item still delivers unchanged", async () => {
		const { port } = attentionPort(() => ({ ok: false, reason: "timeout" }));

		const attention = await attentionSteering(port, "claude-code", { nowMs: NOW, horizonMs: HORIZON });

		expect(attention).toEqual([]);
		expect(mergeSteeringItems(existing, attention)).toEqual(existing);
	});

	test("a throwing attention read fails open with no directives", async () => {
		const { port } = attentionPort(() => ({ ok: true, value: [item("commit-due", "commitment", DUE)] }));
		port.attention = () => {
			throw new Error("attention exploded");
		};

		expect(await attentionSteering(port, "claude-code", { nowMs: NOW, horizonMs: HORIZON })).toEqual([]);
	});

	test("a surface with no space reads nothing and yields no directives", async () => {
		const { port, spaces } = attentionPort(() => ({ ok: true, value: [item("commit-due", "commitment", DUE)] }));

		expect(await attentionSteering(port, "Not A Surface", { nowMs: NOW, horizonMs: HORIZON })).toEqual([]);
		expect(spaces).toEqual([]);
	});

	test("an attention directive that repeats an existing id is not delivered twice, and the existing item wins", async () => {
		const { port } = attentionPort(() => ({ ok: true, value: [item("steer-1", "commitment", DUE), item("commit-new", "commitment", DUE)] }));

		const attention = await attentionSteering(port, "claude-code", { nowMs: NOW, horizonMs: HORIZON });
		const merged = mergeSteeringItems(existing, attention);

		expect(merged.map((entry) => entry.id)).toEqual(["steer-1", "steer-2", "commit-new"]);
		expect(merged[0]).toEqual(existing[0]);
	});
});
