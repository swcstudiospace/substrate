# Embedding remote verify harness (TEI-Mac W2)

Refs SPE-44278, SPE-44314. Depends on verified W1 (`remote-tei-config`,
`remote-tei-pool`, `remote-tei-faults` on `fix/restore-down-planes`).

Harness: `packages/mcp-server/test/embed-remote.verify.ts` (new file only;
product code, the store lock, and `infra/vps/embed-standby/parity.py` are
untouched). All fixture hostnames/keys are synthetic; nothing in the harness
names a real endpoint or secret.

## How to run

From the repo root:

```sh
bun packages/mcp-server/test/embed-remote.verify.ts
```

Strict typecheck (covers the harness via the root config):

```sh
bunx tsc --noEmit -p tsconfig.json
```

Live parity (S5) only:

```sh
SUBSTRATE_TEI_REMOTE_LIVE=on \
  TEI_URL=http://127.0.0.1:8080 \
  SUBSTRATE_TEI_REMOTE_URL=https://tei-remote.example.com \
  SUBSTRATE_TEI_REMOTE_API_KEY=<token> \
  bun packages/mcp-server/test/embed-remote.verify.ts
```

Without `SUBSTRATE_TEI_REMOTE_LIVE=on` (or without `TEI_URL`), S5 prints
`SKIP` and the run still exits 0. Requesting live but unreachable servers
fails the section with status-only evidence (never URLs or tokens).

## Pass criteria per section

- **S1 config vectors** (`parseRemoteTeiConfig`): unset URL is `disabled`;
  non-https, unparseable URL, and missing/blank key are `refused`;
  loopback `localhost` / `127.0.0.1` / `[::1]` on port `8080` is
  `refused-overlap` while the same hosts on other ports (and non-loopback
  hosts on `8080`) parse ok; trailing slashes trim; `MODEL`/`DIM` pins are
  kept when usable (`DIM` all-digits within 1..8192) and absent otherwise.
  Fail: any vector disagrees.
- **S2 gate matrix** (`resolveEmbedTarget`): gate `on` (any case, padded)
  plus a parsed config routes `remote`; any other gate value, a missing
  gate, or a refused config routes `default`; unknown env keys are ignored.
  Fail: any cell misroutes.
- **S3 pool equivalence**: pool-of-1 and a single `createTeiClient` over the
  same config on scripted fixtures return identical vectors/model/dim,
  identical `/info`, and identical snapshots; pool `size` is 1. Fail-fast:
  missing gate, `size` 0/65, and API key over http throw before any send;
  post-`close` embed is refused without sending; a null config answers
  `not-configured` and sends nothing. Fail: any divergence or missing throw.
- **S4 fault matrix** (`classifyRemoteFault`): transient classes
  (`transport`, `timeout`, `dns`, `connection-refused`, `rate-limited`,
  `server`, `breaker-open`) carry `disposition: transient`, `retryable`,
  `attempts: 4`; terminal classes (`auth`, `input-refused`, `bad-response`,
  `model-mismatch`, `dim-mismatch`, `not-configured`) carry
  `disposition: terminal`, single attempt, no retry; `auth` shares reason
  `unavailable`. Reason beats status, `cause` chains resolve,
  `Retry-After` parses to ms and raises the retry delay within the cap,
  terminal retry delay is 0, `mayCacheWrite` is always false, and
  `describeRemoteFault` names class/reason without values. Fail: any
  misclassification or cache-write permission.
- **S5 live parity** (env-gated): both planes' `/info` name
  `BAAI/bge-small-en-v1.5`; both answer the fixed 6-text corpus; every
  vector has dim 384; minimum pairwise cosine >= 0.999 (same tolerance as
  `parity.py`). Skips cleanly without env; fails on unreachable servers,
  model/dim mismatch, or cosine below tolerance.

## Exit contract

`pass=<n> fail=0 skip=<0|1>` on stdout and exit 0 means green (skip is 1
exactly when S5 skips). Any `FAIL` line plus exit 1 names the section and
check; attach the output when filing a defect against the owning lane
(config/route -> W2_Route, pool/faults -> W1).
