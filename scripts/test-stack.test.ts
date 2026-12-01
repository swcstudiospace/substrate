/**
 * Tests for `scripts/test-stack.ts`, the ephemeral local test-stack lifecycle.
 *
 * Everything here is pure: argument parsing, the closed test-set guards, URL
 * building and redaction. No test touches docker — the guards are what keep
 * `stop` off production, so they are pinned against `substrate-prod-*` and
 * look-alike names, not just the happy path.
 */
import { describe, expect, test } from "bun:test";
import {
	assertTestContainer,
	assertTestVolume,
	parseArgs,
	pgManagedMarkerPath,
	pgUrl,
	pgUrlFor,
	TEST_CONTAINERS,
	TEST_DRAGONFLY_CPUS,
	TEST_DRAGONFLY_MEMORY,
	TEST_DRAGONFLY_PORT,
	TEST_GREPTIME_CPUS,
	TEST_GREPTIME_HTTP_PORT,
	TEST_GREPTIME_RPC_PORT,
	TEST_PG_CONTAINER,
	TEST_PG_CPUS,
	TEST_PG_DB,
	TEST_PG_PORT,
	TEST_PG_USER,
	TEST_PG_VOLUME,
	TEST_STACK_LABEL,
	TEST_VOLUMES,
	TestStackRefused,
	USAGE,
} from "./test-stack.ts";
import { redact } from "../packages/mcp-server/src/redact.ts";

describe("parseArgs", () => {
	test("every command parses", () => {
		for (const command of ["start", "wait", "stop", "status", "url"] as const) {
			const parsed = parseArgs([command]);
			if ("error" in parsed) throw new Error(`rejected ${command}: ${parsed.error}`);
			expect(parsed.args.command).toBe(command);
		}
	});

	test("--help wins over a command", () => {
		const parsed = parseArgs(["start", "--help"]);
		if ("error" in parsed) throw new Error(parsed.error);
		expect(parsed.args.command).toBe("help");
	});

	test("missing command is a usage error", () => {
		const parsed = parseArgs([]);
		expect("error" in parsed).toBe(true);
	});

	test("unknown command is a usage error", () => {
		const parsed = parseArgs(["up"]);
		expect("error" in parsed).toBe(true);
	});

	test("stop takes one optional name, anything more is rejected", () => {
		const one = parseArgs(["stop", "substrate-test-pg-5432"]);
		if ("error" in one) throw new Error(one.error);
		expect(one.args.stopName).toBe("substrate-test-pg-5432");
		expect("error" in parseArgs(["stop", "a", "b"])).toBe(true);
	});

	test("a name after any other command is rejected", () => {
		expect("error" in parseArgs(["start", "substrate-test-pg-5432"])).toBe(true);
	});

	test("--timeout takes an integer 1..600", () => {
		const parsed = parseArgs(["start", "--timeout=30"]);
		if ("error" in parsed) throw new Error(parsed.error);
		expect(parsed.args.timeoutMs).toBe(30_000);
		expect("error" in parseArgs(["wait", "--timeout=0"])).toBe(true);
		expect("error" in parseArgs(["wait", "--timeout=601"])).toBe(true);
		expect("error" in parseArgs(["wait", "--timeout=soon"])).toBe(true);
	});

	test("unknown flags are rejected", () => {
		expect("error" in parseArgs(["start", "--force"])).toBe(true);
	});
});

describe("closed test-set guards", () => {
	test("every test container is accepted", () => {
		for (const name of TEST_CONTAINERS) expect(assertTestContainer(name)).toBe(name);
	});

	test("the PG member is the adopted scratch contract", () => {
		expect(TEST_PG_CONTAINER).toBe("substrate-test-pg-5432");
		expect(TEST_CONTAINERS).toContain(TEST_PG_CONTAINER);
		expect(TEST_PG_PORT).toBe(5432);
		expect(TEST_PG_USER).toBe("postgres");
		expect(TEST_PG_DB).toBe("substrate_test");
	});

	test("production names are refused", () => {
		for (const name of ["substrate-prod-pg", "substrate-prod-dragonfly", "substrate-prod-greptime", "substrate-prod-tei"]) {
			expect(() => assertTestContainer(name)).toThrow(TestStackRefused);
		}
	});

	test("look-alikes are refused, not substring-matched", () => {
		for (const name of ["substrate-test-pg", "substrate-test-pg2", "substrate-test-pg-5432x", "substrate-test-pg-54321", "xsubstrate-test-pg-5432", "substrate-test-pgx", ""]) {
			expect(() => assertTestContainer(name)).toThrow(TestStackRefused);
		}
	});

	test("every test volume is accepted, anything else refused", () => {
		for (const name of TEST_VOLUMES) expect(assertTestVolume(name)).toBe(name);
		expect(TEST_VOLUMES).toContain(TEST_PG_VOLUME);
		expect(() => assertTestVolume("substrate-test-pg-data")).toThrow(TestStackRefused);
		expect(() => assertTestVolume("substrate-prod-pg-data")).toThrow(TestStackRefused);
		expect(() => assertTestVolume("substrate-test-greptime-data-old")).toThrow(TestStackRefused);
	});
	test("the label is set and distinct from the rehearsal label", () => {
		expect(TEST_STACK_LABEL).not.toBe("substrate.rehearsal");
		expect(TEST_STACK_LABEL.length).toBeGreaterThan(0);
	});
	test("the managed-PG marker lives under the scratch state dir", () => {
		expect(pgManagedMarkerPath().endsWith("/pg-managed")).toBe(true);
	});
});

describe("urls", () => {
	test("the export line uses the scratch contract", () => {
		const url = pgUrl("secret-value");
		expect(url).toBe(`postgres://${TEST_PG_USER}:secret-value@127.0.0.1:${TEST_PG_PORT}/${TEST_PG_DB}`);
		expect(url).toBe("postgres://postgres:secret-value@127.0.0.1:5432/substrate_test");
	});

	test("the explicit-credential shape matches the adopted container", () => {
		expect(pgUrlFor("postgres", "pw", "substrate_test")).toBe("postgres://postgres:pw@127.0.0.1:5432/substrate_test");
	});

	test("redaction hides the password but keeps the shape", () => {
		const redacted = redact(pgUrl("live-password"));
		expect(redacted).not.toContain("live-password");
		expect(redacted).toContain(`127.0.0.1:${TEST_PG_PORT}`);
	});
});

describe("stack constants", () => {
	test("the PG port is the AGENTS.md scratch contract; the rest stay off prod and defaults", () => {
		// Production lives on 25432/26379/24000/24001; the adopted :5432 is the documented
		// scratch exception (AGENTS.md), shared with nothing else in the test set.
		expect(TEST_PG_PORT).toBe(5432);
		for (const port of [TEST_DRAGONFLY_PORT, TEST_GREPTIME_HTTP_PORT, TEST_GREPTIME_RPC_PORT]) {
			expect(port).toBeGreaterThan(1024);
			expect([25432, 26379, 24000, 24001, 5432, 6379, 4000, 4001]).not.toContain(port);
		}
	});

	test("create-path limits are set, swap-capped, and leave the adopted PG alone", () => {
		// U2 idle snapshot +100% headroom on a 64MiB grid: greptime 137.5MiB -> 320m,
		// canonical PG 38.5MiB -> 128m. Dragonfly is the exception: v2.1 demands ~256MiB
		// per io thread and exits below it (8 threads died under the U2 64m floor), so it
		// runs single-threaded under a 320m ceiling. The adopted PG is never updated.
		expect(TEST_DRAGONFLY_MEMORY).toBe("320m");
	});

	test("create-path CPU caps are fractional ~2x p95 caps, valid --cpus values", () => {
		// 2026-12-01 docker stats snapshot (8-vCPU host, prod as load proxy):
		// greptime ~0.25 CPU (hottest) -> 1.0; pg/dragonfly p95 <=0.25 -> 0.50.
		// CPU throttles instead of OOM-killing, so the grid rounds up. Docker
		// accepts these strings verbatim as --cpus (fractional <1 allowed).
		expect(TEST_PG_CPUS).toBe("0.50");
		expect(TEST_DRAGONFLY_CPUS).toBe("0.50");
		expect(TEST_GREPTIME_CPUS).toBe("1.0");
		for (const cpus of [TEST_PG_CPUS, TEST_DRAGONFLY_CPUS, TEST_GREPTIME_CPUS]) {
			const n = Number(cpus);
			expect(Number.isFinite(n)).toBe(true);
			expect(n).toBeGreaterThan(0);
		}
	});

	test("help names every command and the exact test set", () => {
		for (const command of ["start", "wait", "stop", "status", "url"]) expect(USAGE).toContain(command);
		for (const name of TEST_CONTAINERS) expect(USAGE).toContain(name);
		expect(USAGE).toContain("substrate-prod-");
		expect(USAGE).toContain("adopted");
	});
});
