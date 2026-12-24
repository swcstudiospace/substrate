/**
 * Bounded event replay, dry-run by default (v1.19 phase 129, XFD-08): the plan over a fake stream, the script's exit codes
 * and output, and the secret sentinel that must never be printed.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { MAX_REPLAY_SPAN, ReplayRangeError, type StreamMessage, assertReplayRange, natsStreamReader, planReplay } from "./replay.ts";

const SENTINEL = "SENTINEL-SECRET-7f3a";

/** A fake stream: sequence 3 aged out, sequence 9 on an unregistered subject that carries a secret in its name. */
const STREAM: (StreamMessage & { payload: string })[] = [
	{ seq: 1, subject: "fabric.lease.claim", payload: `{"token":"${SENTINEL}"}` },
	{ seq: 2, subject: "fabric.ledger.event.note", payload: "{}" },
	{ seq: 4, subject: "fabric.ledger.event.tool.call", payload: "{}" },
	{ seq: 5, subject: "fabric.alert.anomaly", payload: "{}" },
	{ seq: 6, subject: "fabric.lease.claim", payload: "{}" },
	{ seq: 9, subject: `fabric.rogue.${SENTINEL}`, payload: "{}" },
	{ seq: 12, subject: "fabric.lease.claim", payload: "{}" },
];

function fakeReader(stream = STREAM) {
	return async function* (from: number, to: number): AsyncIterable<StreamMessage> {
		for (const message of stream) if (message.seq >= from && message.seq <= to) yield message;
	};
}

describe("planReplay", () => {
	test("counts per registry family, missing sequences, and nothing published", async () => {
		const report = await planReplay({ from: 1, to: 10 }, fakeReader());
		expect(report).toEqual({
			mode: "dry-run",
			from: 1,
			to: 10,
			total: 6,
			bySubject: { "fabric.alert.anomaly": 1, "fabric.lease.claim": 2, "fabric.ledger.event.*": 2, unregistered: 1 },
			foreign: 0,
			missing: 4,
			published: 0,
		});
	});

	test("the report never carries a payload or an unregistered subject's name", async () => {
		const report = await planReplay({ from: 1, to: 12 }, fakeReader());
		expect(JSON.stringify(report)).not.toContain(SENTINEL);
	});

	test("another tenant's messages on a shared stream are counted apart, not as missing or by subject", async () => {
		const shared = [
			{ seq: 1, subject: "fabric.lease.claim", payload: "{}" },
			{ seq: 2, subject: `continuum.${SENTINEL}`, payload: "{}" },
			{ seq: 4, subject: "fabric.lease.claim", payload: "{}" },
		];
		const report = await planReplay({ from: 1, to: 4 }, fakeReader(shared));
		expect(report).toMatchObject({ total: 2, foreign: 1, missing: 1, bySubject: { "fabric.lease.claim": 2 } });
		expect(JSON.stringify(report)).not.toContain(SENTINEL);
	});

	test("messages outside the range and repeated sequences are ignored", async () => {
		const leaky = async function* (): AsyncIterable<StreamMessage> {
			yield { seq: 1, subject: "fabric.lease.claim" };
			yield { seq: 1, subject: "fabric.lease.claim" };
			yield { seq: 50, subject: "fabric.lease.claim" };
		};
		expect(await planReplay({ from: 1, to: 2 }, leaky)).toMatchObject({ total: 1, missing: 1 });
	});

	test("the live reader rejects an invalid range before connecting", async () => {
		const drain = async (from: number, to: number) => {
			for await (const _message of natsStreamReader({ servers: "nats://127.0.0.1:1" })(from, to)) void _message;
		};
		await expect(drain(0, 5)).rejects.toThrow(ReplayRangeError);
		await expect(drain(1, MAX_REPLAY_SPAN + 1)).rejects.toThrow(ReplayRangeError);
	});

	test("ranges are validated and bounded", () => {
		expect(() => assertReplayRange(0, 5)).toThrow(ReplayRangeError);
		expect(() => assertReplayRange(5, 4)).toThrow(ReplayRangeError);
		expect(() => assertReplayRange(1, MAX_REPLAY_SPAN + 1)).toThrow(ReplayRangeError);
		expect(() => assertReplayRange(1, MAX_REPLAY_SPAN)).not.toThrow();
	});
});

const LIVE_URL = process.env.SUBSTRATE_TEST_NATS_URL;
/** A stream capturing `fabric.>` beside `continuum.>`, when the broker is laid out shared. */
const SHARED_STREAM = process.env.SUBSTRATE_TEST_NATS_STREAM;

// F-6: the reader uses an ordered consumer (`consumers.get(stream, options)` in @nats-io/jetstream 3.x; `Consumers` has no
// `add`). Proven against a real broker rather than by reading the source text.
describe.skipIf(LIVE_URL === undefined || LIVE_URL === "")("natsStreamReader on a live broker (SUBSTRATE_TEST_NATS_URL)", () => {
	test.skipIf(SHARED_STREAM !== undefined)("reads a closed range in order and stops at its end", async () => {
		const { connect } = await import("@nats-io/transport-node");
		const { jetstream, jetstreamManager } = await import("@nats-io/jetstream");
		const { ensureFabricStreamTemplate, jetStreamStreamAdmin } = await import("../planes/nats-stream.ts");
		const { natsStreamReader } = await import("./replay.ts");
		const nc = await connect({ servers: LIVE_URL as string });
		try {
			await ensureFabricStreamTemplate(jetStreamStreamAdmin(await jetstreamManager(nc)));
			const js = jetstream(nc);
			const first = (await js.publish("fabric.lease.claim", "{}", { msgID: crypto.randomUUID() })).seq;
			await js.publish("fabric.alert.anomaly", "{}", { msgID: crypto.randomUUID() });
			await js.publish("fabric.lease.claim", "{}", { msgID: crypto.randomUUID() });
			const report = await planReplay({ from: first, to: first + 1 }, natsStreamReader({ servers: LIVE_URL as string, idleMs: 1_000 }));
			expect(report).toMatchObject({ total: 2, missing: 0, bySubject: { "fabric.alert.anomaly": 1, "fabric.lease.claim": 1 }, published: 0 });
		} finally {
			await nc.close();
		}
	});

	test.skipIf(SHARED_STREAM === undefined)("reads a shared stream, counting other tenants apart", async () => {
		const { connect } = await import("@nats-io/transport-node");
		const { jetstream, jetstreamManager } = await import("@nats-io/jetstream");
		const stream = SHARED_STREAM as string;
		const nc = await connect({ servers: LIVE_URL as string });
		const published: number[] = [];
		try {
			const jsm = await jetstreamManager(nc);
			// The layout this test is about: without it, the continuum publish would not land in the stream.
			expect((await jsm.streams.info(stream)).config.subjects).toEqual(expect.arrayContaining(["continuum.>", "fabric.>"]));
			const js = jetstream(nc);
			for (const subject of ["fabric.lease.claim", "continuum.replay.test", "fabric.alert.anomaly"]) {
				published.push((await js.publish(subject, "{}", { msgID: crypto.randomUUID() })).seq);
			}
			const range = { from: published[0] as number, to: published[2] as number };
			const report = await planReplay(range, natsStreamReader({ servers: LIVE_URL as string, stream, idleMs: 1_000 }));
			expect(report).toMatchObject({ total: 2, foreign: 1, missing: 0, bySubject: { "fabric.alert.anomaly": 1, "fabric.lease.claim": 1 } });
		} finally {
			for (const seq of published) await (await jetstreamManager(nc)).streams.deleteMessage(stream, seq).catch(() => undefined);
			await nc.close();
		}
	});
});

describe("scripts/fabric-replay.ts", () => {
	const script = join(import.meta.dir, "..", "..", "..", "..", "scripts", "fabric-replay.ts");

	function run(args: string[], env: Record<string, string | undefined>) {
		const clean: Record<string, string> = {};
		for (const [key, value] of Object.entries({ ...process.env, ...env })) if (value !== undefined) clean[key] = value;
		if (env.SUBSTRATE_NATS_URL === undefined) delete clean.SUBSTRATE_NATS_URL;
		return spawnSync(process.execPath, [script, ...args], { env: clean, encoding: "utf8", timeout: 30_000 });
	}

	test("usage errors exit 2", () => {
		expect(run([], {}).status).toBe(2);
		expect(run(["--from", "1", "--to", "2", "--execute"], {}).status).toBe(2);
	});

	test("an invalid range exits 2 with the range error before SUBSTRATE_NATS_URL is read", () => {
		const zero = run(["--from", "0", "--to", "2"], { SUBSTRATE_NATS_URL: undefined });
		expect(zero.status).toBe(2);
		expect(zero.stderr).toContain("1 <= from <= to");
		expect(zero.stderr).not.toContain("SUBSTRATE_NATS_URL is not set");
		const wide = run(["--from", "1", "--to", String(MAX_REPLAY_SPAN + 1)], { SUBSTRATE_NATS_URL: undefined });
		expect(wide.status).toBe(2);
		expect(wide.stderr).toContain(`at most ${MAX_REPLAY_SPAN}`);
		expect(wide.stderr).not.toContain("SUBSTRATE_NATS_URL is not set");
	});

	test("an unset SUBSTRATE_NATS_URL exits 2 naming the variable only", () => {
		const result = run(["--from", "1", "--to", "2", "--dry-run"], { SUBSTRATE_NATS_URL: undefined });
		expect(result.status).toBe(2);
		expect(result.stderr).toContain("SUBSTRATE_NATS_URL is not set");
	});

	test("an unreachable broker exits 1 without echoing the URL", () => {
		const url = `nats://user:${SENTINEL}@127.0.0.1:1`;
		const result = run(["--from", "1", "--to", "2"], { SUBSTRATE_NATS_URL: url });
		expect(result.status).toBe(1);
		expect(`${result.stdout}${result.stderr}`).not.toContain(SENTINEL);
	});
});
