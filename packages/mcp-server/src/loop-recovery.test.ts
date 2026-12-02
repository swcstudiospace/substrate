/**
 * `loop-recovery`: pure failure-recovery orchestration over injected effects.
 *
 * Proved here: the happy path dead-letters the failed record through `apply`,
 * builds the recall pack through `buildPack` keyed to the failure, and
 * answers `{ recovered: true, deadLettered: true, recallPack, lesson }` with
 * the lesson keyed to `{ kind, nodeId }`; a throwing `apply` answers
 * `{ recovered: false }` without calling `buildPack`; a throwing `buildPack`
 * answers `{ recovered: false }` after the record was dead-lettered; and no
 * call ever throws.
 */
import { describe, expect, test } from "bun:test";
import { recoverFromFailure, type RecoverFromFailureResult, type RecoveryDeps, type RecoveryFailure } from "./loop-recovery.ts";
import type { RecallPack } from "./loop-recall.ts";

const FAILURE: RecoveryFailure = { record: { seq: 4, payload: "boom" }, kind: "code", nodeId: "node-7", graphId: "graph-1" };

const PACK: RecallPack = {
	graphId: "graph-1",
	nodeId: "node-7",
	phase: "plan",
	prior: [],
	lessons: [],
	patterns: [],
	counts: { prior: 0, lessons: 0, patterns: 0 },
};

function fakes(overrides: Partial<RecoveryDeps> = {}): { deps: RecoveryDeps; applied: unknown[]; packed: RecoveryFailure[] } {
	const applied: unknown[] = [];
	const packed: RecoveryFailure[] = [];
	const deps: RecoveryDeps = {
		apply: (record) => {
			applied.push(record);
		},
		buildPack: (failure) => {
			packed.push(failure);
			return PACK;
		},
		...overrides,
	};
	return { deps, applied, packed };
}

describe("recoverFromFailure happy path", () => {
	test("dead-letters the record, builds the pack keyed to the failure, and answers pack and lesson", () => {
		const { deps, applied, packed } = fakes();

		const result = recoverFromFailure(deps, FAILURE);

		expect(result).toEqual({ recovered: true, deadLettered: true, recallPack: PACK, lesson: { kind: "code", nodeId: "node-7" } });
		expect(applied).toEqual([FAILURE.record]);
		expect(packed).toEqual([FAILURE]);
	});

	test("is deterministic: the same failure and dep behaviour yield the same result", () => {
		const first = recoverFromFailure(fakes().deps, FAILURE);
		const second = recoverFromFailure(fakes().deps, FAILURE);

		expect(second).toEqual(first);
	});
});

describe("recoverFromFailure fails open", () => {
	test("a throwing apply answers { recovered: false } and never calls buildPack", () => {
		const { deps, packed } = fakes({
			apply: () => {
				throw new Error("dlq down");
			},
		});

		let result: RecoverFromFailureResult | undefined;
		expect(() => {
			result = recoverFromFailure(deps, FAILURE);
		}).not.toThrow();
		expect(result).toEqual({ recovered: false });
		expect(packed).toEqual([]);
	});

	test("a throwing buildPack answers { recovered: false } after dead-lettering", () => {
		const { deps, applied } = fakes({
			buildPack: () => {
				throw new Error("recall down");
			},
		});

		let result: RecoverFromFailureResult | undefined;
		expect(() => {
			result = recoverFromFailure(deps, FAILURE);
		}).not.toThrow();
		expect(result).toEqual({ recovered: false });
		expect(applied).toEqual([FAILURE.record]);
	});
});
