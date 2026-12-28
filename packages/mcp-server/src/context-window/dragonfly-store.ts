/**
 * The context window on DragonflyDB: one bounded stream per kind of each (surface, session), an owner key per
 * session id and one expiring marker per appended id. Each call is one Lua script, so the owner check, the
 * duplicate check and the append cannot interleave with another append.
 */
import { createHash } from "node:crypto";
import { CACHE_PREFIX, type CacheRedis } from "../cache.ts";
import { KIND_MAXLEN, WINDOW_TTL_S } from "./store.ts";
import { ITEM_KINDS, type AppendOutcome, type ContextItem, type ContextStore, type Scope } from "./types.ts";

export const CONTEXT_PREFIX = `${CACHE_PREFIX}:cw`;

/** KEYS: owner, id marker, the streams. ARGV: surface, ttl, maxlen, item, index of the target stream. */
const APPEND_SCRIPT = `local owner = redis.call("get", KEYS[1])
if owner and owner ~= ARGV[1] then return 2 end
redis.call("set", KEYS[1], ARGV[1], "EX", ARGV[2])
local fresh = redis.call("set", KEYS[2], "1", "NX", "EX", ARGV[2])
if fresh then redis.call("xadd", KEYS[tonumber(ARGV[5])], "MAXLEN", "~", ARGV[3], "*", "i", ARGV[4]) end
for i = 3, #KEYS do redis.call("expire", KEYS[i], ARGV[2]) end
if fresh then return 0 end
return 1`;

/** KEYS: owner, the streams. ARGV: surface, then one count per stream. Newest first; `0` means foreign. */
const READ_SCRIPT = `local owner = redis.call("get", KEYS[1])
if owner and owner ~= ARGV[1] then return 0 end
local out = {}
for i = 2, #KEYS do out[i - 1] = redis.call("xrevrange", KEYS[i], "+", "-", "COUNT", ARGV[i]) end
return out`;

const OUTCOMES: readonly AppendOutcome[] = ["stored", "duplicate", "foreign"];
const COUNTS: readonly string[] = ITEM_KINDS.map((kind) => String(KIND_MAXLEN[kind]));

export class DragonflyContextStore implements ContextStore {
	constructor(private readonly redis: Pick<CacheRedis, "eval">) {}

	async append(scope: Scope, item: ContextItem): Promise<AppendOutcome> {
		const base = sessionBase(scope);
		const reply = await this.run(
			APPEND_SCRIPT,
			[ownerKey(scope), `${base}:id:${digest(item.id)}`, ...streamKeys(base)],
			[scope.surface, String(WINDOW_TTL_S), String(KIND_MAXLEN[item.kind]), JSON.stringify(item), String(3 + ITEM_KINDS.indexOf(item.kind))],
		);
		const outcome = OUTCOMES[Number(reply)];
		if (outcome === undefined) throw new Error("context window append: unexpected reply");
		return outcome;
	}

	async read(scope: Scope): Promise<ContextItem[] | "foreign"> {
		const reply = await this.run(READ_SCRIPT, [ownerKey(scope), ...streamKeys(sessionBase(scope))], [scope.surface, ...COUNTS]);
		if (reply === 0) return "foreign";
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

function ownerKey(scope: Scope): string {
	return `${CONTEXT_PREFIX}:owner:${digest(scope.sessionId)}`;
}

function sessionBase(scope: Scope): string {
	return `${CONTEXT_PREFIX}:${scope.surface}:${digest(scope.sessionId)}`;
}

function streamKeys(base: string): string[] {
	return ITEM_KINDS.map((kind) => `${base}:${kind}`);
}
