/**
 * The subscriber registry (Substrate "Guaranteeing the telling" G6): every consumer of the ledger registered to an owning programme, with its purpose on record.
 *
 * A consumer that reads the ledger on someone's behalf says who it is, whose programme it serves and what it is for, once, on the ledger. No anonymous eaters: an
 * unregistered consumer is a finding, and a registered one whose programme has gone away is an orphan the list calls out instead of hiding. The registry is the notes
 * themselves, on one chain (`consumer-registry`), so it is attributed, chained, kept with the rest of the ledger and read in one bounded query; nothing new is stored.
 *
 * Pure: the switch, the input check, the chain names and the fold of register and retire notes into the current consumers test without a service. Who may register
 * under which programme is decided by the service from the programme's registered owner.
 */
import { envFlag } from "./env-flag.ts";
import { redact } from "./redact.ts";

export const CONSUMER_REGISTER_ACTION = "consumer.register";
export const CONSUMER_RETIRE_ACTION = "consumer.retire";
/** The one chain every registry note is written on. */
export const CONSUMER_REGISTRY_SESSION = "consumer-registry";
/** Registry notes one read folds, newest first. */
export const CONSUMER_READ_LIMIT = 500;
export const CONSUMER_PURPOSE_MAX = 240;

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PROGRAMME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** `SUBSTRATE_CONSUMERS`: off unless `1`, `true`, `yes` or `on`. */
export function consumersFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export interface RegisterInput {
	name: string;
	programme: string;
	purpose: string;
	/** The event kinds this consumer reads; empty means it reads all. Descriptive: it grants and denies nothing. */
	kinds: string[];
}

export type RegisterParse = { ok: true; value: RegisterInput } | { ok: false; problem: string };

export function parseRegister(input: { name?: unknown; programme?: unknown; purpose?: unknown; kinds?: unknown }, allowedKinds: readonly string[]): RegisterParse {
	if (typeof input.name !== "string" || !NAME_RE.test(input.name)) return { ok: false, problem: "name must be a lowercase name of up to 64 characters (letters, digits, . _ -)" };
	if (typeof input.programme !== "string" || !PROGRAMME_RE.test(input.programme)) return { ok: false, problem: "programme must be a registered programme name" };
	if (typeof input.purpose !== "string" || input.purpose.trim().length < 8) return { ok: false, problem: "purpose is required: say in at least 8 characters what this consumer is for" };
	let kinds: string[] = [];
	if (input.kinds !== undefined) {
		if (!Array.isArray(input.kinds) || input.kinds.length > 12 || !input.kinds.every((kind) => typeof kind === "string" && allowedKinds.includes(kind))) return { ok: false, problem: "kinds must be up to 12 event kinds" };
		kinds = [...new Set(input.kinds as string[])].sort();
	}
	return { ok: true, value: { name: input.name, programme: input.programme, purpose: redact(input.purpose.trim()).slice(0, CONSUMER_PURPOSE_MAX), kinds } };
}

export interface RegistryRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

export interface Consumer {
	surface: string;
	name: string;
	programme: string;
	purpose: string;
	kinds: string[];
	registered_at: string;
	retired_at: string | null;
}

/**
 * The consumers the notes leave, in registration order. `rows` must be oldest first in chain order (not clock order: two notes can share a millisecond), and a later
 * note replaces an earlier one for the same (surface, name): a register updates it (and revives a retired one), a retire marks it. A retire for a consumer never
 * registered is ignored. Malformed rows are skipped; nothing throws.
 */
export function foldConsumers(rows: readonly RegistryRow[]): Consumer[] {
	const consumers = new Map<string, Consumer>();
	for (const row of rows) {
		const { action, name, programme, purpose, kinds } = row.payload;
		if (typeof name !== "string") continue;
		const key = `${row.surface}\u0000${name}`;
		if (action === CONSUMER_REGISTER_ACTION) {
			if (typeof programme !== "string" || typeof purpose !== "string") continue;
			const held = consumers.get(key);
			consumers.set(key, { surface: row.surface, name, programme, purpose, kinds: Array.isArray(kinds) ? kinds.filter((kind): kind is string => typeof kind === "string") : [], registered_at: held?.registered_at ?? row.ts, retired_at: null });
		} else if (action === CONSUMER_RETIRE_ACTION) {
			const held = consumers.get(key);
			if (held !== undefined) consumers.set(key, { ...held, retired_at: row.ts });
		}
	}
	return [...consumers.values()];
}

/** Whether registering `input` would add nothing to what is already recorded (the same programme, purpose and kinds, and not retired). */
export function isUnchanged(held: Consumer | undefined, input: RegisterInput): boolean {
	return held !== undefined && held.retired_at === null && held.programme === input.programme && held.purpose === input.purpose && held.kinds.join(",") === input.kinds.join(",");
}

export interface ConsumerView extends Consumer {
	/** False when the programme's board scope is no longer registered: the consumer has lost its owner. */
	programme_registered: boolean;
}

export function withOrphans(consumers: readonly Consumer[], programmeRegistered: (programme: string) => boolean): ConsumerView[] {
	return consumers.map((consumer) => ({ ...consumer, programme_registered: programmeRegistered(consumer.programme) }));
}
