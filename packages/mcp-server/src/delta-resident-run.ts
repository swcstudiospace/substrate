#!/usr/bin/env bun
/**
 * The Delta runner resident's host job (substrate-delta-waker.service, docs/delta-rooms.md#the-runner-resident).
 *
 * Settings are SUBSTRATE_DELTA_RUNNER*. `--probe owner/name` runs one test turn instead. Exit 0: stopped or off. Exit 1: no token, or it failed. Exit 2: a bad setting.
 */
import { runProbe, runResident } from "./delta-resident.ts";
import { redact } from "./redact.ts";

// A stop signal ends the loops and stops the running turn.
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

const io = {
	out: (text: string) => void process.stdout.write(text),
	err: (text: string) => void process.stderr.write(text),
	signal: stop.signal,
};
const [mode, repo] = process.argv.slice(2);

process.exitCode = await (mode === "--probe" ? runProbe(process.env, repo ?? "", io) : runResident(process.env, io)).catch((cause: unknown) => {
	process.stderr.write(`delta resident: ${redact(String(cause))}\n`);
	return 1;
});
