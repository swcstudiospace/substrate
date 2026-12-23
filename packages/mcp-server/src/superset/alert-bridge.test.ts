/** XFD-48: a webhook delivery to a publish, over a fake NATS port. */
import { describe, expect, test } from "bun:test";
import { NatsPlane, type NatsPort } from "../planes/nats.ts";
import { REPEAT_WINDOW_MS, SUPERSET_ALERT_SUBJECT, SupersetAlertBridge } from "./alert-bridge.ts";

const body = (name = "Sync lag over a day", header: Record<string, unknown> = { chart_id: 4, dashboard_id: null, notification_type: "Alert" }): string => JSON.stringify({ name, header, text: "SECRET summary from an agent", description: "SECRET", url: "https://superset.internal/x?token=SECRET" });

function harness(options: { mode?: "shadow" | "off"; fail?: number } = {}) {
	const sent: { subject: string; payload: string; msgId: string }[] = [];
	let failures = options.fail ?? 0;
	const port: NatsPort = {
		publish: async (message) => {
			if (failures > 0) { failures -= 1; throw new Error("down"); }
			sent.push(message);
		},
		pull: async () => [],
		probe: async () => {},
		close: async () => {},
	};
	const clock = { ms: 1_000 * REPEAT_WINDOW_MS };
	const plane = new NatsPlane({ mode: options.mode ?? "shadow", port });
	return { sent, clock, bridge: new SupersetAlertBridge(() => plane, () => clock.ms) };
}

describe("Superset alert to fabric event", () => {
	test("one alert is one event on fabric.alert.superset.fired, and it carries numbers only", async () => {
		const { sent, bridge } = harness();
		expect(await bridge.deliver(body())).toBe("published");
		expect(sent.map(({ subject, payload }) => [subject, JSON.parse(payload)])).toEqual([[SUPERSET_ALERT_SUBJECT, { alerts: 1, chart_id: 4, dashboard_id: null }]]);
		expect(JSON.stringify(sent)).not.toMatch(/SECRET|Sync lag|superset\.internal/);
	});

	test("Superset's retries of one delivery, in turn or at once, publish once", async () => {
		const { sent, clock, bridge } = harness();
		expect(await Promise.all([bridge.deliver(body()), bridge.deliver(body())])).toEqual(["published", "repeat"]);
		clock.ms += REPEAT_WINDOW_MS - 1;
		expect(await bridge.deliver(body())).toBe("repeat");
		expect(sent).toHaveLength(1);
	});

	test("the same alert firing again after the window, and another alert, are events of their own", async () => {
		const { sent, clock, bridge } = harness();
		await bridge.deliver(body());
		await bridge.deliver(body("Another"));
		clock.ms += REPEAT_WINDOW_MS;
		expect(await bridge.deliver(body())).toBe("published");
		expect(sent).toHaveLength(3);
		// A genuinely new identical alert after the window gets a new broker key, not a duplicate the broker drops.
		expect(sent[2]?.msgId).not.toBe(sent[0]?.msgId);
	});

	test("a failed publish is reported, and its retry publishes under the key the first attempt used", async () => {
		const { sent, clock, bridge } = harness({ fail: 1 });
		expect(await bridge.deliver(body())).toBe("not-published");
		clock.ms += 20_000;
		expect(await bridge.deliver(body())).toBe("published");
		const again = harness();
		await again.bridge.deliver(body());
		expect(sent.map((message) => message.msgId)).toEqual(again.sent.map((message) => message.msgId));
	});

	test("a retry that succeeds at the window edge restarts the window from the success", async () => {
		const { sent, clock, bridge } = harness({ fail: 1 });
		expect(await bridge.deliver(body())).toBe("not-published");
		clock.ms += REPEAT_WINDOW_MS - 1;
		expect(await bridge.deliver(body())).toBe("published");
		// One second past the first attempt's window, this is still a repeat of the successful publish.
		clock.ms += 1;
		expect(await bridge.deliver(body())).toBe("repeat");
		clock.ms += REPEAT_WINDOW_MS - 1;
		expect(await bridge.deliver(body())).toBe("published");
		expect(sent).toHaveLength(2);
	});

	test("concurrent deliveries after a failed publish start only one retry publish", async () => {
		const { sent, bridge } = harness({ fail: 1 });
		const outcomes = await Promise.all([bridge.deliver(body()), bridge.deliver(body()), bridge.deliver(body())]);
		expect([...outcomes].sort()).toEqual(["not-published", "published", "repeat"]);
		expect(sent).toHaveLength(1);
	});

	test("no broker, a broker that is off, and a body that is not a notification publish nothing", async () => {
		expect(await new SupersetAlertBridge(() => null).deliver(body())).toBe("nats-off");
		const off = harness({ mode: "off" });
		expect(await off.bridge.deliver(body())).toBe("not-published");
		const { sent, bridge } = harness();
		for (const bad of ["", "{", "[]", "null", "{}", '{"name":"x"}', '{"name":1,"header":{}}']) expect(await bridge.deliver(bad)).toBe("malformed");
		expect([...sent, ...off.sent]).toEqual([]);
		await bridge.deliver(body("x", { chart_id: "4; drop", dashboard_id: -1 }));
		expect(JSON.parse(sent[0]?.payload ?? "")).toEqual({ alerts: 1, chart_id: null, dashboard_id: null });
	});
});
