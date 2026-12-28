/** CF-OBSERVABILITY-11: the incident flight recorder. The bundle never enters the record: it goes to disk, then to artefacts. */
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { redact } from "../../../redact.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { ObsIncidentCapture } from "../../catalogue/observability.ts";
import { action, creation, feature, query, type ActionContext, type FeatureDeps, type FeatureModule } from "../../engine/types.ts";
import { ID, LEDGER_DOWN, NAME, NO_INPUT, actionOf, findEvent, readAll, recordKey, sha, text } from "./shared.ts";

const RECORDER = "CF-OBSERVABILITY-11";
export const CAPTURE_WINDOW_SECONDS = 600;
const BUNDLE_MAX_BYTES = 1024 * 1024;
const SPOOL_MAX_BYTES = 16 * 1024 * 1024;
const STORE_ATTEMPTS = 3;
const SCOPE = "agent:substrate";

export interface RecorderData extends ObsIncidentCapture {
	readonly windowStart: string;
	readonly events: number;
	readonly frozenAt?: string;
}

/** The alert an event raises, or null. One name is one cause. */
export function alertName(event: SubstrateEvent): string | null {
	const raised = actionOf(event);
	const named = text(event.payload, "alert") ?? (raised?.startsWith("alert.") ? raised : undefined);
	return (named ?? (event.kind === "warning" ? (raised ?? "warning") : null))?.slice(0, 120) ?? null;
}

export interface RecorderOptions {
	readonly dir?: string;
}

export function flightRecorderModule(options: RecorderOptions = {}): FeatureModule {
	/** Refused store attempts per capture, and the digest of a stored one. */
	const failures = new Map<string, number>();
	const stored = new Map<string, string>();

	const spoolDir = (deps: FeatureDeps): string =>
		options.dir ?? join(deps.config.sloCheckpointPath ? dirname(deps.config.sloCheckpointPath) : tmpdir(), "substrate-flight-recorder");
	const spoolPath = (deps: FeatureDeps, key: string): string => join(spoolDir(deps), `${sha(key)}.json`);

	/** The preceding minutes, redacted, newest kept when the size cap binds. */
	async function bundle(deps: FeatureDeps, data: RecorderData): Promise<{ body: string; events: number } | null> {
		const read = await readAll(deps, { since: data.from, until: data.to });
		if (read === null) return null;
		const lines = read.events
			.map((event) => ({ id: event.id, ts: event.ts, surface: event.surface, kind: event.kind, session: event.session_id, summary: redact(event.summary).slice(0, 1000) }));
		const queues = { dataPlane: deps.substrate.dataPlaneCounts(), outbox: (await deps.substrate.fabricOutboxLag().catch(() => null)) ?? null };
		for (;;) {
			const body = JSON.stringify({ alert: data.alert, from: data.from, to: data.to, queues, events: lines });
			if (body.length <= BUNDLE_MAX_BYTES || lines.length === 0) return { body, events: lines.length };
			lines.length = Math.floor(lines.length / 2);
		}
	}

	async function spool(deps: FeatureDeps, key: string, body: string): Promise<void> {
		const dir = spoolDir(deps);
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await writeFile(spoolPath(deps, key), body, { mode: 0o600 });
		const files = await Promise.all((await readdir(dir)).map(async (name) => ({ path: join(dir, name), info: await stat(join(dir, name)) })));
		let total = files.reduce((sum, file) => sum + file.info.size, 0);
		for (const file of files.sort((a, b) => a.info.mtimeMs - b.info.mtimeMs)) {
			if (total <= SPOOL_MAX_BYTES) break;
			await unlink(file.path);
			total -= file.info.size;
		}
	}

	const spooled = async (deps: FeatureDeps, key: string): Promise<string | null> => readFile(spoolPath(deps, key), "utf8").catch(() => null);

	async function store(context: ActionContext<RecorderData, unknown>): Promise<string | null> {
		const { key, data } = context.record;
		const body = (await spooled(context.deps, key)) ?? (await bundle(context.deps, data))?.body;
		if (body === undefined) return null;
		try {
			const reply = await context.deps.substrate.artefactPut("substrate", {
				scope: SCOPE,
				name: `incident-${sha(key).slice(0, 16)}.json`,
				media_type: "application/json",
				content_base64: Buffer.from(body).toString("base64"),
			});
			const digest = reply.body["digest"];
			return reply.status === 200 && typeof digest === "string" ? digest : null;
		} catch {
			return null;
		}
	}

	type Context = ActionContext<RecorderData, unknown>;

	return feature<RecorderData>({
		id: RECORDER,
		create: creation({
			role: "operator",
			input: z.object({ alert: NAME, windowStart: z.string().datetime() }),
			key: (input) => recordKey(input.alert, input.windowStart),
			data: ({ input }) => ({
				captureId: sha(recordKey(input.alert, input.windowStart)).slice(0, 32),
				alert: input.alert,
				windowStart: input.windowStart,
				from: input.windowStart,
				to: input.windowStart,
				artefactRefs: [],
				digest: "",
				events: 0,
			}),
		}),
		actions: {
			freeze: action({
				from: ["recording"],
				to: "frozen",
				role: "operator",
				input: z.object({ alertEventId: ID }),
				guard: async (context: ActionContext<RecorderData, { alertEventId: string }>) => {
					const event = await findEvent(context.deps, context.input.alertEventId);
					if (event === null) return LEDGER_DOWN;
					return event !== undefined && alertName(event) === context.record.data.alert ? null : "no such alert fired";
				},
				data: async (context) => {
					const event = await findEvent(context.deps, context.input.alertEventId);
					const at = event ? Date.parse(event.ts) : context.deps.now().getTime();
					const next = { ...context.record.data, from: new Date(at - CAPTURE_WINDOW_SECONDS * 1000).toISOString(), to: new Date(at).toISOString(), frozenAt: context.deps.now().toISOString() };
					const built = await bundle(context.deps, next);
					return built === null ? next : { ...next, events: built.events, digest: sha(built.body) };
				},
				effect: async (context) => {
					const built = await bundle(context.deps, context.moved.data);
					if (built !== null) await spool(context.deps, context.record.key, built.body);
				},
			}),
			export: action({
				from: ["frozen"],
				to: "exported",
				role: "server",
				input: NO_INPUT,
				guard: async (context: Context) => {
					const digest = await store(context);
					if (digest === null) {
						failures.set(context.record.key, (failures.get(context.record.key) ?? 0) + 1);
						return "the artefact store did not take the bundle; it stays on disk";
					}
					stored.set(context.record.key, digest);
					return null;
				},
				data: (context) => {
					const digest = stored.get(context.record.key);
					return digest === undefined ? context.record.data : { ...context.record.data, artefactRefs: [digest] };
				},
				effect: async (context) => {
					failures.delete(context.record.key);
					stored.delete(context.record.key);
					await unlink(spoolPath(context.deps, context.record.key)).catch(() => undefined);
				},
				event: "observability.capture.stored",
			}),
			discard: action({
				from: ["frozen"],
				to: "discarded",
				role: "server",
				input: NO_INPUT,
				guard: (context: Context) => ((failures.get(context.record.key) ?? 0) >= STORE_ATTEMPTS ? null : "storage has not refused past the retries"),
				effect: async (context) => {
					failures.delete(context.record.key);
				},
			}),
			resume: action({
				from: ["exported"],
				to: "recording",
				role: "operator",
				input: NO_INPUT,
				guard: (context: Context) =>
					context.deps.now().getTime() >= Date.parse(context.record.data.frozenAt ?? context.record.updatedAt) + CAPTURE_WINDOW_SECONDS * 1000 ? null : "the capture window has not passed",
			}),
		},
		queries: {
			bundle: query({
				role: "operator",
				input: z.object({ key: z.string().min(1).max(256) }),
				run: async (context) => {
					const record = await context.features.get<RecorderData>(RECORDER, context.input.key);
					if (record === null) return { bundle: null };
					const digest = record.data.artefactRefs[0];
					if (digest === undefined) return { bundle: await spooled(context.deps, record.key) };
					const reply = await context.deps.substrate.artefactGet("substrate", { scope: SCOPE, digest });
					const encoded = reply.body["content_base64"];
					return { bundle: typeof encoded === "string" ? Buffer.from(encoded, "base64").toString("utf8") : null };
				},
			}),
		},
		observe: {
			wants: (event) => alertName(event) !== null,
			handle: async (event, context) => {
				const alert = alertName(event);
				if (alert === null) return;
				const at = Date.parse(event.ts);
				const held = await context.features.list<RecorderData>(RECORDER, { keyPrefix: `${alert}:`, state: ["frozen", "exported", "discarded"], limit: 50 });
				if (held.some(({ data }) => at - Date.parse(data.to) < CAPTURE_WINDOW_SECONDS * 1000)) return;
				const windowStart = new Date(Math.floor(at / (CAPTURE_WINDOW_SECONDS * 1000)) * CAPTURE_WINDOW_SECONDS * 1000).toISOString();
				const created = await context.features.create(RECORDER, { alert, windowStart });
				if (created.ok) await context.features.act(RECORDER, created.record.key, "freeze", { alertEventId: event.id });
			},
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for (const record of await context.features.list(RECORDER, { state: "frozen", limit: 20 })) {
					if (!(await context.features.act(RECORDER, record.key, "export")).ok) await context.features.act(RECORDER, record.key, "discard");
				}
				for (const record of await context.features.list(RECORDER, { state: "exported", limit: 100 })) await context.features.act(RECORDER, record.key, "resume");
			},
		},
	});
}
