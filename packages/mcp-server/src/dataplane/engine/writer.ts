/**
 * Who appended a ledger event (ADR 0033). The event's `surface` is chosen by the caller, so it proves nothing: the
 * server stamps the identity it authenticated into the payload instead, and every data plane guard that trusts an
 * event as identity, approval or runner proof reads that stamp.
 */
import { operatorSurfaces, type SubstrateConfig } from "../../config.ts";
import { SURFACES, type EventInput, type SubstrateEvent, type Surface } from "../../types.ts";

/** The payload key only the server writes. */
export const WRITER_FIELD = "substrate_writer";

/** The authenticated surface of a client door, or `server` for an append the server composed itself. */
export type Writer = Surface | "server";

/**
 * The event as it is appended: whatever the caller put under {@link WRITER_FIELD} is removed, and `writer` is stamped
 * when there is one. A payload that is not an object is left for the ledger's validation to refuse.
 */
export function stampWriter(input: EventInput, writer: Writer | undefined): EventInput {
	const payload: unknown = input?.payload;
	if (payload !== undefined && (payload === null || typeof payload !== "object" || Array.isArray(payload))) return input;
	if (writer !== undefined) return { ...input, payload: { ...payload, [WRITER_FIELD]: writer } };
	if (payload === undefined || !Object.hasOwn(payload, WRITER_FIELD)) return input;
	const { [WRITER_FIELD]: _claimed, ...rest } = payload as Record<string, unknown>;
	return { ...input, payload: rest };
}

/** The stamped writer of a stored event; null when it has none, so nothing it says about its sender is trusted. */
export function writerOf(event: Pick<SubstrateEvent, "payload">): Writer | null {
	const writer = event.payload[WRITER_FIELD];
	return writer === "server" || (SURFACES as readonly unknown[]).includes(writer) ? (writer as Writer) : null;
}

/** Whether a writer's CI or runner result may be acted on: the server, an operator surface or a `SUBSTRATE_DATAPLANE_RUNNERS` surface. */
export function trustedRunner(config: SubstrateConfig, writer: Writer | null): boolean {
	if (writer === null) return false;
	return writer === "server" || config.dataplane.runners.has(writer) || operatorSurfaces(config).has(writer);
}
