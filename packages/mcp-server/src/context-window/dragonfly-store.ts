/**
 * The context window on DragonflyDB: one bounded stream per kind of each (surface, session) and one set of the
 * ids appended to it, all expiring together. Each call is one Lua script, so the duplicate check and the append
 * cannot interleave with another append.
 */
import { createHash } from "node:crypto";
import { CACHE_PREFIX, type CacheRedis } from "../cache.ts";
import { KIND_MAXLEN, WINDOW_TTL_S } from "./store.ts";
import { ITEM_KINDS, type AppendOutcome, type ContextItem, type ContextStore, type Scope } from "./types.ts";

export const CONTEXT_PREFIX = `${CACHE_PREFIX}:cw`;

/** KEYS: the id set, the streams. ARGV: ttl, maxlen, item, index of the target stream, id digest. */
const APPEND_SCRIPT = `local fresh = redis.call("sadd", KEYS[1], ARGV[5]) == 1
if fresh then redis.call("xadd", KEYS[tonumber(ARGV[4])], "MAXLEN", "~", ARGV[2], "*", "i", ARGV[3]) end
for i = 1, #KEYS do redis.call("expire", KEYS[i], ARGV[1]) end
if fresh then return 0 end
return 1`;

/** KEYS: the streams. ARGV: one count per stream. Newest first. */
const READ_SCRIPT = `local out = {}
for i = 1, #KEYS do out[i] = redis.call("xrevrange", KEYS[i], "+", "-", "COUNT", ARGV[i]) end
return out`;

/** KEYS: the id set, the streams. ARGV: (item id, id digest) pairs. */
const REMOVE_SCRIPT = `local want = {}
for i = 1, #ARGV, 2 do want[ARGV[i]] = true end
local removed = 0
for k = 2, #KEYS do
for _, entry in ipairs(redis.call("xrange", KEYS[k], "-", "+")) do
local ok, item = pcall(cjson.decode, entry[2][2])
if ok and want[item.id] then redis.call("xdel", KEYS[k], entry[1]); removed = removed + 1 end
end
end
for i = 2, #ARGV, 2 do redis.call("srem", KEYS[1], ARGV[i]) end
return removed`;

const OUTCOMES: readonly AppendOutcome[] = ["stored", "duplicate"];
const COUNTS: readonly string[] = ITEM_KINDS.map((kind) => String(KIND_MAXLEN[kind]));

export class DragonflyContextStore implements ContextStore {
	constructor(private readonly redis: Pick<CacheRedis, "eval">) {}

	async append(scope: Scope, item: ContextItem): Promise<AppendOutcome> {
		const base = sessionBase(scope);
		const reply = await this.run(
			APPEND_SCRIPT,
			[`${base}:ids`, ...streamKeys(base)],
			[String(WINDOW_TTL_S), String(KIND_MAXLEN[item.kind]), JSON.stringify(item), String(2 + ITEM_KINDS.indexOf(item.kind)), digest(item.id)],
		);
		// Not `Number(reply)`: null, false and "" all convert to 0 and would read as stored.
		const outcome = OUTCOMES.find((_, code) => reply === code || reply === String(code));
		if (outcome === undefined) throw new Error("context window append: unexpected reply");
		return outcome;
	}

	async read(scope: Scope): Promise<ContextItem[]> {
		const reply = await this.run(READ_SCRIPT, streamKeys(sessionBase(scope)), COUNTS);
		if (!Array.isArray(reply)) throw new Error("context window read: unexpected reply");
		const items: ContextItem[] = [];
		for (const stream of reply as unknown[]) {
			if (!Array.isArray(stream)) continue;
			for (let i = stream.length - 1; i >= 0; i--) {
				const item = entryItem(stream[i]);
				if (item !== null) items.push(item);
			}
		}
		return items;
	}

	async remove(scope: Scope, ids: readonly string[]): Promise<number> {
		if (ids.length === 0) return 0;
		const base = sessionBase(scope);
		const reply = await this.run(REMOVE_SCRIPT, [`${base}:ids`, ...streamKeys(base)], ids.flatMap((id) => [id, digest(id)]));
		const removed = typeof reply === "string" ? Number(reply) : reply;
		if (typeof removed !== "number" || !Number.isInteger(removed)) throw new Error("context window remove: unexpected reply");
		return removed;
	}

	private run(script: string, keys: readonly string[], args: readonly string[]): Promise<unknown> {
		if (this.redis.eval === undefined) return Promise.reject(new Error("context window: the client cannot run scripts"));
		return this.redis.eval(script, keys, args);
	}
}

/** An `XREVRANGE` entry is `[id, ["i", json]]`. A malformed one is skipped, not fatal to the window. */
function entryItem(entry: unknown): ContextItem | null {
	if (!Array.isArray(entry)) return null;
	const fields: unknown = entry[1];
	if (!Array.isArray(fields) || typeof fields[1] !== "string") return null;
	try {
		const parsed: unknown = JSON.parse(fields[1]);
		return isContextItem(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function isContextItem(value: unknown): value is ContextItem {
	if (value === null || typeof value !== "object") return false;
	const { id, kind, text, at, truncated } = value as Record<string, unknown>;
	return typeof id === "string" && (ITEM_KINDS as readonly unknown[]).includes(kind) && typeof text === "string" && typeof at === "number" && typeof truncated === "boolean";
}

function digest(value: string): string {
	return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function sessionBase(scope: Scope): string {
	return `${CONTEXT_PREFIX}:${scope.surface}:${digest(scope.sessionId)}`;
}

function streamKeys(base: string): string[] {
	return ITEM_KINDS.map((kind) => `${base}:${kind}`);
}
