#!/usr/bin/env bun
/**
 * The Delta runner resident's host job (substrate-delta-waker.service, docs/delta-rooms.md#the-runner-resident).
 *
 * Settings are SUBSTRATE_DELTA_RUNNER*. Exit 0: stopped or off. Exit 1: no token, or it failed. Exit 2: a bad setting.
 */
import { runResident } from "./delta-resident.ts";
import { redact } from "./redact.ts";

// A stop signal ends the loops and stops the running turn.
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

process.exitCode = await runResident(process.env, {
	out: (text) => process.stdout.write(text),
	err: (text) => process.stderr.write(text),
	signal: stop.signal,
}).catch((cause: unknown) => {
	process.stderr.write(`delta resident: ${redact(String(cause))}\n`);
	return 1;
});
