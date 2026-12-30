import { describe, expect, test } from "bun:test";
import { exportRound, type FeaturePort, type FeatureReply, type SeamExport, type SeamPort } from "./spacetime-exporter.ts";

const payload = JSON.stringify({ export: "directive", command_id: "c1", target_session_id: "s1", command_kind: "pause", state: "queued" });

const row = (state: SeamExport["state"] = "pending", attempts = 0): SeamExport => ({ requestId: 7, payload, state, attempts, updatedAtMs: 0 });

function fakeSeam(current: SeamExport, crashOnComplete = false) {
	const log: string[] = [];
	let crash = crashOnComplete;
	const seam: SeamPort = {
		list: async () => [current],
		claim: async () => {
			current = { ...current, state: "dispatched", attempts: current.attempts + 1 };
		},
		complete: async () => {
			if (crash) {
				crash = false;
				throw new Error("crashed after commit");
			}
			current = { ...current, state: "done" };
		},
		fail: async (_id, _attempt, error) => {
			log.push(error);
			current = { ...current, state: "pending" };
		},
	};
	return { seam, log, state: () => current.state };
}

/** The outbox feature, reduced to the moves the exporter makes. */
function fakeFeatures() {
	const records = new Map<string, string>();
	let commits = 0;
	const port: FeaturePort = {
		call: async (action, key, input): Promise<FeatureReply> => {
			const id = key ?? `${String(input["request_id"])}:${String(input["payload_hash"])}`;
			const state = records.get(id);
			const next = action === "create" ? (state ?? "pending") : action === "claim" ? "dispatched" : action === "commit" ? "done" : "pending";
			if (action === "commit") commits += 1;
			records.set(id, next);
			return { ok: true, state: next, replayed: false };
		},
	};
	return { port, records, commits: () => commits };
}

describe("steering exporter", () => {
	test("a crash after the commit replays into the same record without committing again", async () => {
		const seam = fakeSeam(row(), true);
		const features = fakeFeatures();
		expect(await exportRound(seam.seam, features.port)).toMatchObject({ exported: 0, failed: 1 });
		expect(await exportRound(seam.seam, features.port)).toMatchObject({ exported: 1 });
		expect(features.records.size).toBe(1);
		expect(features.commits()).toBe(1);
		expect(seam.state()).toBe("done");
	});

	test("a finished dispatch is exported with its ids and outcome reference under the request id", async () => {
		const dispatch = JSON.stringify({ export: "dispatch", dispatch_id: "d1", session_id: "s1", surface: "omp", state: "completed", outcome_ref: "ledger://events/e1", outcome_hash: `sha256:${"a".repeat(64)}` });
		const seam = fakeSeam({ ...row(), payload: dispatch });
		const created: Record<string, unknown>[] = [];
		const features = fakeFeatures();
		const port: FeaturePort = {
			call: (action, key, input) => {
				if (action === "create") created.push(input);
				return features.port.call(action, key, input);
			},
		};
		expect(await exportRound(seam.seam, port)).toMatchObject({ exported: 1 });
		expect(created).toMatchObject([{ request_id: 7, kind: "dispatch", dispatch: { dispatchId: "d1", sessionId: "s1", state: "completed", outcomeRef: "ledger://events/e1" } }]);
	});

	test("a refused write is reported to the module and the row is not completed", async () => {
		const seam = fakeSeam(row());
		const features: FeaturePort = { call: async () => ({ ok: false, code: "dataplane.unavailable", error: "database down" }) };
		expect(await exportRound(seam.seam, features)).toMatchObject({ exported: 0, failed: 1 });
		expect(seam.log).toEqual(["create refused: dataplane.unavailable: database down"]);
		expect(seam.state()).toBe("pending");
	});

	test("a row another exporter holds is left alone until its claim lapses", async () => {
		const seam = fakeSeam({ ...row("dispatched", 1), updatedAtMs: 1_000 });
		const features = fakeFeatures();
		expect(await exportRound(seam.seam, features.port, () => 2_000)).toMatchObject({ skipped: 1 });
		expect(await exportRound(seam.seam, features.port, () => 1_000 + 5 * 60_000)).toMatchObject({ exported: 1 });
	});
});
