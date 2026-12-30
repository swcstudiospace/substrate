import { describe, expect, test } from "bun:test";
import { main } from "../../../scripts/redpanda-topics.ts";
import { LEDGER_DIVERGENCE_SUBJECT } from "./anchor-divergence.ts";
import { topicForSubject } from "./cdc-relay.ts";
import { EVENT_SUBJECT_PREFIX } from "./event-outbox.ts";
import { assertFabricTopic } from "./planes/redpanda.ts";
import { RECALL_FEEDBACK_SUBJECT } from "./recall-feedback.ts";
import { RECALL_TELEMETRY_GROUP, RECALL_TELEMETRY_TOPIC } from "./recall-telemetry.ts";
import { REDPANDA_TOPICS, lagRows, parseOffsetMetrics, planTopics } from "./redpanda-topics.ts";
import { TOOL_TELEMETRY_TOPIC } from "./tool-telemetry.ts";

const names = REDPANDA_TOPICS.map((t) => t.name);
const METRICS = `# HELP redpanda_kafka_max_offset Latest readable offset
redpanda_kafka_max_offset{redpanda_namespace="kafka",redpanda_partition="0",redpanda_topic="${RECALL_TELEMETRY_TOPIC}"} 1500.000000
redpanda_kafka_max_offset{redpanda_namespace="kafka",redpanda_partition="1",redpanda_topic="${RECALL_TELEMETRY_TOPIC}"} 40.000000
redpanda_kafka_consumer_group_committed_offset{redpanda_group="${RECALL_TELEMETRY_GROUP}",redpanda_partition="0",redpanda_topic="${RECALL_TELEMETRY_TOPIC}",shard="0"} 1490.000000
redpanda_kafka_consumer_group_committed_offset{redpanda_group="another",redpanda_partition="1",redpanda_topic="${RECALL_TELEMETRY_TOPIC}",shard="0"} 40.000000
`;

describe("declared topics (XFD-63)", () => {
	test("are unique fabric topics and cover every subject the outbox announces", () => {
		expect(new Set(names).size).toBe(names.length);
		for (const name of names) expect(() => assertFabricTopic(name)).not.toThrow();
		for (const subject of ["fabric.lease.claim", `${EVENT_SUBJECT_PREFIX}note`, LEDGER_DIVERGENCE_SUBJECT, RECALL_FEEDBACK_SUBJECT]) expect(names).toContain(topicForSubject(subject));
	});
});

describe("lag rows", () => {
	test("sum the partitions, counting one the group never committed from the start", () => {
		expect(lagRows(REDPANDA_TOPICS, parseOffsetMetrics(METRICS))).toEqual([{ topic: RECALL_TELEMETRY_TOPIC, group: RECALL_TELEMETRY_GROUP, lag: 50, maxLag: 1_000, state: "ok" }, { topic: TOOL_TELEMETRY_TOPIC, group: RECALL_TELEMETRY_GROUP, lag: null, maxLag: 1_000, state: "unknown" }]);
	});
	test("past the expectation is lagging; unread offsets or a topic with none are unknown, never ok", () => {
		const behind = parseOffsetMetrics(METRICS.replace("1490.000000", "10.000000"));
		expect(lagRows(REDPANDA_TOPICS, behind)[0]).toMatchObject({ lag: 1530, state: "lagging" });
		expect(lagRows(REDPANDA_TOPICS, null)[0]).toMatchObject({ lag: null, state: "unknown" });
		expect(lagRows(REDPANDA_TOPICS, parseOffsetMetrics(""))[0]).toMatchObject({ lag: null, state: "unknown" });
	});
});

describe("the dry run", () => {
	const env = { SUBSTRATE_REDPANDA: "shadow", SUBSTRATE_REDPANDA_PROXY_URL: "http://127.0.0.1:8082" };
	function broker(topics: string[]) {
		const requests: { url: string; method: string }[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			requests.push({ url, method: init?.method ?? "GET" });
			return new Response(url.endsWith("/topics") ? JSON.stringify(topics) : METRICS);
		}) as unknown as typeof fetch;
		return { requests, fetchImpl };
	}
	test("diffs topics and lag, prints the operator's commands, and sends reads only", async () => {
		const { requests, fetchImpl } = broker([RECALL_TELEMETRY_TOPIC, "fabric-old.thing", "__consumer_offsets"]);
		const run = await main(["--dry-run", "--metrics-url", "http://127.0.0.1:9644"], env, fetchImpl);
		expect(run.code).toBe(1);
		expect(run.stdout).toContain(`${names.length - 1} to create, 1 present, 1 undeclared`);
		expect(run.stdout).toContain("rpk topic create fabric-cdc.lease -p 3 -c retention.ms=604800000");
		expect(run.stdout).toContain("undeclared  fabric-old.thing");
		expect(run.stdout).toContain("50 of 1000 (ok)");
		expect(requests).toEqual([{ url: "http://127.0.0.1:8082/topics", method: "GET" }, { url: "http://127.0.0.1:9644/public_metrics", method: "GET" }]);
	});
	test("a broker that matches exits 0; without --dry-run nothing runs; off reads nothing", async () => {
		const matching = broker([...names]);
		expect((await main(["--dry-run"], env, matching.fetchImpl)).code).toBe(0);
		const none = broker([]);
		expect((await main([], env, none.fetchImpl)).code).toBe(2);
		const off = await main(["--dry-run", "--json"], {}, none.fetchImpl);
		expect(off.code).toBe(0);
		expect((JSON.parse(off.stdout) as { create: unknown[] }).create).toHaveLength(names.length);
		expect(none.requests).toEqual([]);
	});
	test("an unreadable broker exits 3 and never prints its URL", async () => {
		const run = await main(["--dry-run"], env, (async () => { throw new Error("connect http://127.0.0.1:8082 refused"); }) as unknown as typeof fetch);
		expect([run.code, run.stdout]).toEqual([3, ""]);
		expect(run.stderr).not.toContain("127.0.0.1");
	});
	test("planTopics on an empty broker creates everything and removes nothing", () => {
		expect(planTopics(REDPANDA_TOPICS, { topics: [], offsets: null })).toMatchObject({ dry_run: true, present: [], undeclared: [] });
	});
});
