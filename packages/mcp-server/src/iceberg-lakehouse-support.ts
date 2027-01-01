/** Test events and an archive over a bucket, shared by the lakehouse unit and twin tests. */
import { S3BlobStore, type S3Like } from "./blob-store-s3.ts";
import { eventHash } from "./event.ts";
import { S3ArchiveObjectStore } from "./ledger-period-archive-s3.ts";
import type { PeriodArchivePorts } from "./ledger-period-archive.ts";
import type { SubstrateEvent } from "./types.ts";

/** `n` hash-linked events on `day` over two sessions, the way the ledger writes them. */
export function chainEvents(day: string, n: number): SubstrateEvent[] {
	const heads = new Map<string, string>();
	return Array.from({ length: n }, (_, i) => {
		const session = `s-${i % 2}`;
		const body = {
			id: `${day}-${String(i).padStart(5, "0")}`,
			ts: new Date(Date.parse(`${day}T00:00:00.000Z`) + i * 1_000).toISOString(),
			surface: "substrate" as const,
			session_id: session,
			graph_id: "g-1",
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: null,
			branch: null,
			actor: "agent" as const,
			kind: "note" as const,
			summary: `private summary ${i}`,
			payload: { i },
			prev: heads.get(session) ?? null,
		};
		const hash = eventHash(body);
		heads.set(session, hash);
		return { ...body, hash };
	});
}

export function archiveOf(bucket: S3Like, eventsOf: (day: string) => SubstrateEvent[]): PeriodArchivePorts {
	return { objects: new S3ArchiveObjectStore(bucket, { prefix: "ledger-archive/" }), blobs: new S3BlobStore(bucket, { prefix: "ledger-archive/blobs/" }), readPeriod: async (day) => eventsOf(day), now: () => new Date("2026-12-03T03:30:00.000Z") };
}
