<!-- openwiki:v1 {"module":"packages/mcp-server/src/graph-model","sourcesHash":"fd2badf7910b91299bb2334bc410e4e2bcfe220cc6516a843751d09eebc6751e","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/graph-model/canonical.ts","packages/mcp-server/src/graph-model/diff.ts","packages/mcp-server/src/graph-model/index.ts","packages/mcp-server/src/graph-model/query.ts","packages/mcp-server/src/graph-model/types.ts","packages/mcp-server/src/graph-model/validate.ts"]} -->
# packages/mcp-server/src/graph-model

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides a typed graph document model with content-derived ids, canonical serialization, layered validation, read-only queries, and diffing.

## Interface

`packages/mcp-server/src/graph-model/index.ts` re-exports the public surface from the other four files. From `packages/mcp-server/src/graph-model/canonical.ts`: `compareText`, `normalizeText`, `canonicalJson`, `base32Encode`, `sha256Hex`, `deriveId`, `deriveEdgeId`, `compareNodes`, `compareEdges`, `canonicalizeGraph`, `serializeGraph`, `withoutMeta`, `contentHash`, `sealNode`, `makeNode`, `makeEdge`, `makeGraph`, `splitRationaleSteps`, `fromUltrathinkGraph`, `GRAPH_MODEL_PRODUCER`, and types `IdKind`, `IdSpec`, `NodeSpec`, `EdgeSpec`, `GraphSpec`. From `packages/mcp-server/src/graph-model/diff.ts`: `diff` and types `Change`, `Delta`, `GraphDiff`. From `packages/mcp-server/src/graph-model/query.ts`: `getNode`, `neighbors`, `descendants`, `ancestors`, `subgraph`, `findCycle`, `topoOrder`, `selectedPath`, and types `EdgeDirection`, `Subgraph`. From `packages/mcp-server/src/graph-model/validate.ts`: `validateGraph`, `loadGraph`, `GraphValidationError`, `ContractVersionError`, and types `GraphErrorCode`, `GraphErrorLayer`, `GraphValidation`. From `packages/mcp-server/src/graph-model/types.ts`: contract constants, kind sets, limits, payload/node/edge/document types, and Ultrathink input types. Internally, `validate.ts` calls `canonicalizeGraph`, `sealNode`, and `findCycle`; `diff.ts` and `query.ts` call the canonical comparators and serializers.

## Contracts

`canonicalJson` sorts object keys with `compareText` (UTF-16 code-unit order) at every depth, keeps array order, omits object properties whose value is `undefined`, and throws `TypeError` for non-finite numbers, functions, symbols, bigints, `undefined` array elements/holes, and non-plain objects; it throws `RangeError` past 64 nesting levels. `normalizeText` applies NFC, converts `\r\n`/`\r` to `\n`, and trims edge whitespace; `makeNode` stores the normalized payload. `deriveId` returns `<​kind>:<​16 lower-case base32 chars>` from the first 10 bytes of SHA-256 over `canonicalJson({kind, payload, scope[, localKey]})` with strings normalized; `deriveEdgeId` hashes only `{src, dst}`. `serializeGraph` includes `meta` and `producer`; `contentHash` hashes contract, version, and nodes/edges stripped of `meta`, excluding `producer` and `graphId`. `makeGraph` canonicalizes order but does not validate. `fromUltrathinkGraph` throws `RangeError` on a duplicate Ultrathink node id or a dependency on a missing node. `validateGraph` runs document, version, limits, schema, integrity, then structure checks, stopping after the first failing layer, capping listed errors at `maxErrors` plus a `too_many_errors` marker, and on success returns a rebuilt document containing only contract-defined fields, with `version` set to `GRAPH_CONTRACT_VERSION`, in canonical order. It checks id shape (`<​kind>:` plus 16 base32 chars) but does not re-derive ids. `loadGraph` checks the UTF-8 byte limit before `JSON.parse` and returns `invalid_json` on parse failure. Query functions return empty results for unknown ids; duplicate ids in an unvalidated document resolve to the last occurrence in `Map` construction, in both query indexing and `diff`.

## Connections

`canonical.ts` depends only on `node:crypto` (`createHash`) and `types.ts`. `diff.ts` depends on `canonical.ts` and `types.ts`. `query.ts` depends on `canonical.ts` comparators and on `HIERARCHY_EDGE_KINDS`, `ORDERED_EDGE_KINDS`, `ORDERING_EDGE_KINDS` from `types.ts`. `validate.ts` depends on `canonical.ts`, `query.ts` (`findCycle`), and `types.ts`, and uses the global `Buffer` in `loadGraph`. No other imports appear in the given source.

## Review notes

Check any change to `normalizeText`, `normalizeValue`, `deriveId`, key sorting, node/edge comparators, or `contentHash` inputs, since each silently changes ids, byte output, or hashes for existing documents. Check that `meta`, `producer`, and `graphId` stay out of `contentHash` and id derivation, and that new payload fields are added to `NODE_PAYLOAD_FIELDS` in `types.ts` or validation will drop them. Verify edge `order` remains required only for `next`/`child` and `score` read only for `child`, and that `depends_on` stays reversed in `orient`/`precedence`. Check query changes against the `WeakMap` index in `query.ts`, which is built once per document object, so in-place mutation is not reflected. Confirm limit checks still run before the walks they bound, and that error paths keep `path`, `code`, `layer`, and `related` populated.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/planning/documents.ts`
- `packages/mcp-server/src/planes/relations-graph.ts`

## Files

- `packages/mcp-server/src/graph-model/canonical.ts`
- `packages/mcp-server/src/graph-model/diff.ts`
- `packages/mcp-server/src/graph-model/index.ts`
- `packages/mcp-server/src/graph-model/query.ts`
- `packages/mcp-server/src/graph-model/types.ts`
- `packages/mcp-server/src/graph-model/validate.ts`
