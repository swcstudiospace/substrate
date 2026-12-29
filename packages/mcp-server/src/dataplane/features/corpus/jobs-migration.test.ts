import { describe, expect, test } from "bun:test";
import { list, OPERATOR, read, record, sha256Hex, world } from "./corpus.testkit.ts";
import { acceptRefresh, JOB, jobMigrationModules, MIGRATION, type JobData, type MigrationData } from "./jobs-migration.ts";
import type { ServerContext } from "../../engine/types.ts";

const trigger = { dataset: "docs", commit: "abc123", contentSha256: sha256Hex("docs") };

describe("CF-CORPUS-16 refresh jobs", () => {
	test("Given the server restarts after answering 202, when it boots, then the job is claimed again and the version is recorded once.", async () => {
		const w = world(jobMigrationModules);
		const job = record(await w.h.features.create<JobData>(JOB, trigger));
		w.corpus.refreshes = ["crash"];
		await w.h.sweep();
		expect((await read(w.h, JOB, job.key)).state).toBe("running");
		w.advance(3_600_000);
		await w.h.sweep();
		await w.h.sweep();
		expect((await read(w.h, JOB, job.key)).state).toBe("recorded");
		expect(w.h.emitted.filter((entry) => entry.payload?.["action"] === "corpus.refresh.recorded")).toHaveLength(1);
	});

	test("Given the checkout moved past the requested commit, when the job runs, then it fails with commit-mismatch and the previous pin keeps serving.", async () => {
		const w = world(jobMigrationModules);
		w.corpus.version = { commit: "old111", content_sha256: sha256Hex("old"), version: "v1" };
		const job = record(await w.h.features.create<JobData>(JOB, trigger));
		w.corpus.refreshes = [{ ok: false, reason: "commit-mismatch", retryable: false }];
		await w.h.sweep();
		const after = await read<JobData>(w.h, JOB, job.key);
		expect(after).toMatchObject({ state: "failed", data: { reason: "commit-mismatch" } });
		expect(w.corpus.version.version).toBe("v1");
	});
});

describe("CF-CORPUS-16 triggers", () => {
	test("the same trigger after a failure runs the job again", async () => {
		const w = world(jobMigrationModules);
		const context = { features: w.h.features, lock: w.h.lock, deps: { substrate: { latestDocsVersion: async () => w.corpus.version }, now: () => new Date() } } as unknown as ServerContext;
		await acceptRefresh(context, trigger);
		w.corpus.refreshes = [{ ok: false, reason: "commit-mismatch", retryable: false }];
		await w.h.sweep();
		expect(await acceptRefresh(context, trigger)).toMatchObject({ durable: true });
		await w.h.sweep();
		expect((await list<JobData>(w.h, JOB)).map((job) => job.state)).toEqual(["recorded"]);
	});

	test("a job no corpus host can run fails with that reason", async () => {
		const w = world(jobMigrationModules, { substrate: { corpusHost: () => null } as never });
		const job = record(await w.h.features.create<JobData>(JOB, trigger));
		await w.h.sweep();
		expect(await read<JobData>(w.h, JOB, job.key)).toMatchObject({ state: "failed", data: { reason: "no corpus host can run the refresh" } });
	});
});

describe("CF-CORPUS-17 embedding migration", () => {
	const old = (sha256: string) => ({ dataset: "corpus", model: "model-a", sha256, chunks: ["text"] });

	test("Given stored documents use an older model, when the migration completes, then semantic search returns them again with no client re-sending.", async () => {
		const w = world(jobMigrationModules);
		w.corpus.stored.set("d1", old("s1"));
		await w.h.sweep();
		const [migration] = await list<MigrationData>(w.h, MIGRATION);
		await w.h.act(OPERATOR, MIGRATION, migration?.key ?? "", "start");
		await w.h.sweep();
		expect((await read(w.h, MIGRATION, migration?.key ?? "")).state).toBe("complete");
		expect(w.corpus.stored.get("d1")?.model).toBe("model-b");
	});

	test("Given a document is replaced while its batch is embedding, when the batch commits, then the newer chunks are not overwritten.", async () => {
		const w = world(jobMigrationModules);
		w.corpus.stored.set("d1", old("s1"));
		await w.h.sweep();
		const [migration] = await list<MigrationData>(w.h, MIGRATION);
		await w.h.act(OPERATOR, MIGRATION, migration?.key ?? "", "start");
		const newer = { dataset: "corpus", model: "model-b", sha256: "s2", chunks: ["newer"] };
		w.corpus.onEmbed = () => void w.corpus.stored.set("d1", newer);
		await w.h.sweep();
		expect(w.corpus.stored.get("d1")).toEqual(newer);
	});
});
