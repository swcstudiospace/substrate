/**
 * GSPL loop state schema versioning (FSM enhancement C9): the current state
 * schema version, a version gate, and a pure forward migration.
 *
 * `CURRENT_STATE_SCHEMA` is the only version current code writes. Consumers
 * call `checkSchemaVersion` before reading any persisted state: a version whose
 * major differs from the current major is unknown, and unknown versions are
 * quarantined — an error is thrown and the object is never migrated — because
 * guessing at a future format would silently corrupt state. Same-major
 * versions are compatible and pass the gate.
 *
 * `migrateV1ToV2` is the one sanctioned forward step, from the v1 state shape
 * (replay terms: `nodeState` + `lastSeq`) to the v2 shape (snapshot terms:
 * `phases` + `cursor`). It is pure and idempotent: already-v2 input is
 * returned unchanged, so `migrateV1ToV2(migrateV1ToV2(x))` deep-equals
 * `migrateV1ToV2(x)`. Input whose major is neither 1 nor 2 — or whose version
 * cannot be read — throws `SchemaVersionError` rather than being migrated.
 */
import { z } from "zod";

/** The state schema version current code writes. */
export const CURRENT_STATE_SCHEMA = "1.0.0";

/** The state schema version migrateV1ToV2 upgrades to. */
export const STATE_SCHEMA_V2 = "2.0.0";

/**
 * Thrown when a state object's schema version is unknown (or unreadable), or
 * when a v1 or v2 object is malformed. `code` is the stable machine-readable
 * reason; `version` carries the offending version string when one was read.
 */
export class SchemaVersionError extends Error {
	readonly code = "unknown-schema-version" as const;
	readonly version: string | undefined;

	constructor(message: string, version?: string) {
		super(message);
		this.name = "SchemaVersionError";
		this.version = version;
	}
}

const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

/** The major of a strict `x.y.z` version, or undefined when it does not parse. */
function majorOf(version: string): number | undefined {
	const match = SEMVER_PATTERN.exec(version);
	return match === null ? undefined : Number.parseInt(match[1] as string, 10);
}

/** The current major schema version. */
export const CURRENT_STATE_SCHEMA_MAJOR = majorOf(CURRENT_STATE_SCHEMA) as number;

/**
 * Gate a schema version string: returns normally when the version parses and
 * its major matches the current major; throws SchemaVersionError otherwise.
 * Unknown majors are quarantined — callers must not migrate them.
 */
export function checkSchemaVersion(version: string): void {
	if (typeof version !== "string") {
		throw new SchemaVersionError("schema version must be a string");
	}
	const major = majorOf(version);
	if (major === undefined) {
		throw new SchemaVersionError(`schema version "${version}" is not a strict x.y.z version`, version);
	}
	if (major !== CURRENT_STATE_SCHEMA_MAJOR) {
		throw new SchemaVersionError(
			`unknown schema major ${major} in version "${version}": quarantined, never migrated`,
			version,
		);
	}
}

/** A v1 loop state object (replay terms). */
export interface LoopStateV1 {
	schemaVersion: string;
	nodeState: Record<string, string>;
	lastSeq: number;
}

/** A v2 loop state object (snapshot terms: phases + cursor). */
export interface LoopStateV2 {
	schemaVersion: typeof STATE_SCHEMA_V2;
	phases: Record<string, string>;
	cursor: number;
}

const LoopStateV1Schema = z.object({
	schemaVersion: z.string(),
	nodeState: z.record(z.string(), z.string()),
	lastSeq: z.number().int().min(-1),
});

const LoopStateV2Schema = z.object({
	schemaVersion: z.literal(STATE_SCHEMA_V2),
	phases: z.record(z.string(), z.string()),
	cursor: z.number().int().min(-1),
});

/**
 * Migrate a v1 state object to v2. Pure and idempotent: v1 input becomes the
 * v2 shape with `phases` copied from `nodeState` and `cursor` from `lastSeq`;
 * already-v2 input is returned unchanged (as a fresh copy with the same value).
 * Anything whose major is neither 1 nor 2, whose version is unreadable, or
 * whose v1/v2 fields are malformed throws SchemaVersionError — unknown state
 * is quarantined, never migrated. The input is not mutated.
 */
export function migrateV1ToV2(obj: unknown): LoopStateV2 {
	if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
		throw new SchemaVersionError("state object must be a plain object");
	}
	const candidate = obj as Record<string, unknown>;
	const version = candidate.schemaVersion;
	if (typeof version !== "string" || version.length === 0) {
		throw new SchemaVersionError("state object carries no readable schemaVersion: quarantined, never migrated");
	}
	const major = majorOf(version);
	if (major === 2) {
		const parsed = LoopStateV2Schema.safeParse(candidate);
		if (!parsed.success) {
			const field = parsed.error.issues[0]?.path.join(".") ?? "payload";
			throw new SchemaVersionError(`malformed v2 state: field \`${field}\` is invalid`, version);
		}
		return { schemaVersion: STATE_SCHEMA_V2, phases: { ...parsed.data.phases }, cursor: parsed.data.cursor };
	}
	if (major !== 1) {
		throw new SchemaVersionError(
			`unknown schema major ${major === undefined ? "?" : major} in version "${version}": quarantined, never migrated`,
			version,
		);
	}
	const parsed = LoopStateV1Schema.safeParse(candidate);
	if (!parsed.success) {
		const field = parsed.error.issues[0]?.path.join(".") ?? "payload";
		throw new SchemaVersionError(
			`malformed v1 state: field \`${field}\` is invalid: quarantined, never migrated`,
			version,
		);
	}
	const v1 = parsed.data as LoopStateV1;
	return { schemaVersion: STATE_SCHEMA_V2, phases: { ...v1.nodeState }, cursor: v1.lastSeq };
}
