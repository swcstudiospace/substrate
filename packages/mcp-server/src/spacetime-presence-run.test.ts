// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "bun:test";
import { createEventPort, LIST_OPEN_SESSIONS_SQL } from "./spacetime-presence-run.ts";

describe("createEventPort", () => {
	test("PRESENCE_EVENTS=0 returns a synthetic ack, not null", async () => {
		const port = createEventPort({ PRESENCE_EVENTS: "0" });
		expect(await port.publish("continuum.presence.session.open", {}, "k")).not.toBeNull();
	});
});

describe("LIST_OPEN_SESSIONS_SQL", () => {
	test("filters to open rows in SQL", () => {
		expect(LIST_OPEN_SESSIONS_SQL).toContain("WHERE state = 'open'");
	});
});
