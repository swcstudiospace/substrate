import { describe, expect, test } from "bun:test";
import { HOUR_MS, hourIso, merkleRootHex } from "@substrate/ledger";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SubstrateConfig } from "../../../config.ts";
import { hashRecord } from "../../../event.ts";
import { archiveFiles } from "../../../ledger-archive.ts";
import { actions, DAY, HOUR, OPERATOR, read, record, START, world } from "./fixtures.testkit.ts";
import type { PlanesPort, ScratchStore } from "./port.ts";
import { MENTAL_MODEL, mentalModelModule, VERSION_PIN, versionPinModule } from "./probes.ts";
import { RESTORE, type RestoreData, restoreModule } from "./restore.ts";

function backend(answer: string) {
	const state = { answer, down: false };
	const port: PlanesPort = {
		backendVersion: {
			pinned: () => "0.9.1",
			observe: async () => {
				if (state.down) throw new Error("connection refused");
				return state.answer;
			},
		},
	};
	return { ...world([versionPinModule], { port }), state };
}

describe("CF-PLANES-11 version pin", () => {
	test("Given a pin of 0.9.1 and a backend answering 0.10.0, when probed, then it is drifted once, not once per probe.", async () => {
		const w = backend("0.10.0");
		for (let probe = 0; probe < 3; probe += 1) {
			await w.h.sweep();
			w.advance(HOUR);
		}
		expect((await read(w.h, VERSION_PIN, "hindsight")).state).toBe("drifted");
		expect(actions(w.h).filter((action) => action === "planes.version.drifted")).toHaveLength(1);
	});

	test("Given the backend is down after matching, when probed, then the state is marked stale and no new match is recorded.", async () => {
		const w = backend("0.9.1");
		await w.h.sweep();
		w.state.down = true;
		w.advance(HOUR);
		await w.h.sweep();
		expect(await w.h.query(OPERATOR, VERSION_PIN, "status")).toMatchObject({ ok: true, result: { state: "matching", stale: true } });
		expect(actions(w.h).filter((action) => action === "planes.version.matched")).toHaveLength(1);
	});
});

function models(failing = false) {
	const sent: string[] = [];
	const port: PlanesPort = {
		mentalModels: {
			refresh: async (bank, modelId) => {
				sent.push(`${bank}/${modelId}`);
				return failing ? { failure: "status-503" } : { operationId: `op-${sent.length}` };
			},
		},
	};
	const config = { mentalModels: { models: [{ bank: "notes", id: "overview" }], warnings: [] } } as unknown as Partial<SubstrateConfig>;
	return { ...world([mentalModelModule], { port, config }), sent };
}

describe("CF-PLANES-12 mental model schedule", () => {
	test("an overdue model whose refresh fails is retried hourly, not on every sweep", async () => {
		const w = models(true);
		for (let sweep = 0; sweep < 6 * 24 * 8; sweep += 1) {
			await w.h.sweep();
			w.advance(10 * 60_000);
		}
		// The first attempt comes a period after creation; one day of hourly retries follows.
		expect(w.sent.length).toBeGreaterThan(20);
		expect(w.sent.length).toBeLessThanOrEqual(25);
	});

	test("Given a model last requested eight days ago, when the server starts, then it is requested at once and only once.", async () => {
		const w = models();
		await w.h.sweep();
		record(await w.h.act(OPERATOR, MENTAL_MODEL, "notes/overview", "request"));
		w.sent.length = 0;
		w.advance(8 * DAY);
		await w.h.sweep();
		await w.h.sweep();
		expect(w.sent).toEqual(["notes/overview"]);
	});

	test("Given daily restarts, when seven days pass, then one refresh per period is sent.", async () => {
		const w = models();
		for (let day = 0; day <= 14; day += 1) {
			await w.h.sweep();
			w.advance(DAY);
		}
		expect(w.sent).toHaveLength(2);
	});
});

const PERIOD = "2026-02-01";

/** A one-hour, two-event archive day in the shape `verifyArchive` reads. */
function archive(missingHour = false) {
	const dir = mkdtempSync(join(tmpdir(), "planes-restore-"));
	const files = archiveFiles(PERIOD);
	const hour = Math.floor(Date.parse(`${PERIOD}T10:00:00.000Z`) / HOUR_MS) * HOUR_MS;
	const events: { id: string; ts: string; session_id: string; prev: string | null; summary: string; hash: string }[] = [];
	for (const id of ["a", "b"]) {
		const rest = { id, ts: new Date(hour).toISOString(), session_id: "s1", prev: events.at(-1)?.hash ?? null, summary: `event ${id}` };
		events.push({ ...rest, hash: hashRecord(rest) });
	}
	const ingest = events.map((event) => ({ event_id: event.id, ingested_at: event.ts, event_ts: event.ts }));
	const root = merkleRootHex(events.map((event) => event.hash));
	const anchors = [{ period_start: hourIso(hour), root, event_count: 2 }, ...(missingHour ? [{ period_start: hourIso(hour + HOUR_MS), root, event_count: 1 }] : [])];
	const sha256: Record<string, string> = {};
	for (const [name, lines] of [[files.events, events], [files.ingest, ingest], [files.anchors, anchors]] as const) {
		const text = `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
		writeFileSync(join(dir, name), text);
		sha256[name] = new Bun.CryptoHasher("sha256").update(text).digest("hex");
	}
	const cursor = (event: { ts: string; id: string } | undefined) => (event === undefined ? null : { ts: event.ts, id: event.id });
	const manifest = JSON.stringify({
		day: PERIOD,
		counts: { events: 2, ingest: 2, ingestMissing: 0, anchors: anchors.length },
		first: cursor(events[0]),
		last: cursor(events.at(-1)),
		chainTip: events.at(-1)?.hash ?? null,
		hourlyRoots: { [hourIso(hour)]: root },
		sha256,
		writtenAt: new Date(START).toISOString(),
	});
	writeFileSync(join(dir, files.manifest), manifest);
	return { dir, files, events, manifestSha256: new Bun.CryptoHasher("sha256").update(manifest).digest("hex") };
}

function rehearsal(missingHour = false) {
	const source = archive(missingHour);
	const tables = new Map<string, string[]>();
	const writes: string[] = [];
	const at = (schema: string, table: string): string[] => tables.get(`${schema}.${table}`) ?? [];
	const scratch: ScratchStore = {
		create: async (schema) => {
			writes.push(schema);
		},
		append: async (schema, table, _from, lines) => {
			tables.set(`${schema}.${table}`, [...at(schema, table), ...lines]);
		},
		count: async (schema, table) => at(schema, table).length,
		read: async (schema, table, after, limit) => at(schema, table).map((line, n) => ({ n, line })).slice(after + 1, after + 1 + limit),
		drop: async (schema) => {
			tables.delete(`${schema}.events`);
			tables.delete(`${schema}.ingest`);
		},
	};
	const w = world([restoreModule], { port: { scratch, archiveDir: () => source.dir } });
	const request = { period: PERIOD, manifestSha256: source.manifestSha256 };
	return { ...w, source, writes, request };
}

describe("CF-PLANES-14 restore rehearsal", () => {
	test("Given an intact archived day, when rehearsed, then every anchored hour root is reproduced from the scratch copy.", async () => {
		const w = rehearsal();
		const created = record(await w.h.create(OPERATOR, RESTORE, w.request));
		await w.h.sweep();
		expect(await read<RestoreData>(w.h, RESTORE, created.key)).toMatchObject({ state: "proven", data: { hoursProven: 1, eventsLoaded: 2 } });
	});

	test("a day whose anchored midday hour has no events is not proven", async () => {
		const w = rehearsal(true);
		const created = record(await w.h.create(OPERATOR, RESTORE, w.request));
		await w.h.sweep();
		expect((await read(w.h, RESTORE, created.key)).state).toBe("failed");
	});

	test("Given one altered line, when rehearsed, then it fails naming the first bad hash.", async () => {
		const w = rehearsal();
		const path = join(w.source.dir, w.source.files.events);
		writeFileSync(path, readFileSync(path, "utf8").replace("event a", "event x"));
		const created = record(await w.h.create(OPERATOR, RESTORE, w.request));
		await w.h.sweep();
		expect(await read<RestoreData>(w.h, RESTORE, created.key)).toMatchObject({ state: "failed", data: { firstBadHash: w.source.events[0]?.hash } });
	});

	test("Given a scratch target that resolves to the live ledger, when requested, then it is refused before any write.", async () => {
		const w = rehearsal();
		expect(await w.h.create(OPERATOR, RESTORE, { ...w.request, target: "public" })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(w.writes).toEqual([]);
	});
});
