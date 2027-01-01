import { describe, expect, spyOn, test } from "bun:test";
import { AndaFake } from "../../../anda-fake.ts";
import { BRAIN_ENV, freshRecorder, recordingScheduler, substrateOver } from "../../../anda-sleep.test-support.ts";
import { attentionForSteering, attentionModule, capabilityModule, nexusGate, ATTENTION, CAPABILITY } from "./nexus.ts";
import { claude, rig } from "./testkit.ts";

function attesting() {
	const state = { version: "1.0", spaces: ["sub-shared"], export: { ok: false, reason: "bad-response" } as { ok: boolean; reason?: string }, refused: false, probes: 0, maintains: 0 };
	const reply = async () => {
		state.probes += 1;
		return state.refused ? { ok: false, reason: "space-refused" } : { ok: true, value: {} };
	};
	const rigged = rig([capabilityModule], {
		andaPort: () => ({ health: async () => ({ ok: true, value: { version: state.version } }), recall: reply, attention: reply, probe: reply, exportDigest: async () => state.export, forget: reply, maintain: async () => {
			state.maintains += 1;
			return reply();
		} }),
		nexusSpaces: async () => state.spaces,
	});
	return { ...rigged, state };
}

describe("CF-RECALL-15", () => {
	test("Given a Nexus without settlement counts, when attested, then the sleep job stops requesting maintenance and says why.", async () => {
		const { h, state } = attesting();
		await h.sweep();
		const attested = await h.features.list<{ operation: string }>(CAPABILITY);
		expect(attested.length).toBeGreaterThan(0);
		expect(attested.map((record) => record.data.operation)).not.toContain("maintain");
		expect(state.maintains).toBe(0);

		const { scheduler, registrations } = recordingScheduler();
		const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			substrateOver(new AndaFake(), { SUBSTRATE_ANDA_SLEEP: "on" }, scheduler, freshRecorder());
			expect(stderr.mock.calls.map(([line]) => String(line)).join("")).toContain("no Anda Brain is configured");
		} finally {
			stderr.mockRestore();
		}
		expect(registrations).toEqual([]);

		const withBrain = recordingScheduler();
		substrateOver(new AndaFake(), { SUBSTRATE_ANDA_SLEEP: "on", ...BRAIN_ENV }, withBrain.scheduler, freshRecorder());
		expect(withBrain.registrations).toHaveLength(1);
	});

	test("Given an operation the Nexus cannot answer, when attested, then callers are told not to try it and why.", async () => {
		const { h, context } = attesting();
		await h.sweep();
		const gate = await nexusGate(context, "export", "sub-shared", "1.0");
		expect(gate).toMatchObject({ attempt: false, reason: expect.stringContaining("bad-response") });
	});

	test("Given an unprovisioned space, when formations wait for it, then no attempt is consumed until it is listed.", async () => {
		const { h, context, state } = attesting();
		state.refused = true;
		state.spaces = [];
		await h.sweep();
		expect((await nexusGate(context, "recall", "sub-shared", "1.0")).attempt).toBe(false);
		state.refused = false;
		await h.sweep();
		expect((await nexusGate(context, "recall", "sub-shared", "1.0")).attempt).toBe(false);
		state.spaces = ["sub-shared"];
		await h.sweep();
		expect((await nexusGate(context, "recall", "sub-shared", "1.0")).attempt).toBe(true);
	});

	test("Given the sidecar is upgraded, when its version changes, then every operation is probed again.", async () => {
		const { h, state } = attesting();
		await h.sweep();
		state.version = "2.0";
		state.export = { ok: true };
		await h.sweep();
		const records = await h.features.list<{ serverVersion: string }>(CAPABILITY);
		expect(records.filter((record) => record.data.serverVersion === "2.0").map((record) => record.state)).toEqual(Array(5).fill("supported"));
	});
});

function attending() {
	const state = { items: [{ kind: "commitment", id: "c1", text: "ship it", dueAt: "2026-03-02T00:00:00.000Z" }] };
	const rigged = rig([attentionModule], { andaPort: () => ({ attention: async () => ({ ok: true, value: state.items }) }) });
	const read = async () => (await attentionForSteering(rigged.context, "claude-code")).map((item) => item.elementId);
	const key = "sub-claude-code|c1";
	return { ...rigged, state, read, key };
}

describe("CF-RECALL-17", () => {
	test("Given a due commitment, when the owner marks it done, then the next steering read omits it.", async () => {
		const { h, read, key } = attending();
		expect(await read()).toEqual(["c1"]);
		expect((await h.act(claude, ATTENTION, key, "close", { disposition: "done" })).ok).toBe(true);
		expect(await read()).toEqual([]);
	});

	test("Given it is snoozed, when the time passes, then it is delivered again once.", async () => {
		const { h, read, key, time } = attending();
		await read();
		await h.act(claude, ATTENTION, key, "snooze", { until: new Date(time.now().getTime() + 60_000).toISOString() });
		expect(await read()).toEqual([]);
		time.advance(120_000);
		expect(await read()).toEqual(["c1"]);
		expect(await read()).toEqual(["c1"]);
		expect(h.emitted.filter((event) => event.action === "recall.attention.delivered")).toHaveLength(2);
	});

	test("Given an acknowledgement races a Nexus change of due time, when both apply, then the item is open with the new time.", async () => {
		const { h, read, key, state } = attending();
		await read();
		state.items = [{ kind: "commitment", id: "c1", text: "ship it", dueAt: "2026-03-09T00:00:00.000Z" }];
		await h.act(claude, ATTENTION, key, "close", { disposition: "done" });
		await h.sweep();
		const record = await h.features.get<{ dueAt: string }>(ATTENTION, key);
		expect(record?.state).toBe("open");
		expect(record?.data.dueAt).toBe("2026-03-09T00:00:00.000Z");
	});
});
