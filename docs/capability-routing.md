# Capability-aware routing (F6)

Substrate 40, SPE-51534. The fabric knows what each surface can do and routes work to one that can carry it. Off by default; no Postgres migration; no work-order schema change.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_CAPABILITY_ROUTING` | off | `advisory`: the claim reply names what the claimant lacks and `capability_route` ranks surfaces. `enforce`: a claim by a surface lacking a required capability is refused before it is taken. |
| `SUBSTRATE_CAPABILITY_REGISTRY` | none | JSON object keyed by surface: `{"omp": {"capabilities": ["shell", "browser"], "limits": {"context": 200000}}}`. Tokens are lower-case (`[a-z0-9][a-z0-9._:-]*`, up to 64 characters). A malformed value refuses the boot. |

## Profiles are declared, not reported

A surface cannot grant itself a capability: the registry is the operator's. A surface with no entry is `undeclared`: unknown, never ranked as capable, and under `enforce` lacking every requirement.

## Requirements

A work order names what it needs as `trigger.evidence.requires`, a list of up to 20 capability tokens, set by the emitter on `actions_work_order_open` (the existing `trigger.evidence` object, so no schema change). An order without `requires` is never gated. An order with a malformed one is not gated either, so an emitter typo cannot freeze the queue, but it is never silent: the claim reply carries `capability_advisory` with `capability-requires-invalid`, the server logs it to stderr, and `capability_route` counts it.

## Tools and behaviour

- `capability_route { requires? }`: `eligible` (hold every token), `partial` (fewest missing first, with what is missing) and `undeclared`, plus `claim_checks`: the in-process counts of enforced refusals by surface (`refused`) and of claims a malformed `requires` left ungated (`ungated_malformed`). A claim on an order the queue would refuse anyway (missing, closed, or under a claim younger than the stale window) gets the queue's own error and is not counted. Off answers `capability-routing-disabled`. Read-only, and fail-open in the audit: an unwritable audit file does not refuse it.
- `actions_work_order_claim`: advisory adds `capability_advisory` (`requires`, `missing`, `eligible`) to the claim reply and the claim proceeds. Enforce refuses with `capability-mismatch` (naming the missing tokens and the eligible surfaces) before the claim is taken; refusals are counted by surface in-process and reported by `capability_route`.
