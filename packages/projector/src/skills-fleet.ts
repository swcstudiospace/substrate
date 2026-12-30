/**
 * The projector's half of CF-SKILLS-10 and 11: it removes its own links to withdrawn skills, never links them again,
 * and reports what each root holds. Everything is fail-open: an unreachable server changes no link.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { envFlag } from "../../mcp-server/src/env-flag.ts";
import { callTool, type FetchLike, type Link, postEvent } from "./dataplane/client.ts";
import type { Action, Inventory } from "./skills.ts";
import { resolveSurfaceToken } from "./skills-governance.ts";

const WITHDRAWAL = "CF-SKILLS-10";

export interface FleetOptions {
	readonly link: Link;
	readonly host: string;
}

export interface Order {
	readonly key: string;
	readonly name: string;
	readonly state: string;
}

export function fleetFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl: FetchLike = fetch): FleetOptions | undefined {
	if (!envFlag(env.SUBSTRATE_DATAPLANE)) return undefined;
	const token = resolveSurfaceToken(env);
	return { link: { surface: "substrate", env: token === "" ? env : { ...env, SUBSTRATE_TOKEN: token }, fetchImpl }, host: hostname() };
}

const isOrder = (value: unknown): value is Order =>
	typeof value === "object" && value !== null && "key" in value && typeof value.key === "string" && "name" in value && typeof value.name === "string" && "state" in value && typeof value.state === "string";

/** The standing orders, and whether the server answered. Unanswered, the cached names are still held back. */
export async function withdrawalOrders(fleet: FleetOptions, cacheFile: string): Promise<{ orders: Order[]; fresh: boolean }> {
	const reply = await callTool(fleet.link, "dataplane_query", { feature: WITHDRAWAL, query: "orders" });
	if (reply?.["ok"] === true && Array.isArray(reply["result"])) {
		const orders = reply["result"].filter(isOrder);
		try {
			mkdirSync(dirname(cacheFile), { recursive: true, mode: 0o700 });
			writeFileSync(cacheFile, JSON.stringify(orders), { mode: 0o600 });
		} catch {
			// A cache that cannot be written only means a later offline tick knows less.
		}
		return { orders, fresh: true };
	}
	try {
		const cached: unknown = JSON.parse(readFileSync(cacheFile, "utf8"));
		return { orders: Array.isArray(cached) ? cached.filter(isOrder) : [], fresh: false };
	} catch {
		return { orders: [], fresh: false };
	}
}

const ownLink = (inventory: Inventory, name: string, libraryDir: string): boolean => {
	const entry = inventory.entries.get(name);
	return entry?.type === "link" && resolve(inventory.root.dir, entry.target) === join(libraryDir, name);
};

/** The plan without links to withdrawn skills and, on a fresh answer, with the removal of the projector's own. */
export function withhold(actions: readonly Action[], inventories: readonly Inventory[], orders: { orders: readonly Order[]; fresh: boolean }, libraryDir: string): Action[] {
	const names = new Set(orders.orders.map((order) => order.name));
	if (names.size === 0) return [...actions];
	const kept = actions.filter((action) => action.kind === "skip-warn" || action.kind === "remove-own-link" || !names.has(action.name));
	if (!orders.fresh) return kept;
	for (const inventory of inventories) {
		for (const name of names) {
			if (!ownLink(inventory, name, libraryDir) || kept.some((action) => action.kind === "remove-own-link" && action.root.id === inventory.root.id && action.name === name)) continue;
			const entry = inventory.entries.get(name);
			if (entry?.type === "link") kept.push({ kind: "remove-own-link", root: inventory.root, name, from: entry.target });
		}
	}
	return kept;
}

function libraryHead(libraryDir: string): string | null {
	try {
		return execFileSync("git", ["-C", libraryDir, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return null;
	}
}

/** What the server already took, order key to what each root did; unreadable means send again. */
function sentReceipts(file: string): Record<string, unknown> {
	try {
		const sent: unknown = JSON.parse(readFileSync(file, "utf8"));
		return typeof sent === "object" && sent !== null && !Array.isArray(sent) ? (sent as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

/**
 * Reports receipts for open orders and what every linking root holds now. `after` are the inventories once applied.
 * A receipt is sent once per order until what a root did changes; `sentFile` remembers across ticks.
 */
export async function reportFleet(fleet: FleetOptions, after: readonly Inventory[], names: readonly string[], orders: readonly Order[], libraryDir: string, sentFile: string, head: string | null = libraryHead(libraryDir)): Promise<void> {
	const roots = after.filter((inventory) => inventory.root.mode === "link" && (inventory.exists || inventory.root.create === true));
	const at = new Date().toISOString();
	const sent = orders.length === 0 ? {} : sentReceipts(sentFile);
	const next: Record<string, unknown> = {};
	let changed = false;
	for (const order of orders) {
		if (order.state === "complete") continue;
		const receipts = roots.map((inventory) => ({
			root: inventory.root.id,
			action: !inventory.entries.has(order.name) ? "unlinked" : "kept_foreign",
			at,
		}));
		const says = JSON.stringify(receipts.map((receipt) => [receipt.root, receipt.action]));
		if (sent[order.key] !== says) {
			const posted = await postEvent(fleet.link, { kind: "note", summary: `skills withdrawal receipts: ${order.name}`, payload: { action: "skills.root.receipt", key: order.key, host: fleet.host, receipts } });
			if (!posted.ok) continue;
			changed = true;
		}
		next[order.key] = says;
	}
	if (changed) {
		try {
			mkdirSync(dirname(sentFile), { recursive: true, mode: 0o700 });
			writeFileSync(sentFile, JSON.stringify(next), { mode: 0o600 });
		} catch {
			// A memory that cannot be written only means the next tick sends the receipts again.
		}
	}
	if (head === null) return;
	const report = roots.map((inventory) => {
		const linked: string[] = [];
		const diverged: string[] = [];
		const foreign: string[] = [];
		for (const name of names) {
			const entry = inventory.entries.get(name);
			if (entry === undefined) continue;
			if (ownLink(inventory, name, libraryDir)) linked.push(name);
			else (entry.type === "link" ? foreign : diverged).push(name);
		}
		return { root: inventory.root.id, linked, diverged, foreign };
	});
	await postEvent(fleet.link, { kind: "note", summary: "skills root inventory", payload: { action: "skills.root.observed", host: fleet.host, library_sha: head, roots: report } });
}
