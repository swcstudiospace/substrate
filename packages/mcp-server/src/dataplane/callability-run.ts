#!/usr/bin/env bun
/**
 * Calls every agent-permitted operation of every data plane feature and fails on any internal error.
 *
 *   SUBSTRATE_TEST_PG_URL=postgres://... [SUBSTRATE_TEST_GREPTIME_URL=http://127.0.0.1:<scratch port>] \
 *     bun packages/mcp-server/src/dataplane/callability-run.ts [--out report.json] [--only CF-CORE-]
 *
 * The engine is the one `new Substrate(config)` builds, over the Postgres feature store, on a database this script
 * creates and drops. Migrations run as at server boot. The process environment is cleared first and `fetch` reaches
 * nothing but the scratch ledger, so no production plane or credential is touched. A plane that is not there answers
 * as "dependency not configured".
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { candidates, type Json, type Schema, type Seeds } from "./callability-inputs.ts";
import type { Actor, FeatureRecord } from "./engine/types.ts";

const HANG_MS = 30_000;
const arg = (name: string): string | undefined => {
	const at = process.argv.indexOf(name);
	return at === -1 ? undefined : process.argv[at + 1];
};

const testUrl = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const greptimeUrl = process.env.SUBSTRATE_TEST_GREPTIME_URL?.trim();
if (!testUrl) {
	process.stderr.write("refused: set SUBSTRATE_TEST_PG_URL to a scratch Postgres; no other URL is read\n");
	process.exit(2);
}
const admin = new URL(testUrl);
// 25432 and 24000 are this project's production publish ports and `substrate` its database name.
if (admin.port === "25432" || admin.pathname === "/substrate") {
	process.stderr.write("refused: SUBSTRATE_TEST_PG_URL looks like a production database\n");
	process.exit(2);
}
if (greptimeUrl && new URL(greptimeUrl).port === "24000") {
	process.stderr.write("refused: SUBSTRATE_TEST_GREPTIME_URL looks like the production ledger\n");
	process.exit(2);
}

// Before anything of the server is imported: some modules read the environment as they load.
const home = mkdtempSync(join(tmpdir(), "callability-"));
for (const name of Object.keys(process.env)) if (!["PATH", "TMPDIR", "LANG", "TERM"].includes(name)) delete process.env[name];
const database = `callability_${process.pid}_${Date.now()}`;
const scratch = new URL(testUrl);
scratch.pathname = `/${database}`;
const env: Record<string, string> = {
	SUBSTRATE_PG_URL: scratch.href,
	SUBSTRATE_DATAPLANE: "on",
	SUBSTRATE_PLANNING_STEERING: "on",
	SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE: "on",
	SUBSTRATE_TOOL_RECEIPTS: "on",
	SUBSTRATE_EVENT_OUTBOX: "on",
	SUBSTRATE_FABRIC_OUTBOX: "on",
	SUBSTRATE_CORPUS: "on",
	SOLANA_RPC_URL: "http://127.0.0.1:1",
	SUBSTRATE_STATE_DIR: home,
	SUBSTRATE_SKILLS_STATE: join(home, "skills"),
	// git and gh are child processes, which the fetch block does not cover.
	SUBSTRATE_SKILLS_REMOTE_URL: `file://${join(home, "no-skill-library.git")}`,
	SUBSTRATE_SKILLS_GH: "/bin/false",
};
if (greptimeUrl) {
	env["GREPTIME_URL"] = greptimeUrl;
	env["GREPTIME_DB"] = "public";
}
Object.assign(process.env, env, { HOME: home });

const realFetch = globalThis.fetch;
const ledgerOrigin = greptimeUrl ? new URL(greptimeUrl).origin : null;
globalThis.fetch = Object.assign((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
	const url = input instanceof Request ? input.url : String(input);
	if (ledgerOrigin !== null && new URL(url).origin === ledgerOrigin) return realFetch(input, init);
	return Promise.reject(new Error(`harness blocks egress: ${new URL(url).host} is not configured`));
}, realFetch);

const stderrLines: string[] = [];
const realStderr = process.stderr.write.bind(process.stderr);
process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
	const line = String(chunk);
	if (line.includes("[substrate] data plane")) stderrLines.push(line.trim());
	return (realStderr as (...args: unknown[]) => boolean)(chunk, ...rest);
}) as typeof process.stderr.write;

type Class = "ok" | "refused" | "invalid-input" | "dependency-not-configured" | "internal-error" | "thrown" | "hang";
interface Entry {
	readonly feature: string;
	readonly operation: string;
	readonly actor: string;
	readonly class: Class;
	readonly code?: string;
	readonly message?: string;
}
const entries: Entry[] = [];
const notes: string[] = [];

process.on("unhandledRejection", (cause) => entries.push({ feature: "-", operation: "unhandled rejection", actor: "-", class: "thrown", message: String(cause) }));

const INTERNAL =
	/(column|relation|function|type|table) .{0,120}does not exist|syntax error|TypeError|ReferenceError|RangeError|SyntaxError|is not a function|is not iterable|undefined is not|null is not|Cannot (read|access|convert)|could not serialize|could not determine|invalid input (syntax|value)|violates .{0,40}constraint|operator does not exist|cannot cast|out of range for type|malformed|JSON Parse|is ambiguous|deadlock|current transaction is aborted|must appear in the GROUP BY|more than one row|there is no unique|is of type .{0,40}but expression|not a valid binary|ERR_POSTGRES|unexpected token/i;
const DEPENDENCY = /not configured|is not set|\bunset\b|harness blocks egress|ECONNREFUSED|Unable to connect|not available in this process|no .{0,40} is configured|requires [A-Z][A-Z0-9_]{5,}|is (switched )?off\b|disabled|the corpus is not available|could not be embedded|git (clone|fetch) failed/i;

/** A message that reads as a defect wins over one that reads as a missing plane; an unexplained `unavailable` is a defect. */
const failureClass = (message: string): Class => (INTERNAL.test(message) ? "internal-error" : DEPENDENCY.test(message) ? "dependency-not-configured" : "internal-error");

type Reply = { readonly ok: boolean; readonly code?: string; readonly error?: string; readonly record?: FeatureRecord; readonly records?: FeatureRecord[] };

async function call(feature: string, operation: string, actor: Actor | "server", run: () => Promise<unknown>, keep: (reply: Reply) => boolean = () => true): Promise<{ reply: Reply | null; class: Class }> {
	const who = actor === "server" ? "server" : actor.isOperator ? `operator:${actor.surface}` : actor.surface;
	const logged = stderrLines.length;
	let timer: Timer | undefined;
	let reply: Reply | null = null;
	let entry: Entry;
	try {
		const overdue = Promise.withResolvers<symbol>();
		timer = setTimeout(() => overdue.resolve(HUNG), HANG_MS);
		const answered = await Promise.race([run(), overdue.promise]);
		if (answered === HUNG) entry = { feature, operation, actor: who, class: "hang" };
		else {
			reply = (answered ?? { ok: true }) as Reply;
			const message = reply.error;
			// A create only the server makes is called to reach the actions behind it: synthesized facts it declines are
			// no failure of an agent's operation, a defect in it still is.
			const serverPath = actor === "server" && operation.startsWith("create");
			const kind: Class = reply.ok
				? "ok"
				: reply.code === "dataplane.unavailable" && (!serverPath || INTERNAL.test(message ?? ""))
					? failureClass(message ?? "")
					: INTERNAL.test(message ?? "") && reply.code !== "dataplane.invalid-input"
						? "internal-error"
						: reply.code === "dataplane.invalid-input"
							? "invalid-input"
							: "refused";
			entry = { feature, operation, actor: who, class: kind, ...(reply.ok ? {} : { code: reply.code, message }) };
		}
	} catch (cause) {
		const message = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
		entry = { feature, operation, actor: who, class: operation === "sweep" ? failureClass(message) : "thrown", message };
	} finally {
		clearTimeout(timer);
	}
	if (entry.class === "hang") realStderr(`hang: ${feature} ${operation} [${who}]\n`);
	if (keep(reply ?? { ok: false })) entries.push(entry);
	// The engine swallows effect and observer failures into stderr.
	for (const line of stderrLines.slice(logged)) {
		entries.push({ feature, operation: `${operation} (swallowed by the engine)`, actor: who, class: failureClass(line), message: line });
	}
	return { reply, class: entry.class };
}
const HUNG = Symbol("hung");

/** Offers inputs until one gets past validation; only that outcome, or the last refusal, is recorded. */
async function attempt(feature: string, operation: string, actor: Actor | "server", inputs: readonly Json[], run: (input: Json) => Promise<unknown>) {
	for (let i = 0; ; i += 1) {
		const last = i >= inputs.length - 1;
		const invalid = (reply: Reply) => !reply.ok && reply.code === "dataplane.invalid-input";
		const outcome = await call(feature, operation, actor, () => run(inputs[i]), (reply) => last || !invalid(reply));
		if (last || outcome.reply === null || !invalid(outcome.reply)) return outcome;
	}
}

const adminSql = new SQL(testUrl, { max: 1 });
await adminSql.unsafe(`create database ${database}`);
let status = 1;
try {
	// Dynamic on purpose: a static import would evaluate the server before the environment above is cleared.
	const { loadConfig } = await import("../config.ts");
	const { createObservability } = await import("../observe.ts");
	const { Substrate } = await import("../service.ts");
	const started = Date.now();

	// As index.ts builds it, minus the desktop driver and the background loops.
	const config = loadConfig(env);
	const observability = createObservability(config);
	const substrate = new Substrate(config, {}, observability.observer);
	substrate.provideSloBudgets(() => observability.budgets());
	substrate.useObjectiveInputs(() => ({
		catalogue: observability.evaluate(),
		planes: observability.evaluatePlanes(substrate.planesConfigured()),
		burn: observability.evaluateBurn(),
		capacity: observability.evaluateCapacity(),
		breakers: substrate.planes.snapshots(),
	}));
	const migration = await substrate.migrate();
	if (!migration.index || (greptimeUrl && !migration.greptime)) throw new Error(`migration failed: ${migration.errors.join("; ")}`);
	await substrate.startSteering();
	const engine = substrate.dataplane;
	if (engine === null) throw new Error("the service built no data plane engine");

	const seeds: Seeds = { repo: "swcstudiospace/agent-substrate", session: `omp-callability-${process.pid}`, graph: "ut-callability-0123abcd", node: "n1" };
	await substrate.registerGraph({ graph_id: seeds.graph, repo: seeds.repo, surface: "omp", nodes: [{ node_id: seeds.node }, { node_id: "n2" }], edges: [{ from_node: seeds.node, to_node: "n2", kind: "blocks" }] });
	const seeded = await substrate.emit({ surface: "omp", kind: "note", summary: "callability seed", session_id: seeds.session, graph_id: seeds.graph, node_id: seeds.node, repo: seeds.repo }, { writer: "omp" });
	if (!seeded.stored) notes.push(`ledger absent: the seed event was not stored (${seeded.error ?? "no ledger"})`);

	const omp: Actor = { surface: "omp", isOperator: false, isServer: false };
	const peer: Actor = { surface: "codex", isOperator: false, isServer: false };
	const operator: Actor = { surface: "claude-code", isOperator: true, isServer: false };

	// The engine's own modules: what production registers, its CF-SUBSTRATE-08 wiring included.
	const modules = engine.modules();
	const only = arg("--only");
	const unreached: string[] = [];

	for (const module of modules) {
		const id = module.id;
		if (only !== undefined && !id.startsWith(only)) continue;
		realStderr(`${id} at ${Math.round((Date.now() - started) / 1000)}s\n`);
		const described = engine.describe(id);
		if (!described.ok) {
			entries.push({ feature: id, operation: "describe", actor: "-", class: "internal-error", message: described.error });
			continue;
		}
		const description = described.result as { create: { input: Schema }; actions: Record<string, { input: Schema }>; queries: Record<string, { input: Schema }> };

		await call(id, "get", omp, () => engine.get(omp, id, "callability-missing"));
		await call(id, "list", omp, () => engine.list(omp, id, {}));
		await call(id, "list repo", omp, () => engine.list(omp, id, { repo: seeds.repo }));

		for (const [name, query] of Object.entries(module.queries ?? {})) {
			const actor = query.role === "operator" ? operator : omp;
			await attempt(id, `query ${name}`, actor, candidates(description.queries[name]?.input ?? {}, seeds), (input) => engine.query(actor, id, name, input));
		}

		const creator = module.create.role === "server" ? "server" : module.create.role === "operator" ? operator : omp;
		const create = (nonce: string, operation: string) =>
			attempt(id, operation, creator, candidates(description.create.input, seeds, nonce), (input) =>
				creator === "server" ? engine.features().create(id, input) : engine.create(creator, id, input),
			);
		const first = await create("", creator === "server" ? "create (server path, to reach actions)" : "create");
		const records = new Map<string, FeatureRecord>();
		const hold = (reply: Reply | null) => {
			if (reply?.ok && reply.record !== undefined) records.set(reply.record.key, reply.record);
		};
		hold(first.reply);
		if (records.size === 0) {
			// An observer, a sweep or another feature may have made one.
			for (const record of await engine.features().list(id, { limit: 3 })) records.set(record.key, record);
		}
		const made = first.reply?.ok ? first.reply.record : undefined;
		if (made !== undefined) {
			const reader = creator === "server" ? operator : creator;
			await call(id, "get created", reader, () => engine.get(reader, id, made.key));
		}

		const permitted = Object.entries(module.actions).filter(([, action]) => action.role !== "server");
		if (permitted.length === 0) continue;
		if (records.size === 0) {
			unreached.push(`${id}: ${permitted.map(([name]) => name).join(", ")} (no record: create answered ${first.reply?.code ?? first.class})`);
			continue;
		}
		const done = new Set<string>();
		for (const round of [0, 1, 2]) {
			for (const [name, action] of permitted) {
				if (done.has(name)) continue;
				let record = [...records.values()].find((candidate) => action.from.includes(candidate.state));
				if (record === undefined && round === 0) {
					const fresh = await create(name, `create for ${name}`);
					hold(fresh.reply);
					record = fresh.reply?.ok && fresh.reply.record !== undefined && action.from.includes(fresh.reply.record.state) ? fresh.reply.record : undefined;
				}
				// Later rounds may have moved a record to where this action starts; the last one calls it anyway.
				if (record === undefined && round < 2) continue;
				record ??= records.values().next().value;
				if (record === undefined) continue;
				const owner = record.owner === omp.surface ? omp : record.owner === peer.surface ? peer : operator;
				const actor = action.role === "operator" ? operator : action.role === "owner" ? owner : action.role === "peer" ? (record.owner === peer.surface ? omp : peer) : omp;
				const key = record.key;
				const outcome = await attempt(id, `act ${name}`, actor, candidates(description.actions[name]?.input ?? {}, seeds), (input) => engine.act(actor, id, key, name, input));
				hold(outcome.reply);
				done.add(name);
			}
		}
	}

	for (const module of modules) {
		const sweep = module.sweep;
		if (sweep === undefined || (only !== undefined && !module.id.startsWith(only))) continue;
		await call(module.id, "sweep", "server", () => sweep.run(engine.serverContext()));
	}
	const before = stderrLines.length;
	await Promise.race([engine.idle(), Bun.sleep(HANG_MS)]);
	for (const line of stderrLines.slice(before)) entries.push({ feature: "-", operation: "observers", actor: "server", class: failureClass(line), message: line });

	const counts: Record<Class, number> = { ok: 0, refused: 0, "invalid-input": 0, "dependency-not-configured": 0, "internal-error": 0, thrown: 0, hang: 0 };
	for (const entry of entries) counts[entry.class] += 1;
	const of = (...classes: Class[]) => entries.filter((entry) => classes.includes(entry.class));
	const report = {
		features: modules.length,
		operations: entries.length,
		seconds: Math.round((Date.now() - started) / 1000),
		planes: { postgres: "scratch", ledger: greptimeUrl ? "scratch" : "absent", others: "absent (hindsight, lightrag, anda, databend, dragonfly, nats, clickhouse, redpanda, superset, iceberg, spacetime, tei, solana, linear, notion)" },
		counts,
		failures: of("internal-error", "thrown", "hang"),
		notes,
		unreached,
		invalidInput: of("invalid-input"),
		dependency: of("dependency-not-configured"),
		engine: engine.counts(),
		outcomes: entries,
	};
	const out = arg("--out");
	if (out === undefined) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	else writeFileSync(out, JSON.stringify(report, null, 2));
	const summary = [
		`${modules.length} features, ${entries.length} outcomes in ${report.seconds}s`,
		...Object.entries(counts).map(([name, count]) => `${name.padEnd(26)}${count}`),
		...report.failures.map((failure) => `${failure.class.toUpperCase()} ${failure.feature} ${failure.operation} [${failure.actor}]: ${failure.message ?? ""}`),
	];
	process.stdout.write(`${summary.join("\n")}\n`);
	status = report.failures.length === 0 ? 0 : 1;
} finally {
	await adminSql.unsafe(`drop database if exists ${database} with (force)`);
	await adminSql.close();
	rmSync(home, { recursive: true, force: true });
}
// A hung call or a module's timer must not keep the process alive.
process.exit(status);
