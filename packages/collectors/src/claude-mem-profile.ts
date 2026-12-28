#!/usr/bin/env bun
/**
 * The claude-mem settings this substrate runs it with, and a check that it is still producing notes. claude-mem is
 * its own program (see `docs/claude-mem.md`); this writes only its two settings files and reads its database.
 *
 *   bun packages/collectors/src/claude-mem-profile.ts apply [--dry-run]   write the profile (restart claude-mem after)
 *   bun packages/collectors/src/claude-mem-profile.ts check               exit 1 when something stops notes appearing
 *
 * The profile: distil on an Ollama server you name (no paid model, no sign-in), no fallback to one, no usage
 * analytics, no self-update, no cloud sync. Claude-mem can sit broken without saying so (a signed-out model records
 * sessions and writes no note), so `check` compares what was typed with what was noted.
 */
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { redact } from "../../mcp-server/src/redact.ts";

const TIMEOUT_MS = 10_000;
/** How long prompts may go without a single note before the check fails. */
export const SILENCE_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WORKER_PORT = 37700;

export interface Profile {
	/** OpenAI-compatible base URL of the Ollama server, ending in `/v1`. */
	llmUrl: string;
	llmModel: string;
}

export interface Paths {
	dataDir: string;
}

export interface Finding {
	name: "settings" | "telemetry" | "worker" | "model" | "notes";
	ok: boolean;
	detail: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const describeError = (cause: unknown): string => redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200);

export const dataDirFrom = (env: Record<string, string | undefined>): string => env["CLAUDE_MEM_DATA_DIR"]?.trim() || join(homedir(), ".claude-mem");

/** The profile from the environment, or a sentence saying what is missing. No server address is assumed. */
export function profileFrom(env: Record<string, string | undefined>): Profile | string {
	const llmUrl = (env["SUBSTRATE_CLAUDE_MEM_LLM_URL"]?.trim() ?? "").replace(/\/+$/, "");
	const llmModel = env["SUBSTRATE_CLAUDE_MEM_LLM_MODEL"]?.trim() ?? "";
	let parsed: URL | null = null;
	try {
		parsed = new URL(llmUrl);
	} catch {
		parsed = null;
	}
	const hasWhitespaceOrControl = (value: string): boolean => /[\s\p{Cc}]/u.test(value);
	if (
		parsed === null ||
		hasWhitespaceOrControl(llmUrl) ||
		(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
		!parsed.hostname ||
		!parsed.pathname.endsWith("/v1") ||
		parsed.search !== "" ||
		parsed.hash !== ""
	) {
		return "SUBSTRATE_CLAUDE_MEM_LLM_URL must be an http(s) URL ending in /v1";
	}
	if (!llmModel || hasWhitespaceOrControl(llmModel)) return "SUBSTRATE_CLAUDE_MEM_LLM_MODEL must name the model the server lists";
	return { llmUrl, llmModel };
}

/** claude-mem's `settings.json` keys the profile owns. Every other key is left as it is. */
export function wantedSettings(profile: Profile): Readonly<Record<string, string>> {
	return {
		CLAUDE_MEM_PROVIDER: "openai-compatible",
		CLAUDE_MEM_OPENAI_COMPAT_PRESET: "ollama",
		CLAUDE_MEM_OPENAI_COMPAT_BASE_URL: profile.llmUrl,
		CLAUDE_MEM_OPENAI_COMPAT_MODEL: profile.llmModel,
		CLAUDE_MEM_QUOTA_FALLBACK_PROVIDER: "off",
		CLAUDE_MEM_AUTO_UPDATE: "false",
		CLAUDE_MEM_CLOUD_SYNC_HUB_URL: "",
	};
}

/** A JSON object file; a missing one is empty. Anything else is an error: it is never overwritten blind. */
function readObject(path: string): Record<string, unknown> {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (cause) {
		if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return {};
		throw cause;
	}
	const value: unknown = JSON.parse(text);
	if (!isRecord(value)) throw new Error(`${path} does not hold a JSON object`);
	return value;
}

function writeObject(path: string, value: Record<string, unknown>): void {
	const temp = `${path}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
	renameSync(temp, path);
}

const drift = (settings: Record<string, unknown>, profile: Profile): string[] =>
	Object.entries(wantedSettings(profile))
		.filter(([key, value]) => settings[key] !== value)
		.map(([key]) => key);

/**
 * Writes the profile and returns the names of what changed (values are not returned: a settings file can hold keys).
 * The settings file as it was before the first apply is copied beside it.
 */
export function applyProfile(paths: Paths, profile: Profile, options: { dryRun?: boolean } = {}): string[] {
	const settingsPath = join(paths.dataDir, "settings.json");
	const telemetryPath = join(paths.dataDir, "telemetry.json");
	const settings = readObject(settingsPath);
	const telemetry = readObject(telemetryPath);
	const changed = drift(settings, profile);
	const telemetryOn = telemetry["enabled"] !== false;
	if (options.dryRun !== true) {
		mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
		if (changed.length > 0) {
			// The first copy is the one worth keeping: a later apply must not replace it with an already-applied file.
			const backup = `${settingsPath}.before-substrate`;
			if (existsSync(settingsPath) && !existsSync(backup)) copyFileSync(settingsPath, backup);
			writeObject(settingsPath, { ...settings, ...wantedSettings(profile) });
		}
		if (telemetryOn) writeObject(telemetryPath, { ...telemetry, enabled: false });
	}
	return telemetryOn ? [...changed, "telemetry.enabled"] : changed;
}

function workerPort(paths: Paths, settings: Record<string, unknown>): number {
	const configured = Number(settings["CLAUDE_MEM_WORKER_PORT"]);
	if (Number.isInteger(configured) && configured > 0 && configured < 65536) return configured;
	const recorded = readObject(join(paths.dataDir, "worker.pid"))["port"];
	return typeof recorded === "number" ? recorded : DEFAULT_WORKER_PORT;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function getJson(fetcher: Fetch, url: string): Promise<unknown> {
	const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
	if (!response.ok) throw new Error(`status ${response.status}`);
	return response.json();
}

async function checkWorker(paths: Paths, settings: Record<string, unknown>, fetcher: Fetch): Promise<Finding> {
	try {
		const body = await getJson(fetcher, `http://127.0.0.1:${workerPort(paths, settings)}/api/health`);
		const ok = isRecord(body) && body["status"] === "ok";
		return { name: "worker", ok, detail: ok ? "claude-mem's worker answers" : "claude-mem's worker is not healthy" };
	} catch (cause) {
		return { name: "worker", ok: false, detail: `claude-mem's worker does not answer: ${describeError(cause)}` };
	}
}

async function checkModel(profile: Profile, fetcher: Fetch): Promise<Finding> {
	try {
		const body = await getJson(fetcher, `${profile.llmUrl}/models`);
		const listed = isRecord(body) && Array.isArray(body["data"]) ? body["data"].map((entry: unknown) => (isRecord(entry) ? entry["id"] : undefined)) : [];
		const ok = listed.includes(profile.llmModel);
		return { name: "model", ok, detail: ok ? `the model server lists ${profile.llmModel}` : `the model server does not list ${profile.llmModel}` };
	} catch (cause) {
		return { name: "model", ok: false, detail: `the model server does not answer: ${describeError(cause)}` };
	}
}

/**
 * Where the flow check starts looking: 24 hours back, or the worker's start when that is later, so prompts typed
 * under settings that have since been changed are not held against the ones running now.
 */
function windowStart(paths: Paths, now: number): number {
	let started: unknown;
	try {
		started = readObject(join(paths.dataDir, "worker.pid"))["startedAt"];
	} catch {
		started = undefined; // An unreadable pid file is the worker check's business.
	}
	const at = typeof started === "string" ? Date.parse(started) : Number.NaN;
	return Math.max(now - SILENCE_WINDOW_MS, Number.isFinite(at) && at <= now ? at : 0);
}

function checkNotes(paths: Paths, now: number): Finding {
	let db: Database | undefined;
	try {
		db = new Database(join(paths.dataDir, "claude-mem.db"), { readonly: true });
		db.run("PRAGMA busy_timeout = 5000");
		const since = windowStart(paths, now);
		const count = (statement: string): number => {
			const row: unknown = db?.query(statement).get(since);
			return isRecord(row) && typeof row["n"] === "number" ? row["n"] : 0;
		};
		const prompts = count("SELECT COUNT(*) AS n FROM user_prompts WHERE created_at_epoch >= ?");
		const notes = count("SELECT COUNT(*) AS n FROM observations WHERE created_at_epoch >= ?");
		const ok = prompts === 0 || notes > 0;
		const span = since > now - SILENCE_WINDOW_MS ? "since the worker started" : "in the last 24 hours";
		return { name: "notes", ok, detail: ok ? `${notes} notes for ${prompts} prompts ${span}` : `${prompts} prompts and no note ${span}` };
	} catch (cause) {
		return { name: "notes", ok: false, detail: `claude-mem's database cannot be read: ${describeError(cause)}` };
	} finally {
		db?.close();
	}
}

/** Everything that stands between a session and a note. Reads only. */
export async function checkProfile(paths: Paths, profile: Profile, deps: { fetch: Fetch; now?: number }): Promise<Finding[]> {
	let settings: Record<string, unknown>;
	let telemetry: Record<string, unknown>;
	try {
		settings = readObject(join(paths.dataDir, "settings.json"));
		telemetry = readObject(join(paths.dataDir, "telemetry.json"));
	} catch (cause) {
		return [{ name: "settings", ok: false, detail: describeError(cause) }];
	}
	const changed = drift(settings, profile);
	return [
		{ name: "settings", ok: changed.length === 0, detail: changed.length === 0 ? "claude-mem's settings match the profile" : `differs from the profile: ${changed.join(", ")}` },
		{ name: "telemetry", ok: telemetry["enabled"] === false, detail: telemetry["enabled"] === false ? "usage analytics are off" : "usage analytics are not turned off" },
		await checkWorker(paths, settings, deps.fetch),
		await checkModel(profile, deps.fetch),
		checkNotes(paths, deps.now ?? Date.now()),
	];
}

async function main(): Promise<number> {
	const [command, ...rest] = process.argv.slice(2);
	const dryRun = rest.includes("--dry-run");
	if ((command !== "apply" && command !== "check") || rest.some((arg) => arg !== "--dry-run") || (command === "check" && dryRun)) {
		process.stderr.write("usage: claude-mem-profile.ts apply [--dry-run] | check\n");
		return 2;
	}
	const profile = profileFrom(process.env);
	if (typeof profile === "string") {
		process.stderr.write(`[claude-mem-profile] ${profile}\n`);
		return 2;
	}
	const paths = { dataDir: dataDirFrom(process.env) };
	if (command === "apply") {
		const changed = applyProfile(paths, profile, { dryRun });
		const verb = dryRun ? "would change" : "changed";
		process.stdout.write(changed.length === 0 ? "[claude-mem-profile] already applied\n" : `[claude-mem-profile] ${verb}: ${changed.join(", ")}\n`);
		if (changed.length > 0 && !dryRun) process.stdout.write("[claude-mem-profile] restart claude-mem for this to take effect: claude-mem restart\n");
		return 0;
	}
	const findings = await checkProfile(paths, profile, { fetch: (url, init) => fetch(url, init) });
	for (const finding of findings) process.stdout.write(`[claude-mem-profile] ${finding.ok ? "ok  " : "FAIL"} ${finding.name}: ${finding.detail}\n`);
	return findings.every((finding) => finding.ok) ? 0 : 1;
}

if (import.meta.main) {
	try {
		process.exit(await main());
	} catch (cause) {
		process.stderr.write(`[claude-mem-profile] ${describeError(cause)}\n`);
		process.exit(1);
	}
}
