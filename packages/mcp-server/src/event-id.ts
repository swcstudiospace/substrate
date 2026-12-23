/**
 * Deterministic event ids (Substrate "Guaranteeing the telling" G4): the switch.
 *
 * `SUBSTRATE_EVENT_ID=deterministic` makes `normalizeEvent` derive each event's id from the event (see `deriveEventId` in `event.ts`) instead of drawing
 * one at random. Anything else, or unset, keeps the random `evt_` ids exactly as before.
 */
export function eventIdDeterministicFromEnv(raw: string | undefined): boolean {
	return (raw?.trim().toLowerCase() ?? "") === "deterministic";
}
