/**
 * The Redpanda adapter against a live HTTP Proxy (XFD-61, XFD-63): the redelivery promise the fake makes. Runs only when
 * `SUBSTRATE_TEST_REDPANDA_PROXY_URL` names a scratch broker that holds the declared `fabric-telemetry.recall` topic
 * (`scripts/redpanda-topics.ts` prints its create line); the proxy creates no topic. It reads under a consumer group of its own.
 */
import { describe, expect, test } from "bun:test";
import { defined } from "../test-support.ts";
import { RECALL_TELEMETRY_TOPIC } from "../recall-telemetry.ts";
import { RedpandaPlane, createRedpandaPort } from "./redpanda.ts";

const LIVE_URL = process.env.SUBSTRATE_TEST_REDPANDA_PROXY_URL?.trim();
if (!LIVE_URL) console.log("skip: SUBSTRATE_TEST_REDPANDA_PROXY_URL is unset; the live Redpanda twin test is not run");

(LIVE_URL ? describe : describe.skip)("Redpanda live twin", () => {
	test("a failed batch comes back whole, a small batch loses nothing, and what was committed is not repeated", async () => {
		const run = `ut-${Date.now().toString(36)}`;
		const plane = new RedpandaPlane({ mode: "shadow", port: createRedpandaPort(defined(LIVE_URL, "SUBSTRATE_TEST_REDPANDA_PROXY_URL")), deadlineMs: 15_000 });
		const consume = async (want: string, options: { fail?: boolean; max?: number } = {}) => {
			for (let round = 0; round < 20; round += 1) {
				const seen: string[] = [];
				const { status } = await plane.consumeBatch(run, [RECALL_TELEMETRY_TOPIC], async (records) => {
					seen.push(...records.map((r) => r.value));
					if (options.fail === true) throw new Error("sink down");
				}, { max: options.max ?? 100, timeoutMs: 1_000 });
				if (status === want) return seen;
				if (status !== "empty") throw new Error(`unexpected ${status}`);
			}
			throw new Error(`no ${want} batch`);
		};
		const publish = async (value: string) => expect(await plane.publish(RECALL_TELEMETRY_TOPIC, { key: run, value, dedupeKey: `${run}-${value}` })).toMatchObject({ ok: true });
		const values = ["a", "b", "c"];
		try {
			// The new group starts at the oldest record: read past what earlier runs left, in every partition, up to a marker of this one.
			await publish(run);
			for (let batch: string[] = []; !batch.includes(run); ) batch = await consume("committed");
			for (let status = "committed"; status !== "empty"; ) ({ status } = await plane.consumeBatch(run, [RECALL_TELEMETRY_TOPIC], async () => {}, { timeoutMs: 1_000 }));
			for (const value of values) await publish(value);
			expect(await consume("handler-failed", { fail: true })).toEqual(values);
			expect(await consume("committed", { max: 2 })).toEqual(["a", "b"]);
			expect(await consume("committed")).toEqual(["c"]);
			expect(await consume("empty")).toEqual([]);
		} finally {
			await plane.close();
		}
	}, 60_000);
});
