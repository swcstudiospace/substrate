# NATS plane: shadow to enforce

The NATS plane climbs one rung at a time, on evidence, and every rung is one env change in the substrate-mcp unit env followed by a restart. Nothing in the substrate flips a rung by itself. The verdicts come from `natsPromotion` (`packages/mcp-server/src/fabric/nats-promotion.ts`), judged from the probe-backed `nats` status row and a soak count comparison.

The thresholds below are proposals, not measured SLOs.

## Rungs

| Rung | Env | Leave it when |
| --- | --- | --- |
| off | `SUBSTRATE_NATS` unset or `off` | You decide to start a soak. |
| shadow | `SUBSTRATE_NATS=shadow`, `SUBSTRATE_NATS_URL`, `SUBSTRATE_FABRIC_OUTBOX=on` | The verdict is `ready`. |
| enforce | `SUBSTRATE_NATS=enforce` | Only by rollback. |

## Verdicts

| Verdict | Meaning | Step |
| --- | --- | --- |
| `off` | The plane is off. | Set the shadow env to start a soak. |
| `unknown` | No probe has answered yet. | Wait for the first probe. |
| `soaking` | Healthy so far, but the window is under 7 days or carries under 1,000 messages. | Keep soaking. |
| `hold` | A measured miss: the broker accepted a different count than the outbox committed, the probe failed, or the breaker is not closed. | Do not flip. Find the cause, then restart the soak. |
| `ready` | Shadow, probe ok, breaker closed, 7 days and at least 1,000 messages, counts equal. | Set `SUBSTRATE_NATS=enforce` and restart. |
| `enforced` | Enforce, and the status row is ok. | None. |
| `enforced-degraded` | Enforce, and the status row is not ok. | Roll back. |

## Before the flip

1. Read the `nats` and `outbox` rows of the fabric status. Both must be `ok`.
2. Check the outbox lag is under its SLO (docs/fabric-event-backbone.md) and no derived subjects are being shed.
3. Confirm the FABRIC stream template applied without `drift` on connect.
4. Record the window, the two counts and the verdict in `.planning/STATE.md`.

## Rollback

Set `SUBSTRATE_NATS=shadow` (or `off`) in the substrate-mcp unit env and restart the unit. The outbox keeps every unpublished row, so rolling back loses nothing; rows publish again once the plane is back.
