/**
 * The feature engine's Postgres/TimescaleDB store (migration step 75). A move updates the record only while it is at the
 * version it was read at, and writes its history row in the same transaction.
 */
import type { SQL } from "bun";
import { redact } from "../../redact.ts";
import type { Surface } from "../../types.ts";
import { FEATURES } from "../catalogue/index.ts";
import { DATAPLANE_HYPERTABLE_SQL } from "./migration.ts";
import type { FeatureStore, StoreFilter, Transition } from "./store.ts";
import type { FeatureId, FeatureRecord } from "./types.ts";

/** How long a failed hypertable conversion waits before a write tries it again. */
const PARTITION_RETRY_MS = 60_000;

/** Each feature's catalogue dataset name, the part of its `store` after the engine's name. */
const DATASETS: ReadonlyMap<string, string> = new Map(FEATURES.map((spec) => [spec.id, spec.store.slice(spec.store.indexOf(":") + 1)]));

interface RecordRow {
	feature: FeatureId;
	record_key: string;
	state: string;
	version: number;
	owner: Surface;
	repo: string | null;
	data: string;
	created_at: Date | string;
	updated_at: Date | string;
}

interface TransitionRow {
	version: number;
	action: string;
	from_state: string | null;
	to_state: string;
	actor: Surface;
	input_digest: string | null;
	event: string | null;
	moved_at: Date | string;
}

function recordOf(row: RecordRow): FeatureRecord {
	return {
		feature: row.feature,
		key: row.record_key,
		state: row.state,
		version: Number(row.version),
		owner: row.owner,
		repo: row.repo,
		data: JSON.parse(row.data),
		createdAt: new Date(row.created_at).toISOString(),
		updatedAt: new Date(row.updated_at).toISOString(),
	};
}

function appendTransition(tx: SQL, row: Transition) {
	return tx`
		insert into dataplane_transitions (feature, record_key, version, action, from_state, to_state, actor, input_digest, event, moved_at)
		values (${row.feature}, ${row.key}, ${row.version}, ${row.action}, ${row.from}, ${row.to}, ${row.actor}, ${row.inputDigest}, ${row.event}, ${row.at}::timestamptz)`;
}

export class PostgresFeatureStore implements FeatureStore {
	private partitioned: Promise<unknown> | undefined;
	private retryAt = 0;

	constructor(private readonly sql: SQL) {}

	/** Turns the history into a hypertable once per store; on failure it stays a plain table until a later write retries. */
	private partition(): Promise<unknown> {
		if (this.partitioned !== undefined && (this.retryAt === 0 || Date.now() < this.retryAt)) return this.partitioned;
		const first = this.partitioned === undefined;
		this.retryAt = 0;
		this.partitioned = this.sql.unsafe(DATAPLANE_HYPERTABLE_SQL).catch((cause: unknown) => {
			this.retryAt = Date.now() + PARTITION_RETRY_MS;
			if (first) process.stderr.write(`[substrate] dataplane_transitions stays a plain table: ${redact(String(cause))}\n`);
		});
		return this.partitioned;
	}

	async get(feature: FeatureId, key: string): Promise<FeatureRecord | null> {
		const rows = (await this.sql`
			select feature, record_key, state, version, owner, repo, data::text as data, created_at, updated_at
			from dataplane_records where feature = ${feature} and record_key = ${key}`) as RecordRow[];
		const row = rows[0];
		return row === undefined ? null : recordOf(row);
	}

	async list(feature: FeatureId, filter: StoreFilter): Promise<FeatureRecord[]> {
		const states = filter.state === undefined ? null : JSON.stringify(typeof filter.state === "string" ? [filter.state] : filter.state);
		const visible = filter.visibleRepos === null ? null : JSON.stringify(filter.visibleRepos);
		const owner = filter.owner ?? null;
		const repo = filter.repo ?? null;
		const prefix = filter.keyPrefix ?? null;
		const at = filter.after?.updatedAt ?? null;
		const from = filter.after?.key ?? null;
		const oldest = filter.order === "oldest";
		const beyond = oldest ? this.sql`updated_at > ${at}::timestamptz` : this.sql`updated_at < ${at}::timestamptz`;
		const order = oldest ? this.sql`updated_at, record_key` : this.sql`updated_at desc, record_key`;
		const rows = (await this.sql`
			select feature, record_key, state, version, owner, repo, data::text as data, created_at, updated_at
			from dataplane_records
			where feature = ${feature}
				and (${at}::text is null or ${beyond} or (updated_at = ${at}::timestamptz and record_key > ${from}::text))
				and (${states}::text is null or state in (select jsonb_array_elements_text(${states}::text::jsonb)))
				and (${owner}::text is null or owner = ${owner}::text)
				and (${repo}::text is null or repo = ${repo}::text)
				and (${visible}::text is null or repo is null or lower(btrim(repo)) in (select jsonb_array_elements_text(${visible}::text::jsonb)))
				and (${prefix}::text is null or starts_with(record_key, ${prefix}::text))
			order by ${order}
			limit ${filter.limit}`) as RecordRow[];
		return rows.map(recordOf);
	}

	async insert(record: FeatureRecord, transition: Transition): Promise<boolean> {
		await this.partition();
		// Read committed whatever the database's default, so a lost race stores nothing rather than failing to serialize.
		return this.sql.begin("isolation level read committed", async (tx: SQL) => {
			const stored = await tx`
				insert into dataplane_records (feature, record_key, dataset, state, version, owner, repo, data, created_at, updated_at)
				values (${record.feature}, ${record.key}, ${DATASETS.get(record.feature) ?? record.feature}, ${record.state}, ${record.version}, ${record.owner},
					${record.repo}, ${JSON.stringify(record.data)}::text::jsonb, ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)
				on conflict (feature, record_key) do nothing
				returning version`;
			if (stored.length === 0) return false;
			await appendTransition(tx, transition);
			return true;
		});
	}

	async swap(record: FeatureRecord, transition: Transition): Promise<boolean> {
		await this.partition();
		return this.sql.begin("isolation level read committed", async (tx: SQL) => {
			const moved = await tx`
				update dataplane_records
				set state = ${record.state}, version = ${record.version}, data = ${JSON.stringify(record.data)}::text::jsonb, updated_at = ${record.updatedAt}::timestamptz
				where feature = ${record.feature} and record_key = ${record.key} and version = ${record.version - 1}
				returning version`;
			if (moved.length === 0) return false;
			await appendTransition(tx, transition);
			return true;
		});
	}

	async lastTransition(feature: FeatureId, key: string): Promise<Transition | null> {
		const rows = (await this.sql`
			select version, action, from_state, to_state, actor, input_digest, event, moved_at
			from dataplane_transitions where feature = ${feature} and record_key = ${key}
			order by version desc limit 1`) as TransitionRow[];
		const row = rows[0];
		if (row === undefined) return null;
		return {
			feature,
			key,
			version: Number(row.version),
			action: row.action,
			from: row.from_state,
			to: row.to_state,
			actor: row.actor,
			inputDigest: row.input_digest,
			event: row.event,
			at: new Date(row.moved_at).toISOString(),
		};
	}
}
