/**
 * The greptime recall mode + XFD-76 promotion gate, in a leaf module with no
 * imports: `config.ts` loads it at boot, so it must not pull the recall stack
 * (`greptime-recall.ts` -> `anda/wiring.ts` -> ...) into config's init path.
 * `greptime-recall.ts` re-exports these names for its existing callers.
 */

/** XFD-76 (Phase 136): the greptime leg's modes. `enforce` is the promotion past shadow/on and is gated below. */
export type GreptimeRecallMode = "off" | "on" | "enforce";

/** Parse `SUBSTRATE_RECALL_GREPTIME`: `enforce` promotes, `on` enables (shadow), anything else is off — today's behaviour preserved. */
export function parseGreptimeRecallMode(raw: string | undefined): GreptimeRecallMode {
	const value = raw?.trim().toLowerCase();
	return value === "enforce" ? "enforce" : value === "on" ? "on" : "off";
}

/** A soak-evidence row id shape: `MF7-SOAK-<YYYY-MM-DD>-<sha256hex>`. Format only — matching the shape proves nothing was recorded. */
const EVIDENCE_ROW_RE = /^MF7-SOAK-\d{4}-\d{2}-\d{2}-[0-9a-fA-F]{64}$/;

/**
 * The soak evidence rows actually recorded for this promotion. Empty today:
 * the Phase 136 SUMMARY records that no live shadow-soak window has run yet
 * (operator step), so there is no recorded row to boot `enforce` on. An
 * operator records a real row here — in a code change reviewed with the soak
 * record — once the window has run; a well-formed but unrecorded id (any
 * fabricated 64-hex) never satisfies the gate.
 */
export const RECORDED_GREPTIME_SOAK_ROWS: readonly string[] = [];

/** The evidence row in `SUBSTRATE_RECALL_GREPTIME_EVIDENCE` when its format is valid, or null when absent/malformed. Format only, not a recorded-row check. */
export function greptimeEvidenceRow(raw: string | undefined): string | null {
	const value = raw?.trim();
	if (value === undefined || !EVIDENCE_ROW_RE.test(value)) return null;
	// Normalize the sha256 hex to lowercase so an uppercase operator-recorded row matches the recorded registry.
	return `${value.slice(0, -64)}${value.slice(-64).toLowerCase()}`;
}

/**
 * XFD-76 promotion gate, mirroring the MF7 closure pattern: `enforce` may boot
 * only with a recorded evidence row — one present in `recordedRows` (the
 * recorded registry by default), not merely shaped like one. Without one it
 * refuses by name — the error names `SUBSTRATE_RECALL_GREPTIME` (and the
 * evidence variable that satisfies it). `off`/`on` never refuse here.
 */
/**
 * The effective mode for a deployment: `enforce` without a recorded evidence
 * row downgrades to `off` instead of refusing to boot. This preserves the
 * pre-XFD-76 anything-else-is-off tolerance — a deployment carrying
 * `SUBSTRATE_RECALL_GREPTIME=enforce` booted (with the leg off) before, and
 * must not fail `loadConfig` now merely because no soak row is recorded yet.
 * Only an explicitly recorded row promotes the leg to `enforce`.
 */
export function resolveGreptimeRecallMode(
	raw: string | undefined,
	evidenceRaw: string | undefined,
	recordedRows: readonly string[] = RECORDED_GREPTIME_SOAK_ROWS,
): GreptimeRecallMode {
	const mode = parseGreptimeRecallMode(raw);
	if (mode !== "enforce") return mode;
	const row = greptimeEvidenceRow(evidenceRaw);
	return row !== null && recordedRows.some((recorded) => greptimeEvidenceRow(recorded) === row) ? "enforce" : "off";
}

export function assertGreptimeEnforceAllowed(
	mode: GreptimeRecallMode,
	evidenceRaw: string | undefined,
	recordedRows: readonly string[] = RECORDED_GREPTIME_SOAK_ROWS,
): void {
	if (mode !== "enforce") return;
	const row = greptimeEvidenceRow(evidenceRaw);
	if (row !== null && recordedRows.some((recorded) => greptimeEvidenceRow(recorded) === row)) return;
	throw new Error(
		"SUBSTRATE_RECALL_GREPTIME=enforce refused: no recorded shadow-soak evidence row (set SUBSTRATE_RECALL_GREPTIME_EVIDENCE to a row recorded in RECORDED_GREPTIME_SOAK_ROWS from the soak record, or set SUBSTRATE_RECALL_GREPTIME=on)",
	);
}
