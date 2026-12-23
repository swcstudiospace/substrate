/**
 * Delta rooms: the Delta CLI is faked at the runner seam with the shapes `delta` 0.33.0 prints (create, status, append, send, watch), so what is tested
 * is the protocol the bridge follows: threads are found again by producer id, a send happens only inside an open turn, turns are closed, message
 * text never reaches argv, and nothing is delivered that the ledger did not store.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.ts";
import { createDeltaRunner, DeltaRooms, type DeltaRunner, type DeltaRunOptions, parseDeltaRoomsConfig, untrustedExecutable } from "./delta-rooms.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const GRAPH = "ut-abc123-0123abcd";

interface Call {
	args: string[];
	stdin: string | undefined;
}

interface FakeThread {
	id: string;
	next: number;
	turn: { sequence: number; status: string } | null;
	delivered: Array<{ sender: string; text: string }>;
	name: string;
}

/** A stand-in for the Delta app: threads keyed by producer id, a sequence per producer, and sends refused outside a turn. */
function fakeDelta() {
	const calls: Call[] = [];
	const byExternal = new Map<string, FakeThread>();
	const byId = new Map<string, FakeThread>();
	const faults: { send: boolean } = { send: false };
	const ok = (...lines: unknown[]) => ({ code: 0, stdout: `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, stderr: "delta: progress\n" });
	const refuse = (code: string) => ({ code: 1, stdout: JSON.stringify({ error: { code, message: `refused: ${code}` } }, null, 2), stderr: "" });
	const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1] ?? "";
	const run: DeltaRunner = async (args, options: DeltaRunOptions) => {
		calls.push({ args: [...args], stdin: options.stdin });
		const [, verb, id = ""] = args;
		if (verb === "create") {
			const external = flag(args, "--external-id");
			let thread = byExternal.get(external);
			if (thread === undefined) {
				// The real CLI refuses --title beside a producer binding.
				if (args.includes("--title")) return refuse("invalid_invocation");
				const name = args.includes("--name") ? flag(args, "--name") : "room";
				thread = { id: `th-${byExternal.size + 1}`, next: 1, turn: null, delivered: [], name };
				byExternal.set(external, thread);
				byId.set(thread.id, thread);
			}
			return ok({ operation: "created", thread_id: thread.id });
		}
		if (verb === "status") {
			const thread = byId.get(id);
			if (thread === undefined) return refuse("thread_not_found");
			return ok({ operation: "status", thread_id: id, producer: { next_sequence: thread.next, turn: thread.turn } });
		}
		if (verb === "append") {
			const thread = byId.get(id);
			if (thread === undefined) return refuse("thread_not_found");
			for (const line of (options.stdin ?? "").trim().split("\n")) {
				const record = JSON.parse(line) as { sequence: number; turnSequence: number; update: { sessionUpdate: string; state?: string } };
				if (record.sequence !== thread.next) return refuse("invalid_record");
				thread.next += 1;
				if (record.update.sessionUpdate === "state_update") thread.turn = { sequence: record.turnSequence, status: record.update.state === "running" ? "running" : "finished" };
			}
			return ok({ operation: "appended", disposition: "recorded" });
		}
		if (verb === "send") {
			const from = byId.get(flag(args, "--from"));
			const to = byId.get(id);
			if (from?.turn?.status !== "running") return refuse("message_rejected");
			if (faults.send || to === undefined) return refuse("unavailable");
			to.delivered.push({ sender: from.name, text: options.stdin ?? "" });
			return ok({ operation: "sent", thread_id: id, message_id: `m-${to.delivered.length}`, wake: { status: "not_answering" } });
		}
		if (verb === "watch") {
			const items = (byId.get(id)?.delivered ?? []).map((message) => ({
				type: "item",
				item: { kind: "cross_agent_message", content: { sender: message.sender, text: `Received agent message: ${message.sender}\n<agent-message from="${message.sender}">\n${message.text}\n</agent-message>` } },
			}));
			return ok({ type: "ready" }, ...items, { type: "item", item: { kind: "agent_message", content: {} } }, { type: "live" });
		}
		return refuse("unknown_command");
	};
	return { run, calls, byExternal, faults };
}

const verbs = (calls: readonly Call[]) => calls.map((call) => call.args[1]);

describe("delta rooms settings", () => {
	test("off unless SUBSTRATE_DELTA_ROOMS is on", () => {
		expect(parseDeltaRoomsConfig({}).mode).toBe("off");
		expect(parseDeltaRoomsConfig({ SUBSTRATE_DELTA_ROOMS: "shadow" }).mode).toBe("off");
		expect(parseDeltaRoomsConfig({ SUBSTRATE_DELTA_ROOMS: " ON ", SUBSTRATE_DELTA_ORG: " org_1 ", SUBSTRATE_DELTA_CLI: "/opt/delta" })).toEqual({ mode: "on", organization: "org_1", cli: "/opt/delta" });
	});

	const fs = (facts: Record<string, { uid: number; gid: number; mode: number }>) => ({ realpath: (path: string) => path, stat: (path: string) => facts[path] ?? { uid: 0, gid: 0, mode: 0o755 } });

	test("a binary another user can change is not run", () => {
		const root = { uid: 0, gid: 0 };
		expect(untrustedExecutable("/opt/d/delta", root, fs({}))).toBeNull();
		expect(untrustedExecutable("delta", root, fs({}))).toContain("absolute");
		expect(untrustedExecutable("/opt/d/delta", root, fs({ "/opt/d/delta": { uid: 1000, gid: 1000, mode: 0o755 } }))).toContain("another user");
		expect(untrustedExecutable("/home/u/delta", root, fs({ "/home/u": { uid: 1000, gid: 1000, mode: 0o755 } }))).toContain("/home/u belongs");
		expect(untrustedExecutable("/opt/d/delta", root, fs({ "/opt/d": { uid: 0, gid: 0, mode: 0o777 } }))).toContain("written by another user");
		expect(untrustedExecutable("/opt/d/delta", root, fs({ "/opt/d": { uid: 0, gid: 50, mode: 0o775 } }))).toContain("written by another user");
		expect(untrustedExecutable("/tmp/d/delta", root, fs({ "/tmp": { uid: 0, gid: 0, mode: 0o1777 } }))).toBeNull();
		expect(untrustedExecutable("/opt/d/delta", root, { realpath: () => { throw new Error("ENOENT"); }, stat: () => ({ uid: 0, gid: 0, mode: 0 }) })).toContain("does not exist");
	});
});

describe("delta rooms protocol", () => {
	test("open makes a private room and one inbox per surface, and asks Delta once", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(delta.run, "org_1");
		const first = await rooms.open(GRAPH, "omp");
		expect(await rooms.open(GRAPH, "omp")).toEqual(first);
		expect(delta.calls.map((call) => call.args)).toEqual([
			["thread", "create", "--source", "substrate", "--external-id", `room:${GRAPH}`, "--organization", "org_1", "--visibility", "private"],
			["thread", "create", "--source", "substrate", "--external-id", `agent:${GRAPH}:omp`, "--parent", first.room, "--name", "omp"],
		]);
	});

	test("a post opens a turn, sends with the text on stdin, and closes the turn", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(delta.run, "org_1");
		expect(await rooms.post(GRAPH, "omp", "muse", "handing you the parser")).toEqual({ delivered_to: "muse", message_id: "m-1" });
		expect(verbs(delta.calls).slice(-4)).toEqual(["status", "append", "send", "append"]);
		expect(delta.calls.every((call) => !call.args.join(" ").includes("parser"))).toBe(true);
		expect(delta.byExternal.get(`agent:${GRAPH}:omp`)?.turn?.status).toBe("finished");
		expect(await rooms.read(GRAPH, "muse", "inbox", 20)).toEqual([{ from: "omp", text: "handing you the parser" }]);
		expect(await rooms.read(GRAPH, "omp", "inbox", 20)).toEqual([]);
	});

	test("a post without a recipient goes to the room, which every surface can read; the limit keeps the newest", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(delta.run, "org_1");
		for (const text of ["one", "two", "three"]) await rooms.post(GRAPH, "omp", null, text);
		expect(await rooms.read(GRAPH, "muse", "room", 2)).toEqual([
			{ from: "omp", text: "two" },
			{ from: "omp", text: "three" },
		]);
	});

	test("concurrent posts from one surface take turns", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(delta.run, "org_1");
		await Promise.all([rooms.post(GRAPH, "omp", null, "a"), rooms.post(GRAPH, "omp", null, "b"), rooms.post(GRAPH, "omp", null, "c")]);
		expect((await rooms.read(GRAPH, "omp", "room", 10)).map((message) => message.text)).toEqual(["a", "b", "c"]);
	});

	test("a refused send closes the turn and reports Delta's code; the next post still works", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(delta.run, "org_1");
		delta.faults.send = true;
		await expect(rooms.post(GRAPH, "omp", null, "lost")).rejects.toMatchObject({ code: "unavailable" });
		expect(delta.byExternal.get(`agent:${GRAPH}:omp`)?.turn?.status).toBe("finished");
		delta.faults.send = false;
		expect((await rooms.post(GRAPH, "omp", null, "kept")).delivered_to).toBe("room");
	});

	test("a turn a crash left open is cancelled before the next one starts", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(delta.run, "org_1");
		await rooms.open(GRAPH, "omp");
		const mine = delta.byExternal.get(`agent:${GRAPH}:omp`);
		if (mine === undefined) throw new Error("no inbox");
		mine.next = 3;
		mine.turn = { sequence: 1, status: "running" };
		await rooms.post(GRAPH, "omp", null, "after the crash");
		const first = delta.calls.find((call) => call.args[1] === "append");
		expect(JSON.parse(first?.stdin ?? "{}")).toMatchObject({ sequence: 3, turnSequence: 1, update: { state: "idle", stopReason: "cancelled" } });
	});

	test("a failed create is asked again", async () => {
		let fail = true;
		const delta = fakeDelta();
		const rooms = new DeltaRooms(async (args, options) => (fail ? { code: 2, stdout: "", stderr: "delta: not signed in\n" } : delta.run(args, options)), "org_1");
		await expect(rooms.open(GRAPH, "omp")).rejects.toMatchObject({ code: "delta-unavailable", message: "delta: not signed in" });
		fail = false;
		expect((await rooms.open(GRAPH, "omp")).room).toBe("th-1");
	});

	test("a listing that never reaches live is an error, not an empty inbox", async () => {
		const delta = fakeDelta();
		const rooms = new DeltaRooms(async (args, options) => (args[1] === "watch" ? { code: 0, stdout: '{"type":"ready"}\n', stderr: "" } : delta.run(args, options)), "org_1");
		await expect(rooms.read(GRAPH, "omp", "inbox", 5)).rejects.toMatchObject({ code: "delta-protocol" });
	});
});

describe("the CLI runner", () => {
	const dir = mkdtempSync(join(tmpdir(), "delta-cli-test-"));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	const script = (name: string, body: string) => {
		const path = join(dir, name);
		writeFileSync(path, `#!/bin/sh\n${body}\n`);
		chmodSync(path, 0o755);
		return path;
	};

	test("passes --json, stdin and a minimal environment in an empty directory", async () => {
		const cli = script("echo", 'echo "$*"; cat; echo "home=$HOME secret=${SUBSTRATE_TOKEN_X:-none} files=$(ls -A | wc -l | tr -d " ")"');
		const run = createDeltaRunner(cli, { HOME: "/srv/x", SUBSTRATE_TOKEN_X: "do-not-pass" });
		const result = await run(["thread", "send"], { stdin: "hello\n", timeoutMs: 5000 });
		expect(result.stdout).toBe("--json thread send\nhello\nhome=/srv/x secret=none files=0\n");
		expect(result.code).toBe(0);
	});

	test("stops a stream once the wanted line arrives", async () => {
		const cli = script("watch", 'echo one; echo live; exec sleep 30');
		const result = await createDeltaRunner(cli, {})(["thread", "watch"], { timeoutMs: 10_000, until: (line) => line === "live" });
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("live");
	});

	test("reports a failing command's code and stderr", async () => {
		const cli = script("fail", "echo nope >&2; exit 3");
		expect(await createDeltaRunner(cli, {})(["thread"], { timeoutMs: 5000 })).toMatchObject({ code: 3, stderr: "nope\n" });
	});
});

describe("the room tools' gates", () => {
	const make = (env: Record<string, string>, ledger = new FakeLedger(), delta = fakeDelta()) => ({
		ledger,
		delta,
		substrate: new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, deltaRun: delta.run }),
	});
	const on = { SUBSTRATE_DELTA_ROOMS: "on", SUBSTRATE_DELTA_ORG: "org_1" };

	test("off, unauthenticated, unconfigured and malformed calls run nothing", async () => {
		const off = make({});
		expect((await off.substrate.roomOpen("omp", { graph_id: GRAPH })).body).toMatchObject({ error: "delta-rooms-disabled" });
		expect((await off.substrate.roomPost("omp", { graph_id: GRAPH, text: "x" })).status).toBe(503);
		const live = make(on);
		expect((await live.substrate.roomOpen(null, { graph_id: GRAPH })).status).toBe(401);
		expect((await live.substrate.roomRead("omp", { graph_id: "room-1" })).status).toBe(400);
		expect((await live.substrate.roomPost("omp", { graph_id: GRAPH, text: "  " })).status).toBe(400);
		expect((await live.substrate.roomPost("omp", { graph_id: GRAPH, to: "omp", text: "x" })).status).toBe(400);
		expect((await live.substrate.roomPost("omp", { graph_id: GRAPH, to: "nobody", text: "x" })).status).toBe(400);
		expect((await live.substrate.roomPost("omp", { graph_id: GRAPH, text: "x".repeat(4001) })).status).toBe(400);
		expect((await make({ SUBSTRATE_DELTA_ROOMS: "on" }).substrate.roomOpen("omp", { graph_id: GRAPH })).body).toMatchObject({ error: "delta-rooms-unconfigured" });
		expect(off.delta.calls.length + live.delta.calls.length).toBe(0);
	});

	test("a post is redacted, recorded, then delivered; reading needs no more than the caller's own inbox", async () => {
		const { substrate, ledger, delta } = make(on);
		const secret = `ghp_${"a1B2".repeat(9)}`;
		const reply = await substrate.roomPost("omp", { graph_id: GRAPH, to: "muse", text: `the token is ${secret}` });
		expect(reply.body).toMatchObject({ ok: true, delivered_to: "muse" });
		expect(ledger.events.some((event) => JSON.stringify(event).includes("room.post"))).toBe(true);
		expect(JSON.stringify(ledger.events)).not.toContain(secret);
		expect(JSON.stringify(delta.calls)).not.toContain(secret);
		const inbox = await substrate.roomRead("muse", { graph_id: GRAPH });
		expect(inbox.body).toMatchObject({ source: "inbox", messages: [{ from: "omp" }] });
	});

	test("a message the ledger cannot store is not sent", async () => {
		const ledger = new FakeLedger();
		ledger.failInsert = "ledger down";
		const { substrate, delta } = make(on, ledger);
		expect((await substrate.roomPost("omp", { graph_id: GRAPH, text: "hello" })).body).toMatchObject({ error: "delta-rooms-unrecorded" });
		expect(delta.calls.length).toBe(0);
	});

	test("a Delta failure is reported as one, with its code", async () => {
		const delta = fakeDelta();
		delta.faults.send = true;
		const { substrate } = make(on, new FakeLedger(), delta);
		expect(await substrate.roomPost("omp", { graph_id: GRAPH, text: "hello" })).toMatchObject({ status: 502, body: { error: "delta-rooms-failed", reason: "unavailable" } });
	});
});
