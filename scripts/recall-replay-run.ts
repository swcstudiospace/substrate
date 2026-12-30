/**
 * `bun scripts/recall-replay-run.ts --baseline '{"index":1}' --candidate '{"index":2}' [--k N] [--max N]` (NF21).
 *
 * Reads the recorded recalls on `fabric-cdc.recall` in a fresh consumer group, joins each with its `recall_feedback` verdicts, replays
 * them under both weightings and prints the report as JSON. A source a weighting does not name weighs 1.
 *
 * Read-only: nothing is published, enqueued or anchored, and no table is written. The only broker state it changes is the offsets of
 * its own throwaway group.
 *
 * Reads `SUBSTRATE_REDPANDA`, `SUBSTRATE_REDPANDA_PROXY_URL` and `SUBSTRATE_PG_URL` by name (never printed).
 * Exit: 0 report printed, 1 the topic or the database could not be read, 2 usage or configuration.
 */
import { IndexStore } from "../packages/mcp-server/src/index-store.ts";
import { type RedpandaPlane, parseRedpandaMode, startRedpandaPlane } from "../packages/mcp-server/src/planes/redpanda.ts";
import { RECALL_REPLAY_TOPIC } from "../packages/mcp-server/src/recall-replay-producer.ts";
import { type Weights, joinVerdicts, parseRecallRecord, replayRecalls } from "../packages/mcp-server/src/recall-replay.ts";

const USAGE = "usage: bun scripts/recall-replay-run.ts --baseline <json weights> --candidate <json weights> [--k N] [--max N]\n";
const DEFAULT_MAX_RECORDS = 100_000;
const BATCH = 1_000;
const POLL_TIMEOUT_MS = 1_000;
/** A new consumer's first fetch can answer empty before its partitions are assigned, so one empty poll does not end the read. */
const EMPTY_POLLS_TO_STOP = 3;

export interface ReplayRunDeps {
	/** Null when the Redpanda plane is off. Throws on a bad mode or proxy URL. */
	openStream(env: Record<string, string | undefined>): Promise<Pick<RedpandaPlane, "consumeBatch" | "close"> | null>;
	openStore(url: string): Pick<IndexStore, "feedbackForRecalls" | "close">;
	out(text: string): void;
	err(text: string): void;
}

const liveDeps: ReplayRunDeps = {
	openStream: async (env) => startRedpandaPlane({ mode: parseRedpandaMode(env.SUBSTRATE_REDPANDA), proxyUrl: env.SUBSTRATE_REDPANDA_PROXY_URL }),
	openStore: (url) => new IndexStore(url),
	out: (text) => void process.stdout.write(text),
	err: (text) => void process.stderr.write(text),
};

interface Args {
	baseline: Weights;
	candidate: Weights;
	k: number | undefined;
	max: number;
}

/** A JSON object of source name to finite, non-negative weight; null for anything else. */
function parseWeights(raw: string): Weights | null {
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	return Object.values(value).every((w) => typeof w === "number" && Number.isFinite(w) && w >= 0) ? (value as Weights) : null;
}

function parseArgs(argv: readonly string[]): Args | null {
	const seen = new Map<string, string>();
	for (let i = 0; i < argv.length; i += 2) {
		const flag = argv[i] as string;
		const value = argv[i + 1];
		if (!["--baseline", "--candidate", "--k", "--max"].includes(flag) || value === undefined || seen.has(flag)) return null;
		seen.set(flag, value);
	}
	for (const flag of ["--k", "--max"]) {
		const value = seen.get(flag);
		if (value !== undefined && !/^[1-9][0-9]{0,8}$/.test(value)) return null;
	}
	const baseline = parseWeights(seen.get("--baseline") ?? "");
	const candidate = parseWeights(seen.get("--candidate") ?? "");
	if (baseline === null || candidate === null) return null;
	const k = seen.get("--k");
	return { baseline, candidate, k: k === undefined ? undefined : Number(k), max: Number(seen.get("--max") ?? DEFAULT_MAX_RECORDS) };
}

/** A record's JSON value; a value that is not JSON is kept as its text, which the replay counts as skipped. */
function decoded(value: string): unknown {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return value;
	}
}

/** The topic's records, one per dedupe key, at most `max`. Null when the broker could not be read. */
async function readRecords(stream: Pick<RedpandaPlane, "consumeBatch">, max: number): Promise<unknown[] | null> {
	const group = `substrate-recall-replay-${crypto.randomUUID()}`;
	const records = new Map<string, unknown>();
	let empty = 0;
	while (records.size < max && empty < EMPTY_POLLS_TO_STOP) {
		const outcome = await stream.consumeBatch(
			group,
			[RECALL_REPLAY_TOPIC],
			async (batch) => {
				for (const r of batch) {
					if (records.size >= max) break;
					records.set(r.dedupeKey, decoded(r.value));
				}
			},
			{ max: BATCH, timeoutMs: POLL_TIMEOUT_MS },
		);
		if (outcome.status === "empty") empty += 1;
		else if (outcome.status === "committed") empty = 0;
		else return null;
	}
	return [...records.values()];
}

export async function runRecallReplay(argv: readonly string[], env: Record<string, string | undefined>, deps: ReplayRunDeps = liveDeps): Promise<0 | 1 | 2> {
	const args = parseArgs(argv);
	if (args === null) {
		deps.err(USAGE);
		return 2;
	}
	for (const name of ["SUBSTRATE_REDPANDA", "SUBSTRATE_PG_URL"]) {
		if (env[name]?.trim()) continue;
		deps.err(`recall replay: ${name} is not set\n`);
		return 2;
	}
	let stream: Awaited<ReturnType<ReplayRunDeps["openStream"]>>;
	try {
		stream = await deps.openStream(env);
	} catch {
		// The cause can carry the configured URL, which is never printed.
		deps.err("recall replay: invalid Redpanda configuration (SUBSTRATE_REDPANDA, SUBSTRATE_REDPANDA_PROXY_URL)\n");
		return 2;
	}
	if (stream === null) {
		deps.err("recall replay: SUBSTRATE_REDPANDA is off\n");
		return 2;
	}
	let store: ReturnType<ReplayRunDeps["openStore"]> | null = null;
	try {
		const records = await readRecords(stream, args.max);
		if (records === null) {
			deps.err("recall replay: the topic could not be read\n");
			return 1;
		}
		const ids = records.flatMap((raw) => parseRecallRecord(raw)?.recallId ?? []);
		store = deps.openStore((env.SUBSTRATE_PG_URL as string).trim());
		const joined = joinVerdicts(records, await store.feedbackForRecalls(ids));
		const report = replayRecalls(joined, args.baseline, args.candidate, args.k === undefined ? {} : { k: args.k });
		deps.out(`${JSON.stringify(report, null, 2)}\n`);
		return 0;
	} catch {
		deps.err("recall replay: the recorded recalls or their verdicts could not be read\n");
		return 1;
	} finally {
		await stream.close();
		await store?.close();
	}
}

if (import.meta.main) process.exit(await runRecallReplay(process.argv.slice(2), process.env));
