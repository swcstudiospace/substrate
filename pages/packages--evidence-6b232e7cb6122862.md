<!-- openwiki:v1 {"module":"packages/evidence","sourcesHash":"66dfa8f5c6896d6e83a3f7e8dcd4a760f08ccb7f0c87a1d908658327faa470e6","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/evidence/src/explorer.ts","packages/evidence/src/html.ts","packages/evidence/src/index.ts","packages/evidence/src/live-receipts.ts","packages/evidence/src/realm-join.ts","packages/evidence/src/report.ts"]} -->
# packages/evidence

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package assembles per-graph evidence bundles in JSON and HTML form, and provides anchor-link, cross-anchor, and live-receipt checks around those bundles.

## Interface

- `packages/evidence/src/index.ts` re-exports from `packages/evidence/src/report.ts`: types `AnchorEvidence`, `AnchorState`, `AuditAttribution`, `ChainEvidence`, `ChainState`, `EvidenceBundle`, `EvidenceInput`, `EvidenceUsage`, `TeachableEvidence`, and functions `buildEvidence`, `chainStateOf`, `usageForGraph`; from `packages/evidence/src/explorer.ts`: `devnetExplorerTxUrl`; from `packages/evidence/src/html.ts`: `escapeHtml`, `renderEvidenceHtml`.
- `packages/evidence/src/explorer.ts`: `devnetExplorerTxUrl(signature: string): string` builds a URL from the signature alone.
- `packages/evidence/src/html.ts`: `renderEvidenceHtml(bundle: EvidenceBundle): string` returns a complete HTML document string; `escapeHtml(value: unknown): string` stringifies and escapes its input.
- `packages/evidence/src/realm-join.ts` exports `verifyRealmJoin(input: RealmJoinInput): RealmJoinResult` and types `RealmRootHex`, `RealmJoinStatus`, `RealmSessionAnchor`, `RealmSubstrateHour`, `RealmJoinInput`, `RealmSessionEvidence`, `RealmJoinResult`; it is not re-exported from `packages/evidence/src/index.ts` in the given source.
- `packages/evidence/src/live-receipts.ts` exports `LIVE_PROOFS`, `validateLiveReceipt(receipt: LiveReceipt): string[]`, `receiptJson(receipt: LiveReceipt): string`, and types `LiveProofId`, `LiveProofSpec`, `LiveReceipt`; likewise not re-exported from `packages/evidence/src/index.ts`.
- Internal call sites shown: `buildEvidence` calls `verifyRealmJoin`, `usageForGraph`, and `auditStats`; `renderEvidenceHtml` calls `chainStateOf` and `escapeHtml`. No caller outside this package is shown in the given sources.

## Contracts

- `devnetExplorerTxUrl` always returns `[link removed]` plus `encodeURIComponent(signature)` plus `?cluster=devnet`; the cluster is not parameterised.
- `escapeHtml` replaces `&` first, then `<​`, `>`, `"`, `'`. In `renderEvidenceHtml`, text fields such as graph id, tool names, reasons, ids, and the embedded `JSON.stringify(bundle, null, 2)` block pass through it; numeric fields including `slo.samples`, `anchor.event_count`, audit totals, `chain.records`, and usage figures are interpolated directly.
- `renderEvidenceHtml` distinguishes absent from empty: `bundle.anchors === undefined` or `bundle.teachables === undefined` yields an “unavailable” row via `unavailableRow`, while a present empty array yields a “none listed” row. Denials are `bundle.audit.records` filtered to `decision === "denied"` and sliced to the last 25; the Denials and Notes sections are omitted entirely when their row/markup strings are empty.
- `chainRow` derives its pill from `chainStateOf(chain)`, not from `ok` alone: `verified` → intact, `broken` → broken, `not-configured` and `unverifiable` → unknown with distinct wording. `chainStateOf` prefers an explicit `state`, else maps `ok === true` to `verified`, `ok === false` to `broken`, otherwise `unverifiable`.
- `buildEvidence` always sets `schema: "substrate.evidence/v0"` and `stub: true`, defaults `generated` to the current time as ISO text, defaults `anchors` and `teachables` to `[]`, defaults `attribution` to `"exact"`, and always computes `realm` by calling `verifyRealmJoin` with `input.realm?.sessions ?? []`. For `mcp_audit` it sets `state` to `"verified"` when `verdict.ok` is truthy and `"broken"` otherwise, carries `reason` only on the non-ok branch, and includes `brokenAt` only when `verdict.brokenAt >= 0`. `slo_summary` counts `slos` by exact status strings. `usageForGraph` returns `null` when there is no snapshot, when neither counter is found, or when input, output, and cost all sum to 0.
- `verifyRealmJoin` returns a verdict object on the paths shown rather than throwing for malformed input, in this order: empty `realm` → `not-applicable`; any Realm root, or any non-null Substrate root, not matching `/^[0-9a-f]{64}$/` → `malformed-root`; session-id set mismatch against `sandboxSessionIds` (falling back to the Realm session list) or a `session.graph_id` not equal to `input.graph_id` → `identity-mismatch`; unparseable or non-positive windows, or a window overlapping no Substrate hour → `window-non-overlap`; an overlapping hour with `root === null`, or merged half-open hour coverage not fully covering a Realm window → `gap`; only after all checks pass → `consistent`. Touching hours (`end === start`) merge as continuous.
- `validateLiveReceipt` returns reason strings, empty only for a passing receipt. An unknown `proofId` returns immediately with one reason. Otherwise it accumulates failures: `artifact` or `verifier` not exactly equal to the `LIVE_PROOFS` spec, either digest not 64 lowercase hex, `verifierExit !== 0`, non-positive timestamps, or `completedAtMs <​= startedAtMs`. `receiptJson` stringifies the receipt with its sorted keys as the replacer array.

## Connections

- `packages/evidence/src/report.ts` depends on `@​substrate/audit` (`AuditRecord`, `AuditStats`, `ChainVerdict`, `auditStats`), on `@​substrate/observability` (`MetricSnapshot`, `SloResult`, `METRIC`, `findCounter`, `sumCounter`), and on `verifyRealmJoin` from `packages/evidence/src/realm-join.ts`.
- `packages/evidence/src/html.ts` depends on types and `chainStateOf` from `packages/evidence/src/report.ts` and on `SloResult` from `@​substrate/observability`; `transactionCell` links to an `explorer_url` already present on the bundle rather than building one.
- `packages/evidence/src/realm-join.ts` imports only the `AnchorEvidence` type from `packages/evidence/src/report.ts` and uses `Date.parse` for window bounds; `packages/evidence/src/explorer.ts` and `packages/evidence/src/live-receipts.ts` have no imports in the given sources.

## Review notes

- Check any new interpolated field in `renderEvidenceHtml` for an `escapeHtml` call, and any new numeric interpolation for whether its type guarantees a number.
- Preserve the absent-versus-empty distinction for `anchors` and `teachables`, and the `state`-over-`ok` precedence in `chainStateOf` and `chainRow`; collapsing either changes what older bundles render as.
- In `verifyRealmJoin`, keep the check ordering (malformed, identity, overlap, gap) and the fallback when `sandboxSessionIds` is absent or `null`; reordering changes which failure is named first.
- In `buildEvidence`, watch the `mcp_audit` state mapping for an `ok: null` verdict and the conditional spread of `brokenAt`/`reason`, since those fields drive the HTML detail text.
- In `validateLiveReceipt`, exact string equality against `LIVE_PROOFS` means renaming an artifact or verifier in the registry invalidates previously valid receipts; check registry edits against that.

<!-- openwiki:generated -->

## Files

- `packages/evidence/src/explorer.ts`
- `packages/evidence/src/html.ts`
- `packages/evidence/src/index.ts`
- `packages/evidence/src/live-receipts.ts`
- `packages/evidence/src/realm-join.ts`
- `packages/evidence/src/report.ts`
