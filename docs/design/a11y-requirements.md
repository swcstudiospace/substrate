# Accessibility requirements — Agent-Substrate operator pages

Target: WCAG 2.2 AA on every screen in `docs/design/ux-spec.json`
(NFR-A1), 19 screens covering AC-1…AC-31. All ratios below were
measured in this run via `ux_contrast` or `ux_focus_contrast_check`;
none is estimated.

## 1. Text and UI contrast (normal text floor 4.5:1)

| Pair (fg on bg) | Ratio | Tool | Used by |
| --- | --- | --- | --- |
| `#111827` on `#ffffff` (default text) | 17.73 (script) | `scripts/ux_tokens.py` | all screens |
| `#374151` on `#ffffff` (secondary) | 10.30 (script) | `scripts/ux_tokens.py` | all screens |
| `#4b5563` on `#ffffff` (muted) | 7.55 (script) | `scripts/ux_tokens.py` | tables, evidence rows |
| `#1d4ed8` on `#ffffff` (links) | 6.70 | `ux_contrast` | all screens |
| `#ffffff` on `#1d4ed8` (primary button) | 6.70 (script) | `scripts/ux_tokens.py` | action buttons |
| `#ffffff` on `#b91c1c` (danger) | 6.47 | `ux_contrast` | prune / forget actions |
| `#1d4ed8` on `#ffffff` (chart series-1) | 6.70 (script) | `scripts/ux_tokens.py` | F1 history data |
| `#166534` on `#ffffff` (chart series-2) | 7.13 | `ux_contrast` | F2 rollups data |
| `#92400e` on `#ffffff` (chart series-3) | 7.09 | `ux_contrast` | F3 telemetry data |
| `#111827` on `#dbeafe` (text on blue-100) | 14.54 | `ux_contrast` | tinted panels |
| `#4b5563` on `#dbeafe` (muted on blue-100) | 6.19 | `ux_contrast` | tinted panels — **global floor** |
| `#6b7280` on `#ffffff` (strong border, UI) | 4.83 (script) | `scripts/ux_tokens.py` | component borders |
| `#ffffff` on `#b91c1c` (danger) | 6.47 | `ux_contrast` | prune / refuse actions |
| `#ffffff` on `#166534` (success) | 7.13 | `ux_contrast` | success chips |
| `#ffffff` on `#92400e` (warning) | 7.09 | `ux_contrast` | warning chips |
| `#ffffff` on `#111827` (inverse text) | 17.73 | `ux_contrast` | inverse surfaces |
| `#111827` on `#dbeafe` (text on blue-100) | 14.54 | `ux_contrast` | tinted panels |
| `#111827` on `#eff6ff` (text on blue-50) | 16.30 | `ux_contrast` | tinted panels |
| `#374151` on `#dbeafe` (secondary on blue-100) | 8.44 | `ux_contrast` | tinted panels |
| `#4b5563` on `#dbeafe` (muted on blue-100) | 6.19 | `ux_contrast` | tinted panels — **global floor** |
| `#6b7280` on `#ffffff` (strong border, UI) | 4.83 (script) | `scripts/ux_tokens.py` | component borders |

Every specified text pair is ≥ 4.5:1. The published per-screen
`a11y.min_contrast` is each screen's lowest measured pair above.

## 2. Focus indicators (non-text floor 3:1, SC 1.4.11)

- Primary ring `#1a56db`: 6.18 on `#ffffff`, 5.68 on `#eff6ff`,
  5.07 on `#dbeafe` — `ux_focus_contrast_check` pass.
- **Finding F-1 (minor):** `#1a56db` on inverse `#111827` is 2.87:1 —
  fails 3:1. Remediation (specified, measured): inverse surfaces use
  `#93c5fd` — 9.84 on `#111827`, 4.84 on `#1e40af`
  (`ux_focus_contrast_check` pass). No screen ships the primary ring
  on an inverse surface.

## 3. Target size (SC 2.5.8, 24×24 px minimum)

`ux_target_size_check`: primary/danger buttons 44×44, icon button
32×32, evidence link 44×24, search input 320×44 — all meet the
minimum, 0 failing, compliant true. Spec minimum target is 44 px
height on primary actions (touch margin), never below 24 px.

## 4. Motion

`ux_motion_duration_check` (max 300 ms): panel-fade 150, drawer-slide
200, chart-morph 300 — all within bound, all with reduced-motion
variants, compliant true.

## 5. Structure (NFR-A1, A08 audit)

- One `<h1>` per page; heading levels never skip (h1→h2→h3).
- Every image has alt text; decorative images `alt=""`. Status is
  never colour-only: chips pair colour with a text label (brief
  omitted-line names dropped sections in words; reconcile names the
  first mismatching key).
- Keyboard: focus order is document order (each spec lists it);
  disabled Done action (DoD gate) stays focusable with a named reason.
- Language: response lang set; tracker/ledger UTF-8 round-trip
## 6. Tokens and scales

- Shape: W3C design-tokens (`$value`/`$type`); `scripts/ux_tokens.py`
  (python) status ok, 47 tokens, 27 colours; bun twin status ok,
  0 findings. Foreground palette all ≥ 4.5:1 against
  `color.background.primary`, including the new chart series tokens.
- Names: kebab-case dot-paths under roots
  color/space/font/breakpoint/motion; depth ≤ 4
  (`ux_token_name_check`: 47 checked, conforming true).
- Blue ramp 50→900 strictly monotonic light→dark, luminance
  0.9148→0.0514 (`ux_scale_monotonic_check`).
- Spacing multiples of 4 px (`ux_spacing_scale_check` on_scale true).
- Breakpoints base 0, sm 640, md 768, lg 1024, xl 1280
  (`ux_breakpoint_order_check` valid, starts_at_zero).
- Chart data is always paired with a data table (text equivalent);
  series colour is never the sole encoding of any value.
## 7. Open items for A08 (baseline, not defects)

- Verify headings/alt text on the rendered operator pages (NFR-A1)
  once A06 implements against `docs/design/ux-spec.json`.
- The `undefined` Grafana dashboard theme is out of this spec's
  scope: dashboards render in Grafana's theme; panel text there must
  still meet 4.5:1 — flag for A08 to measure in Grafana if it holds
  operator text ops.
- `ux_token_semver_impact` was called with the wrong field names
  (`before`/`after` instead of `old`/`new`) and returned
  INVALID_INPUT; the 1.0.0→1.1.0 bump rests on the additive-only
  token diff (3 chart tokens added, 0 removed/changed) observed by
  reading `design/tokens.json`, not on that tool.
