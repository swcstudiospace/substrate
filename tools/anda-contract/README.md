# anda-contract

The Anda Brain / Cognitive Nexus **wire contract**, mirrored as Rust types
(`src/lib.rs`) and generated into the TypeScript declarations the Memory
Fabric builds against:

```
packages/mcp-server/src/planes/anda-types.generated.ts
```

The Rust types are the single source for those declarations. They model the
JSON-RPC `POST /kip` envelope (`execute_kip`), the Brain memory-interface
intents (`observe`, `recall`, `revise`, `feedback`, `forget`) with their
idempotent receipts, Nexus health, and the sleep scopes (`daydream`,
`quick`, `full`) with their settlement report. Field names stay snake_case —
that is the JSON shape on the wire, and the generated file holds wire types,
not domain types; the fabric maps them at its boundary.

This crate is standalone (its own workspace root) and is never linked into
the runtime. It exists so the Rust↔TypeScript boundary is one generated
file with one regeneration command, instead of hand-kept parallel types.

## Pins

| Pin | Value |
|---|---|
| `ldclabs/anda-brain` | `75a71f902c957b1831aa115a2a7349ba3867fb79` |
| `ldclabs/anda-db` | `27d4e16bc13471380c9ac9d7a1a35c40920c486f` |
| Rust toolchain | `1.98.1` (`rust-toolchain.toml`) |
| `ts-rs` | `12.0.1` (exact, via `Cargo.lock`) |
| `serde` | `1.0.229` (exact, via `Cargo.lock`) |

Upstream pins verified 2026-12-07. `Cargo.lock` is checked in: the versions
above are what every regeneration resolves until deliberately bumped.
Bumping an upstream pin means re-checking every type in `src/lib.rs`
against the new source, regenerating, and reviewing the diff.

## Regenerate

```bash
cargo test --manifest-path tools/anda-contract/Cargo.toml export_bindings
```

Run from the repository root. The `export_bindings` test writes every
declaration, in a fixed order, to the one generated file. Output is
byte-identical for identical inputs, so regeneration on an unchanged crate
produces no diff.

## Stale-bindings detection

```bash
cargo test --manifest-path tools/anda-contract/Cargo.toml export_bindings
git diff --exit-code -- packages/mcp-server/src/planes/anda-types.generated.ts
```

A non-zero exit means the checked-in declarations no longer match
`src/lib.rs` — either the Rust types changed without regenerating, or the
generated file was hand-edited (never do that; change `src/lib.rs` and
regenerate).

## Missing toolchain: fail fast, no stub

Generation requires `cargo` with the `1.98.1` toolchain
(`rust-toolchain.toml`; rustup selects it automatically inside this
directory). If `cargo` is absent, generation cannot run — there is no
fallback generator and no checked-in stub to fall back to. This does not
affect the runtime: the generated `.ts` is checked in, so builds never need
`cargo`. A host without a configured Nexus is handled at runtime by the
fabric refusing Nexus calls with a typed `not-configured` result; the
absence of a Rust toolchain only blocks *changing this contract* on that
host.
