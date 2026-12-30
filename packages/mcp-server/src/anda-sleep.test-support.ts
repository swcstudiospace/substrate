/** The service seam of the MF12 sleep job: a `Substrate` over the recording {@link AndaFake}, a Greptime stand-in and a recording job scheduler. */
import type { AndaFake } from "./anda-fake.ts";
import type { JobScheduler } from "./anda-sleep.ts";
import { loadConfig } from "./config.ts";
import { Substrate } from "./service.ts";

/** The environment that configures the Brain, without which no sleep job is registered. */
export const BRAIN_ENV = { ANDA_BRAIN_URL: "http://127.0.0.1:8400", SUBSTRATE_ANDA_BRAIN: "shadow" } as const;

/** What the Greptime stand-in recorded: the recall run rows and the sleep rows the service wrote. */
export interface GreptimeRecorder {
	recallRuns: unknown[];
	sleepRows: unknown[];
}

/** A Greptime stand-in: the reads the service makes return nothing, and the writes it makes are recorded. */
function greptimeStub(recorder: GreptimeRecorder): object {
	return {
		sql: async () => [],
		insertAndaRecallRun: async (row: unknown) => {
			recorder.recallRuns.push(row);
		},
		insertAndaSleepRun: async (row: unknown) => {
			recorder.sleepRows.push(row);
		},
		latestAndaSleepSettled: async () => null,
	};
}

export function recordingScheduler(): { scheduler: JobScheduler; registrations: { name: string; intervalMs: number }[] } {
	const registrations: { name: string; intervalMs: number }[] = [];
	const scheduler: JobScheduler = {
		register(name, intervalMs) {
			registrations.push({ name, intervalMs });
			return { cancel: () => undefined };
		},
	};
	return { scheduler, registrations };
}

export function substrateOver(fake: AndaFake, env: Record<string, string>, scheduler: JobScheduler, greptime: GreptimeRecorder | null): Substrate {
	return new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "enforce", ...env }), {
		index: null,
		greptime: (greptime === null ? null : greptimeStub(greptime)) as never,
		andaFetch: fake.fetch,
		jobScheduler: scheduler,
	});
}

export function freshRecorder(): GreptimeRecorder {
	return { recallRuns: [], sleepRows: [] };
}
