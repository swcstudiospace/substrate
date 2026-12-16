import { describe, expect, test } from "bun:test";
import { CdcPublishError, CdcSubjectError, cdcLagMs, dedupingConsumer, keyForPayload, redpandaPublisher, topicForSubject } from "./cdc-relay.ts";
import { RedpandaPlane, createFakeRedpandaPort } from "./planes/redpanda.ts";

describe("subject mapping", () => {
	test("maps the table token to a cdc topic and refuses non-fabric subjects", () => {
		expect(topicForSubject("fabric.lease.claim")).toBe("fabric-cdc.lease");
		expect(() => topicForSubject("other.lease.claim")).toThrow(CdcSubjectError);
		expect(() => topicForSubject("fabric.lease")).toThrow(CdcSubjectError);
		expect(() => topicForSubject("fabric.le ase.x")).toThrow(CdcSubjectError);
	});
	test("keys by entity id, then falls back to the subject", () => {
		expect(keyForPayload("fabric.lease.claim", { id: "n1" })).toBe("n1");
		expect(keyForPayload("fabric.lease.claim", { lease_id: "l9", id: "" })).toBe("l9");
		expect(keyForPayload("fabric.lease.claim", { graph_id: "g1", node_id: "n2", epoch: 3, holder: "claude" })).toBe("g1:n2");
		expect(keyForPayload("fabric.lease.claim", { x: 1 })).toBe("fabric.lease.claim");
		expect(keyForPayload("fabric.lease.claim", null)).toBe("fabric.lease.claim");
	});
});

describe("redpandaPublisher", () => {
	const mk = (mode: "shadow" | "off" = "shadow") => {
		const port = createFakeRedpandaPort();
		return { port, plane: new RedpandaPlane({ mode, port, deadlineMs: 25 }) };
	};
	test("lands the change on the cdc topic keyed by entity with the msg id as dedupe key", async () => {
		const { port, plane } = mk();
		await redpandaPublisher(plane)("fabric.lease.claim", { id: "n1", holder: "a" }, "msg-1");
		const all = [...port.log.values()].flat();
		expect(all).toHaveLength(1);
		expect(all[0]).toMatchObject({ topic: "fabric-cdc.lease", key: "n1", dedupeKey: "msg-1" });
		expect(JSON.parse(all[0]?.value ?? "{}")).toEqual({ subject: "fabric.lease.claim", payload: { id: "n1", holder: "a" } });
	});
	test("throws when the plane did not publish, so the outbox keeps the row", async () => {
		const { port, plane } = mk();
		port.failNext();
		await expect(redpandaPublisher(plane)("fabric.lease.claim", { id: "n1" }, "m")).rejects.toBeInstanceOf(CdcPublishError);
		const off = mk("off");
		await expect(redpandaPublisher(off.plane)("fabric.lease.claim", { id: "n1" }, "m")).rejects.toMatchObject({ outcome: "skipped" });
		expect(off.port.calls).toBe(0);
	});
});

describe("lag and dedupe", () => {
	test("lag is null with nothing pending and never negative", () => {
		expect(cdcLagMs(null, 1000)).toBeNull();
		expect(cdcLagMs(400, 1000)).toBe(600);
		expect(cdcLagMs(2000, 1000)).toBe(0);
	});
	test("a duplicate delivery yields one downstream effect", async () => {
		const effects: string[] = [];
		const handle = dedupingConsumer(async (r) => { effects.push(r.value); });
		const rec = { topic: "t", partition: 0, offset: 0, key: "k", value: "v", dedupeKey: "d1" };
		await handle([rec, { ...rec, offset: 1 }]);
		await handle([{ ...rec, offset: 2 }]);
		expect(effects).toEqual(["v"]);
	});
	test("the dedupe set is bounded, so an evicted key is applied again", async () => {
		const effects: string[] = [];
		const handle = dedupingConsumer(async (r) => { effects.push(r.dedupeKey); }, { capacity: 2 });
		const r = (d: string) => ({ topic: "t", partition: 0, offset: 0, key: "k", value: "v", dedupeKey: d });
		await handle([r("a"), r("b"), r("c"), r("a")]);
		expect(effects).toEqual(["a", "b", "c", "a"]);
	});
});
