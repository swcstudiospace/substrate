/**
 * The hosted warehouse twin as a reader (v1.19 phase 131, XFD-25 and XFD-28). Under `SUBSTRATE_DATABEND=enforce` warehouse reads
 * try the twin first and fall back to the local warehouse; `probe` and `snapshot` stay the local client's, so the `databend`
 * status row keeps meaning the local warehouse and the twin has its own row.
 */
import type { DatabendConfig } from "../config.ts";
import { type CloudPlane, readPlaced } from "./cloud.ts";
import type { DatabendClient } from "./databend.ts";
import type { CloudPlaneSettings } from "./cloud-settings.ts";

/** The twin's reach: its own URL and credentials, the local warehouse's database name and timeout. */
export function databendCloudConfig(settings: NonNullable<CloudPlaneSettings["databend"]>, local: Pick<DatabendConfig, "database" | "timeoutMs">): DatabendConfig {
	return { url: settings.url, user: settings.user, password: settings.password, database: local.database, timeoutMs: local.timeoutMs };
}

/** A coverage read is many statements in a row, each under its own timeout, so the whole read gets this many of them. */
const COVERAGE_TIMEOUTS = 10;

/** `local`, with its reads served by the twin while placement routes to it. A twin that answers a failure counts as a failed call. */
export function withWarehouseCloud(local: DatabendClient, cloud: DatabendClient, plane: CloudPlane, timeoutMs: number): DatabendClient {
	const placed = <T extends { ok: boolean; reason?: string }>(read: (client: DatabendClient) => Promise<T>, ms = timeoutMs): Promise<T> =>
		readPlaced({
			dataClass: "telemetry-olap",
			plane,
			cloud: () =>
				plane.read(async () => {
					const answer = await read(cloud);
					if (answer.ok) return answer;
					const failure = new Error("the hosted warehouse did not answer");
					if (answer.reason === "timeout") failure.name = "TimeoutError";
					throw failure;
				}, ms),
			local: () => read(local),
		});
	return {
		configured: local.configured,
		query: (sql, ms) => placed((client) => client.query(sql, ms), ms ?? timeoutMs),
		probe: (ms) => local.probe(ms),
		search: (text, limit, opts) => placed((client) => client.search(text, limit, opts)),
		coverage: () => placed((client) => client.coverage(), timeoutMs * COVERAGE_TIMEOUTS),
		snapshot: () => local.snapshot(),
	};
}
