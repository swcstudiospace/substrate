/**
 * The FABRIC stream template (v1.19 phase 129, XFD-01). Unit tests run on a fake admin port. The live twin smoke runs only
 * when SUBSTRATE_TEST_NATS_URL names a JetStream broker, and is skipped (not passed) otherwise:
 *   SUBSTRATE_TEST_NATS_URL=nats://127.0.0.1:4222 bun test planes/nats-stream
 */
import { describe, expect, test } from "bun:test";
import { jetstreamManager } from "@nats-io/jetstream";
import { connect } from "@nats-io/transport-node";
import {
	FABRIC_STREAM_NAME,
	FABRIC_STREAM_TEMPLATE,
	type FabricStreamTemplate,
	type StreamAdmin,
	type StreamConfigView,
	ensureFabricStreamTemplate,
	jetStreamStreamAdmin,
	streamDrift,
} from "./nats-stream.ts";

class FakeAdmin implements StreamAdmin {
	config: StreamConfigView | null = null;
	calls: string[] = [];
	addFails = false;

	async info(name: string): Promise<{ config: StreamConfigView }> {
		this.calls.push(`info:${name}`);
		if (this.config === null) throw new Error("stream not found");
		return { config: { ...this.config } };
	}

	async add(config: FabricStreamTemplate): Promise<void> {
		this.calls.push("add");
		if (this.addFails) throw new Error("stream name already in use");
		this.config = { ...config, subjects: [...config.subjects] };
	}

	async update(name: string, config: Partial<FabricStreamTemplate>): Promise<void> {
		this.calls.push(`update:${name}:${Object.keys(config).sort().join(",")}`);
		this.config = { ...this.config, ...config } as StreamConfigView;
	}
}

describe("FABRIC_STREAM_TEMPLATE", () => {
	test("file storage, limits retention, discard old, bounded age, bytes and message size, one replica", () => {
		expect(FABRIC_STREAM_TEMPLATE).toMatchObject({
			name: "FABRIC",
			subjects: ["fabric.>"],
			storage: "file",
			retention: "limits",
			discard: "old",
			max_bytes: 1_073_741_824,
			max_msg_size: 1_048_576,
			num_replicas: 1,
		});
		expect(FABRIC_STREAM_TEMPLATE.max_age).toBe(7 * 24 * 3_600 * 1e9);
		expect(FABRIC_STREAM_TEMPLATE.duplicate_window).toBe(120 * 1e9);
	});
});

describe("ensureFabricStreamTemplate", () => {
	test("an absent stream is created from the template", async () => {
		const admin = new FakeAdmin();
		expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "created" });
		expect(streamDrift(admin.config ?? {})).toEqual([]);
	});

	test("a second run is idempotent: nothing is added or updated", async () => {
		const admin = new FakeAdmin();
		await ensureFabricStreamTemplate(admin);
		admin.calls = [];
		expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "unchanged" });
		expect(admin.calls).toEqual([`info:${FABRIC_STREAM_NAME}`]);
	});

	test("subjects compare as a set", () => {
		expect(streamDrift({ ...FABRIC_STREAM_TEMPLATE, subjects: ["fabric.>"] })).toEqual([]);
	});

	test("drifted mutable limits are updated in place, naming only the drifted fields", async () => {
		const admin = new FakeAdmin();
		admin.config = { ...FABRIC_STREAM_TEMPLATE, subjects: ["fabric.>"], max_bytes: 5, discard: "new" };
		expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "updated", fields: ["discard", "max_bytes"] });
		expect(admin.calls).toContain(`update:${FABRIC_STREAM_NAME}:discard,max_bytes`);
		expect(streamDrift(admin.config ?? {})).toEqual([]);
	});

	test("a stream created before the template (no message cap, no duplicate window) is brought up to it", async () => {
		const admin = new FakeAdmin();
		admin.config = { name: "FABRIC", subjects: ["fabric.>"], storage: "file", retention: "limits", discard: "old", max_age: FABRIC_STREAM_TEMPLATE.max_age, max_bytes: FABRIC_STREAM_TEMPLATE.max_bytes, num_replicas: 1 };
		const result = await ensureFabricStreamTemplate(admin);
		expect(result).toEqual({ outcome: "updated", fields: ["max_msg_size", "duplicate_window"] });
	});

	test("drifted storage or retention is reported, never recreated or updated", async () => {
		const admin = new FakeAdmin();
		admin.config = { ...FABRIC_STREAM_TEMPLATE, subjects: ["fabric.>"], storage: "memory", max_bytes: 5 };
		expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "drift", fields: ["storage"] });
		expect(admin.calls.some((call) => call.startsWith("update") || call === "add")).toBe(false);
	});

	test("the live adapter merges a patch over the broker's full current config on update", async () => {
		const current = { name: "FABRIC", subjects: ["fabric.>"], storage: "file", retention: "limits", discard: "old", max_age: 1, max_bytes: 2, max_msg_size: 3, duplicate_window: 4, num_replicas: 1, max_msgs: 123, max_consumers: 7, placement: { cluster_name: "c1" }, created: "2026-01-01T00:00:00Z", state: { messages: 7 } };
		let updated: Record<string, unknown> | null = null;
		const fakeManager = {
			streams: {
				info: async () => ({ config: { ...current } }),
				update: async (_name: string, config: Record<string, unknown>) => {
					updated = config;
				},
			},
		};
		const admin = jetStreamStreamAdmin(fakeManager as never);
		await admin.update(FABRIC_STREAM_NAME, { max_msg_size: 1_048_576 });
		// JetStream replaces the whole config, so every non-drifted writable field must survive the merge — and
		// computed read-only fields (created/state) must be stripped, not echoed back to streams.update (F-16).
		// Non-template writable fields the broker reported (max_msgs, max_consumers, placement) survive the merge.
		expect(updated).toMatchObject({ name: "FABRIC", subjects: ["fabric.>"], storage: "file", retention: "limits", discard: "old", max_age: 1, max_bytes: 2, max_msg_size: 1_048_576, duplicate_window: 4, num_replicas: 1, max_msgs: 123, max_consumers: 7, placement: { cluster_name: "c1" } });
		expect(updated).not.toHaveProperty("created");
		expect(updated).not.toHaveProperty("state");
	});

	test("an add that loses a concurrent create re-reads the existing stream and applies the template", async () => {
		let config: StreamConfigView | null = null;
		const admin: StreamAdmin = {
			info: async () => {
				if (config === null) throw new Error("stream not found");
				return { config: { ...config } };
			},
			add: async () => {
				config = { ...FABRIC_STREAM_TEMPLATE, subjects: ["fabric.>"], max_bytes: 5 };
				throw new Error("stream name already in use");
			},
			update: async (_name, patch) => {
				config = { ...config, ...patch } as StreamConfigView;
			},
		};
		expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "updated", fields: ["max_bytes"] });
		expect(streamDrift(config ?? {})).toEqual([]);
	});

	test("a non-not-found info failure surfaces as-is and never triggers a masking add (F-15)", async () => {
		let added = false;
		const admin: StreamAdmin = {
			info: async () => { throw new Error("JetStream not enabled: permission denied"); },
			add: async () => { added = true; },
			update: async () => {},
		};
		await expect(ensureFabricStreamTemplate(admin)).rejects.toThrow("JetStream not enabled");
		expect(added).toBe(false);
	});

	test("replica-count drift is reported, never updated in place (F-17)", async () => {
		const admin = new FakeAdmin();
		admin.config = { ...FABRIC_STREAM_TEMPLATE, subjects: ["fabric.>"], num_replicas: 3 };
		expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "drift", fields: ["num_replicas"] });
		expect(admin.calls.some((call) => call.startsWith("update"))).toBe(false);
	});

	test("an add that fails rejects, so connect reports the stream as not ready", async () => {
		const admin = new FakeAdmin();
		admin.addFails = true;
		await expect(ensureFabricStreamTemplate(admin)).rejects.toThrow("already in use");
	});
});

const liveUrl = process.env.SUBSTRATE_TEST_NATS_URL;

describe.skipIf(liveUrl === undefined || liveUrl === "")("live twin smoke (SUBSTRATE_TEST_NATS_URL)", () => {
	test("the template applies and a second apply is unchanged", async () => {
		const nc = await connect({ servers: liveUrl as string });
		try {
			const admin = jetStreamStreamAdmin(await jetstreamManager(nc));
			const first = await ensureFabricStreamTemplate(admin);
			expect(["created", "unchanged", "updated"]).toContain(first.outcome);
			expect(await ensureFabricStreamTemplate(admin)).toEqual({ outcome: "unchanged" });
		} finally {
			await nc.close();
		}
	});
});
