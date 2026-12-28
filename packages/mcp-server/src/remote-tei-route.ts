/**
 * Remote embedding-plane route (SPE-44277, SPE-44310).
 *
 * Gate: `SUBSTRATE_TEI_REMOTE` trimmed and lower-cased equals `"on"` AND the
 * parsed remote config is usable (`parsed.ok`) => remote. Otherwise default.
 * The default branch carries no remote state so the caller keeps its existing
 * `teiFromEnv` path. Unknown keys are ignored here; surface validation lives
 * in `parseRemoteTeiConfig`.
 */

import type { RemoteTeiConfig, RemoteTeiResult } from "./remote-tei-config.ts";

export type EmbedTarget =
  | { kind: "remote"; config: RemoteTeiConfig }
  | { kind: "default" };

const REMOTE_GATE_VAR = "SUBSTRATE_TEI_REMOTE";
/** The raw gate: on only when the flag names exactly `on` (case/space-insensitive). */
export function isRemoteTeiGateOn(env: Record<string, string | undefined>): boolean {
	// Exact, not envFlag: this switch enables data egress to a remote endpoint.
	return env[REMOTE_GATE_VAR]?.trim().toLowerCase() === "on";
}

/** Route to the remote plane only when the gate is on and the config parsed. */
export function resolveEmbedTarget(
  env: Record<string, string | undefined>,
  parsed: RemoteTeiResult,
): EmbedTarget {
  if (isRemoteTeiGateOn(env) && parsed.ok) {
    return { kind: "remote", config: parsed.config };
  }
  return { kind: "default" };
}
