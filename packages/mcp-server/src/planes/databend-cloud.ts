/**
 * The hosted warehouse twin as a reader (v1.19 phase 131, XFD-25 and XFD-28). Under `SUBSTRATE_DATABEND=enforce` warehouse reads
 * try the twin first and fall back to the local warehouse; `probe` and `snapshot` stay the local client's, so the `databend`
 * status row keeps meaning the local warehouse and the twin has its own row.
 */
import type { DatabendConfig } from "../config.ts";
import { type CloudPlane, readPlaced } from "./cloud.ts";
import { WH_VIEWS, type DatabendClient } from "./databend.ts";
import type { CloudPlaneSettings } from "./cloud-settings.ts";

/** The twin's reach: its own URL and credentials, the local warehouse's database name and timeout. */
export function databendCloudConfig(settings: NonNullable<CloudPlaneSettings["databend"]>, local: Pick<DatabendConfig, "database" | "timeoutMs">): DatabendConfig {
	return { url: settings.url, user: settings.readUser ?? settings.user, password: settings.readPassword ?? settings.password, database: local.database, timeoutMs: local.timeoutMs };
}

/** A coverage read is many statements in a row (one table UNION, one count per view, plus stale/provenance), each under its own timeout, so the plane deadline must cover every statement or it fires mid-batch while statements progress. */
const COVERAGE_TIMEOUTS = 1 + WH_VIEWS.length + 2;

const anySignal = (signals: readonly AbortSignal[]): AbortSignal => {
	if (typeof AbortSignal.any === "function") return AbortSignal.any(signals);
	const controller = new AbortController();
	for (const signal of signals) {
		if (signal.aborted) controller.abort(signal.reason);
		else signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
	}
	return controller.signal;
};

/** `local`, with its reads served by the twin while placement routes to it. A twin that answers a failure counts as a failed call. */
export function withWarehouseCloud(local: DatabendClient, cloud: DatabendClient, plane: CloudPlane, timeoutMs: number): DatabendClient {
	// A caller-supplied signal is forwarded on both paths: combined with the plane deadline for the twin (either
	// abort wins), and as-is for the local read, so a caller can always cancel through this wrapper.
	const placed = <T extends { ok: boolean; reason?: string }>(read: (client: DatabendClient, signal: AbortSignal) => Promise<T>, ms = timeoutMs, caller?: AbortSignal, boundLocal = true): Promise<T> =>
		readPlaced({
			dataClass: "telemetry-olap",
			plane,
			cloud: () => {
				// The plane deadline aborts the twin's in-flight request, so a timed-out read does not leak a hung statement in the background (F-6).
				const controller = new AbortController();
				const timer = setTimeout(() => controller.abort(), ms);
				const signal = caller === undefined ? controller.signal : anySignal([controller.signal, caller]);
				return plane.read(async () => {
					const answer = await read(cloud, signal);
					if (answer.ok) return answer;
					const failure = new Error("the hosted warehouse did not answer");
					if (answer.reason === "timeout") failure.name = "TimeoutError";
					throw failure;
				}, ms).finally(() => clearTimeout(timer));
			},
			local: () => {
				// Coverage is exempt (F-14): its many sequential per-statement timeouts must not be cut by a multiplier that drifts from the statement count.
				if (!boundLocal) return read(local, caller ?? new AbortController().signal);
				// Bound the local fallback by the same overall deadline (F-1): search/coverage otherwise run
				// statements×timeoutMs with only per-statement limits, far past the caller's budget.
				const controller = new AbortController();
				const timer = setTimeout(() => controller.abort(), ms);
				const signal = caller === undefined ? controller.signal : anySignal([controller.signal, caller]);
				return read(local, signal).finally(() => clearTimeout(timer));
			},
		});
	return {
		configured: local.configured,
		query: (sql, ms, signal) => placed((client, sig) => client.query(sql, ms ?? timeoutMs, sig), ms ?? timeoutMs, signal),
		probe: (ms) => local.probe(ms),
		// search() takes no timeout in the client interface; its statements use the client's own timeoutMs, which databendCloudConfig sets to this same timeoutMs, so the plane deadline is threaded explicitly here to match.
		search: (text, limit, opts) => placed((client, sig) => client.search(text, limit, { ...opts, signal: sig }), timeoutMs, opts?.signal),
		// One overall deadline for the batch (F-61): the plane/wrapper abort and coverageWorker's per-statement caps share it, for the twin and the local fallback alike.
		coverage: (signal) => placed((client, sig) => client.coverage(sig, timeoutMs * COVERAGE_TIMEOUTS), timeoutMs * COVERAGE_TIMEOUTS, signal, true),
		snapshot: () => local.snapshot(),
	};
}
