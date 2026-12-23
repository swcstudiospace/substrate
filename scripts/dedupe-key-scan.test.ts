/**
 * XFD-33: every publish call site carries a dedupe key. The first test is the gate; the second proves it can fail.
 */
import { describe, expect, test } from "bun:test";
import { scanDedupeKeys } from "./dedupe-key-scan.ts";

/** The scan type-checks the tree, which outlasts the default 5 s on a loaded runner. */
const SCAN_MS = 120_000;

const FIXTURE = "packages/mcp-server/src/planted-publish.ts";
const PLANTED = `
import type { FabricOutbox, FabricTx, OutboxMessage, Publish } from "./fabric-outbox.ts";
import type { NatsPlane } from "./planes/nats.ts";
import type { ProduceRecord, RedpandaPlane } from "./planes/redpanda.ts";

export async function planted(nats: Pick<NatsPlane, "publish">, redpanda: RedpandaPlane, outbox: FabricOutbox, tx: FabricTx, publish: Publish, untyped: any, key: string | undefined, message: OutboxMessage): Promise<void> {
	await nats.publish("fabric.a.b", {}, {} as never);
	await redpanda.publish("fabric-cdc.a", { key: "k", value: "v" } as unknown as ProduceRecord);
	await outbox.enqueue(tx, untyped);
	await outbox.enqueue(tx, { dedupeKey: key ?? "", subject: "fabric.a.b", payload: {} });
	await publish("fabric.a.b", {}, "");
	await untyped.publish("fabric.a.b", {});
	await nats.publish("fabric.a.b", {}, { dedupeKey: "a:1" });
	await outbox.enqueue(tx, message);
	await publish("fabric.a.b", {}, message.dedupeKey);
	await publish("fabric.a.b", {}, key === undefined ? "k:1" : "");
	await publish("fabric.a.b", {}, key ?? "a:2");
}
`;

describe("dedupe-key completeness scan (XFD-33)", () => {
	test("the current tree passes, and the scan sees its publishers; each planted violation is named by file and line", () => {
		const { sites, violations } = scanDedupeKeys(undefined, { [FIXTURE]: PLANTED });
		expect(violations.filter(({ file }) => file !== FIXTURE)).toEqual([]);
		// The planted file holds ten resolvable publish calls; the rest are the tree's own.
		expect(sites - 10).toBeGreaterThanOrEqual(12);
		expect(violations).toEqual([
			{ file: FIXTURE, line: 7, reason: "no dedupe key" },
			{ file: FIXTURE, line: 8, reason: "no dedupe key" },
			{ file: FIXTURE, line: 9, reason: "no dedupe key" },
			{ file: FIXTURE, line: 10, reason: "a key that can be empty" },
			{ file: FIXTURE, line: 11, reason: "a key that can be empty" },
			{ file: FIXTURE, line: 12, reason: "an unresolved publisher" },
			{ file: FIXTURE, line: 16, reason: "a key that can be empty" },
			{ file: FIXTURE, line: 17, reason: "a key that can be empty" },
		]);
	}, SCAN_MS);
});
