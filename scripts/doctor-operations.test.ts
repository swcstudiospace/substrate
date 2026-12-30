import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Plane, unitDigests } from "../packages/cli/src/operations-host.ts";
import { reclaimPorts, reportOperations, timerPeriodSeconds } from "./doctor-operations.ts";

function tree(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "doctor-ops-"));
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
}

describe("doctor operations", () => {
	test("a timer's period is read from the unit it ships", () => {
		expect(timerPeriodSeconds("[Timer]\nOnCalendar=hourly\n")).toBe(3600);
		expect(timerPeriodSeconds("[Timer]\nOnCalendar=*-*-* 00/6:17:00 UTC\n")).toBe(6 * 3600);
		expect(timerPeriodSeconds("[Timer]\nOnCalendar=*-*-* 04:15:00 UTC\n")).toBe(86_400);
		expect(timerPeriodSeconds("[Timer]\nOnUnitActiveSec=5min\n")).toBe(300);
		expect(timerPeriodSeconds("[Timer]\nPersistent=true\n")).toBeNull();
	});

	test("a drop-in the release ships but the host never installed is compared", () => {
		const root = tree({ "release/infra/vps/substrate-x.service": "u", "release/infra/vps/substrate-x.service.d/40-on-failure.conf": "d", "installed/substrate-x.service": "u" });
		try {
			const [report] = unitDigests("vps", join(root, "release"), join(root, "installed"), "a".repeat(40));
			expect(report?.files.find((file) => file.path === "substrate-x.service.d/40-on-failure.conf")).toMatchObject({ installedSha256: null });
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("a unit's last run is reported on a host whose zone is not UTC", async () => {
		const root = tree({ "infra/vps/substrate-x.timer": "[Timer]\nOnCalendar=hourly\n" });
		const reports: Record<string, unknown>[] = [];
		const plane: Plane = {
			act: async () => null,
			query: async () => null,
			report: async (action, payload) => {
				if (action === "operations.unit.run") reports.push(payload);
				return true;
			},
		};
		const run = (argv: readonly string[]) => {
			const zone = argv.includes("--timestamp=utc") ? "UTC" : "CET";
			return { code: 0, out: argv.includes("LoadState") ? "LoadState=loaded\n" : `Result=success\nExecMainExitTimestamp=Thu 2026-01-01 03:00:00 ${zone}\n` };
		};
		try {
			await reportOperations({ host: "vps", infraDir: join(root, "infra/vps"), releaseRoot: root, floorBytes: 0, freeBytes: null, releaseUnits: [], run }, plane, async () => []);
			expect(reports).toMatchObject([{ unit: "substrate-x.service", finishedAt: "2026-01-01T03:00:00Z" }]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("reclaim refuses anything that is not a release directory that is neither current nor previous", async () => {
		const commit = "a".repeat(40);
		const ports = reclaimPorts({ releaseRoot: "/opt/agent-substrate", run: () => ({ code: 0, out: `releases/${commit}\n` }) });
		await expect(ports.remove({ category: "release", target: "/var/lib/substrate" })).rejects.toThrow("not a release directory");
		await expect(ports.remove({ category: "release", target: `/opt/agent-substrate/releases/${commit}` })).rejects.toThrow("current or previous");
		await expect(ports.remove({ category: "state-child", target: "x" })).rejects.toThrow("no remover");
	});
});
