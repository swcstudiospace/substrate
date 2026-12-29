/**
 * The Redpanda topics as code (XFD-63): every `fabric-*` topic the substrate writes, its partitions and retention, and how far its
 * consumer group may lag. `scripts/redpanda-topics.ts --dry-run` diffs this list against a broker. Nothing here can create, alter or
 * delete a topic; the plan prints the `rpk` lines an operator would run.
 */
import { CDC_TOPIC_PREFIX } from "./cdc-relay.ts";
import { RECALL_TELEMETRY_GROUP, RECALL_TELEMETRY_TOPIC } from "./recall-telemetry.ts";
import { RECALL_REPLAY_TOPIC } from "./recall-replay-producer.ts";
import { REDPANDA_TOPIC_PREFIX } from "./planes/redpanda.ts";
import { TOOL_TELEMETRY_TOPIC } from "./tool-telemetry.ts";

export interface TopicSpec {
	name: string;
	partitions: number;
	retentionMs: number;
	/** The group that must keep up, and the records it may fall behind. Null: the substrate has no consumer for the topic yet. */
	consumer: { group: string; maxLag: number } | null;
}

const WEEK_MS = 7 * 24 * 3_600_000;
const cdc = (domain: string): TopicSpec => ({ name: `${CDC_TOPIC_PREFIX}${domain}`, partitions: 3, retentionMs: WEEK_MS, consumer: null });

/** `fabric-cdc.<domain>` for each domain the outbox announces (`fabric.<domain>.<op>`), plus the two producers that publish directly. */
export const REDPANDA_TOPICS: readonly TopicSpec[] = [
	cdc("alert"),
	cdc("lease"),
	cdc("ledger"),
	{ ...cdc("recall"), name: RECALL_REPLAY_TOPIC },
	{ name: RECALL_TELEMETRY_TOPIC, partitions: 3, retentionMs: WEEK_MS, consumer: { group: RECALL_TELEMETRY_GROUP, maxLag: 1_000 } },
	// One sink drains both telemetry topics, under one group.
	{ name: TOOL_TELEMETRY_TOPIC, partitions: 3, retentionMs: WEEK_MS, consumer: { group: RECALL_TELEMETRY_GROUP, maxLag: 1_000 } },
];

/** What was read from a broker: topic names, and per-topic offsets when its metrics were read. */
export interface BrokerObservation {
	topics: readonly string[];
	offsets: BrokerOffsets | null;
}

export interface BrokerOffsets {
	/** The next offset to be written, by `topic/partition`. */
	end: ReadonlyMap<string, number>;
	/** The committed offset, by `group|topic/partition`. */
	committed: ReadonlyMap<string, number>;
}

export interface LagRow {
	topic: string;
	group: string;
	/** Records behind, summed over partitions; null when the offsets were not read or the topic has none. */
	lag: number | null;
	maxLag: number;
	state: "ok" | "lagging" | "unknown";
}

/** One lag row per topic with a consumer. A partition the group never committed counts from offset 0. Unread is `unknown`, never ok. Pure. */
export function lagRows(topics: readonly TopicSpec[], offsets: BrokerOffsets | null): LagRow[] {
	return topics.flatMap(({ name, consumer }): LagRow[] => {
		if (consumer === null) return [];
		const ends = offsets === null ? [] : [...offsets.end].filter(([key]) => key.startsWith(`${name}/`));
		const base = { topic: name, group: consumer.group, maxLag: consumer.maxLag };
		if (offsets === null || ends.length === 0) return [{ ...base, lag: null, state: "unknown" }];
		const lag = ends.reduce((sum, [key, end]) => sum + Math.max(0, end - (offsets.committed.get(`${consumer.group}|${key}`) ?? 0)), 0);
		return [{ ...base, lag, state: lag > consumer.maxLag ? "lagging" : "ok" }];
	});
}

export interface TopicPlan {
	dry_run: true;
	/** Declared here and absent on the broker, with the command an operator would run. */
	create: { topic: string; command: string }[];
	present: string[];
	/** `fabric-*` topics on the broker that this file does not declare. Reported, never removed. */
	undeclared: string[];
	lag: LagRow[];
}

/** The diff between the declared topics and a broker. Pure. */
export function planTopics(topics: readonly TopicSpec[], observed: BrokerObservation): TopicPlan {
	const have = new Set(observed.topics);
	const declared = new Set(topics.map((t) => t.name));
	return {
		dry_run: true,
		create: topics.filter((t) => !have.has(t.name)).map((t) => ({ topic: t.name, command: `rpk topic create ${t.name} -p ${t.partitions} -c retention.ms=${t.retentionMs}` })),
		present: topics.filter((t) => have.has(t.name)).map((t) => t.name),
		undeclared: [...have].filter((name) => name.startsWith(REDPANDA_TOPIC_PREFIX) && !declared.has(name)).sort(),
		lag: lagRows(topics, observed.offsets),
	};
}

const OFFSET_LINE = /^redpanda_kafka_(max_offset|consumer_group_committed_offset)\{([^}]*)\}\s+(\S+)/;

/** Reads the offsets out of Redpanda's `/public_metrics` text. Lines it does not know are ignored. */
export function parseOffsetMetrics(text: string): BrokerOffsets {
	const end = new Map<string, number>();
	const committed = new Map<string, number>();
	for (const line of text.split("\n")) {
		const match = OFFSET_LINE.exec(line);
		if (match === null) continue;
		const labels = new Map([...(match[2] ?? "").matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]] as const));
		const value = Number(match[3]);
		const topic = labels.get("redpanda_topic");
		const partition = labels.get("redpanda_partition");
		if (!Number.isFinite(value) || topic === undefined || partition === undefined) continue;
		const key = `${topic}/${partition}`;
		if (match[1] === "max_offset") end.set(key, value);
		else if (labels.has("redpanda_group")) committed.set(`${labels.get("redpanda_group")}|${key}`, value);
	}
	return { end, committed };
}
