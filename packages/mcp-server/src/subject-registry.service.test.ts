/** XFD-10: the operator's subject-registry snapshot as the running service uses it. */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { gatherFabricFacts } from "./fabric/gather.ts";
import { buildFabricStatus, natsRow } from "./fabric/status.ts";
import { FABRIC_SUBJECTS, FABRIC_SUBJECTS_VERSION } from "./fabric/subjects.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";

async function running(registryFile: string): Promise<Substrate> {
	// NATS off still loads the registry and dials nothing.
	const substrate = new Substrate(loadConfig({ SUBSTRATE_NATS: "off", SUBSTRATE_FABRIC_REGISTRY_FILE: registryFile }), { index: null, greptime: null });
	await substrate.startFabricDataplane(null);
	return substrate;
}

describe("the subject-registry snapshot (XFD-10)", () => {
	test("a subject the snapshot adds is classed by it, so it is shed like any derived one", async () => {
		const dir = mkdtempSync(join(tmpdir(), "registry-"));
		const added = "fabric.zz.probe.sent";
		const path = join(dir, "registry.json");
		writeFileSync(path, JSON.stringify({ version: FABRIC_SUBJECTS_VERSION, entries: [...FABRIC_SUBJECTS, { subject: added, class: "derived", legacy: false, summary: "added by the snapshot" }] }));
		const substrate = await running(path);
		try {
			substrate.outboxShedGate.observe({ depth: 1_000_000 });
			expect(substrate.outboxShedGate.admits(added)).toBe(false);
			expect(substrate.fabricSources().subjectRegistry?.()).toMatchObject({ source: "snapshot", status: "ok", fallback: null });
		} finally {
			await substrate.stopFabricDataplane();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a snapshot others can write, one past the size cap, or a FIFO is refused and the static registry stays in force", async () => {
		const dir = mkdtempSync(join(tmpdir(), "registry-"));
		const body = JSON.stringify({ version: FABRIC_SUBJECTS_VERSION, entries: FABRIC_SUBJECTS });
		const shared = join(dir, "shared.json");
		writeFileSync(shared, body);
		chmodSync(shared, 0o666);
		const huge = join(dir, "huge.json");
		writeFileSync(huge, " ".repeat(1_048_577) + body);
		const fifo = join(dir, "fifo.json");
		Bun.spawnSync(["mkfifo", fifo]);
		try {
			for (const path of [shared, huge, fifo]) {
				const substrate = await running(path);
				expect(substrate.fabricSources().subjectRegistry?.()).toMatchObject({ source: "static", fallback: "unreachable" });
				await substrate.stopFabricDataplane();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("an unreadable snapshot leaves the static registry in force and the nats row says so", async () => {
		const substrate = await running(join(tmpdir(), "no-such-registry.json"));
		try {
			const subject = defined(FABRIC_SUBJECTS.find((entry) => entry.class === "authoritative" && !entry.subject.endsWith("."))).subject;
			substrate.outboxShedGate.observe({ depth: 1_000_000 });
			expect(substrate.outboxShedGate.admits(subject)).toBe(true);
			const status = buildFabricStatus(await gatherFabricFacts(substrate.fabricSources()));
			expect(status.nats).toMatchObject({ registry: { source: "static", fallback: "unreachable" } });
		} finally {
			await substrate.stopFabricDataplane();
		}
	});

	test("SUBSTRATE_NATS=off still loads the snapshot, and stop reverts to static (F-1/F-3)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "registry-"));
		const added = "fabric.zz.probe.sent";
		const path = join(dir, "registry.json");
		writeFileSync(path, JSON.stringify({ version: FABRIC_SUBJECTS_VERSION, entries: [...FABRIC_SUBJECTS, { subject: added, class: "derived", legacy: false, summary: "added by the snapshot" }] }));
		const substrate = new Substrate(loadConfig({ SUBSTRATE_NATS: "off", SUBSTRATE_FABRIC_REGISTRY_FILE: path }), { index: null, greptime: null });
		try {
			await substrate.startFabricDataplane(null);
			substrate.outboxShedGate.observe({ depth: 1_000_000 });
			expect(substrate.fabricSources().subjectRegistry?.()).toMatchObject({ source: "snapshot", status: "ok", fallback: null });
			expect(substrate.outboxShedGate.admits(added)).toBe(false);
			// F-2: a null nats snapshot (plane not yet running) still carries the registry field.
			const notStarted = await gatherFabricFacts({ ...substrate.fabricSources(), natsSnapshot: () => null });
			expect(notStarted.nats).toMatchObject({ state: "unknown", registry: { source: "snapshot", fallback: null } });
			const { natsSnapshot: _omitted, ...withoutNats } = substrate.fabricSources();
			const noSource = await gatherFabricFacts(withoutNats);
			expect(noSource.nats).toMatchObject({ state: "unknown", registry: { source: "snapshot", fallback: null } });
			await substrate.stopFabricDataplane();
			expect(substrate.fabricSources().subjectRegistry?.()).toBeNull();
			expect(substrate.outboxShedGate.admits(added)).toBe(true);
		} finally {
			await substrate.stopFabricDataplane();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("an otherwise ok nats row reads degraded while the static registry stands in", () => {
		const probed = { mode: "enforce" as const, probe: "ok" as const, lastCall: null, breaker: "closed" as const, published: 0, failed: 0, skipped: 0 };
		const view = { entries: FABRIC_SUBJECTS, version: FABRIC_SUBJECTS_VERSION, source: "static" as const, status: "degraded" as const, fallback: "stale" as const };
		expect(natsRow(probed, "2026-12-24T00:00:00.000Z").state).toBe("ok");
		expect(natsRow(probed, "2026-12-24T00:00:00.000Z", view).state).toBe("degraded");
		// F-3: unknown (off / not yet probed) with a configured degraded registry also reads degraded; unavailable is unchanged.
		const off = { mode: "off" as const, probe: null, lastCall: null, breaker: "closed" as const, published: 0, failed: 0, skipped: 0 };
		expect(natsRow(off, "2026-12-24T00:00:00.000Z", view).state).toBe("degraded");
		expect(natsRow({ ...probed, probe: "failed" as const }, "2026-12-24T00:00:00.000Z", view).state).toBe("unavailable");
	});

	test("a malformed snapshot file does not reject start and reads degraded", async () => {
		const dir = mkdtempSync(join(tmpdir(), "registry-"));
		const path = join(dir, "registry.json");
		writeFileSync(path, "{not json");
		const substrate = new Substrate(loadConfig({ SUBSTRATE_NATS: "off", SUBSTRATE_FABRIC_REGISTRY_FILE: path }), { index: null, greptime: null });
		try {
			await substrate.startFabricDataplane(null);
			expect(substrate.fabricSources().subjectRegistry?.()).toMatchObject({ source: "static", status: "degraded" });
			const facts = await gatherFabricFacts({ ...substrate.fabricSources(), natsSnapshot: () => null });
			expect(facts.nats).toMatchObject({ state: "degraded", registry: { source: "static" } });
		} finally {
			await substrate.stopFabricDataplane();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
