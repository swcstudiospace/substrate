import { createHash } from "node:crypto";
import { z } from "zod";

/** Actions that take no arguments: absent input parses as empty. */
export const NONE = z.object({}).default({});

export function digest(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function messageOf(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

/** NATS subject matching: `*` is one token, a trailing `>` is one or more. */
export function subjectMatches(filter: string, subject: string): boolean {
	if (filter === subject) return true;
	const wanted = filter.split(".");
	const tokens = subject.split(".");
	for (let i = 0; i < wanted.length; i++) {
		const part = wanted[i];
		if (part === ">") return tokens.length > i;
		if (i >= tokens.length || (part !== "*" && part !== tokens[i])) return false;
	}
	return wanted.length === tokens.length;
}

export function parseObject(text: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(text);
		return isObject(value) ? value : null;
	} catch {
		return null;
	}
}

export function isObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A durable consumer name: no dots, spaces, colons or wildcards, so it is safe in a subject and in a record key. */
export const consumerName = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
