import { describe, expect, test } from "bun:test";
import { decisionModule, BLOCKHASH_WINDOW_MS, DECISION } from "./decisions.ts";
import { rig, server } from "./testkit.ts";

function setup() {
	const state = { enforcing: false, timeout: false, sent: [] as string[], landed: new Map<string, string>() };
	const rigged = rig([decisionModule], {
		ledgerDecisions: {
			enforcing: () => state.enforcing,
			submit: async (memo: string) => {
				state.sent.push(memo);
				state.landed.set(memo, `sig-${state.sent.length}`);
				if (state.timeout) throw Object.assign(new Error("timed out"), { name: "SubmitUnknownError" });
				return `sig-${state.sent.length}`;
			},
			findMemo: async (memo: string) => state.landed.get(memo) ?? null,
			link: async () => {},
		},
	});
	const defer = async (payload: string) => {
		const made = await rigged.h.create(server, DECISION, { space: "sub-shared", subject: "s", payload, salience: 0.9, deferredReason: "no-submitter" });
		if (!made.ok) throw new Error(made.error);
		return made.record.key;
	};
	const states = async () => (await rigged.h.features.list(DECISION)).map((record) => record.state);
	return { ...rigged, state, defer, states };
}

describe("CF-RECALL-14", () => {
	test("Given decisions deferred while no submitter was wired, when one is enabled, then each is sent exactly once.", async () => {
		const { h, state, defer, states } = setup();
		await defer("one");
		await defer("two");
		await h.sweep();
		expect(state.sent).toHaveLength(0);
		state.enforcing = true;
		await h.sweep();
		await h.sweep();
		expect(new Set(state.sent).size).toBe(2);
		expect(state.sent).toHaveLength(2);
		expect(await states()).toEqual(["ledgered", "ledgered"]);
	});

	test("Given a send times out but lands, when reconciled, then it is ledgered and not resent.", async () => {
		const { h, state, defer, states, time } = setup();
		await defer("one");
		state.enforcing = true;
		state.timeout = true;
		await h.sweep();
		time.advance(BLOCKHASH_WINDOW_MS * 2);
		await h.sweep();
		await h.sweep();
		expect(state.sent).toHaveLength(1);
		expect(await states()).toEqual(["ledgered"]);
	});

	test("Given two instances claim one decision, when both submit, then only one claim wins.", async () => {
		const { h, state, defer } = setup();
		const key = await defer("one");
		state.enforcing = true;
		await Promise.all([h.features.act(DECISION, key, "claim"), h.features.act(DECISION, key, "claim")]);
		expect(state.sent).toHaveLength(1);
	});
});
