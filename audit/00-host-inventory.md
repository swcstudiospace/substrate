# Host inventory (Wave 1, n1) — read-only, redacted — 2026-11-23T08:34:59Z

_Assumption (blocking q1, recommended default): read-only audit only — no installs, starts, stops, refactors, or external creates. Q2-Q4 defaults: Linear authoritative; Hindsight/LightRAG discovered from host._

| Item | Evidence on this VPS |
|---|---|
| Host | hostname `vps`; Ubuntu 24.04.4 LTS; Kernel 6.8.0-149-generic; KVM VM (QEMU); `id` root; date 2026-11-23T08:34:59Z |
| Service manager | systemd, PID 1 `systemd`; `substrate-mcp.service` active since 2026-11-17, PID 2426499 |
| Container runtime | Docker Engine 29.6.2 (client/server agree); prod+test substrate stacks under Docker |
| Orchestrator | `substrate-mcp` bun `127.0.0.1:7410`; `/healthz` 200; `/brief` works |
| Loopback ports (from `ss`) | Dragonfly 26379, Greptime 24000/24001, Timescale 25432, TEI 8080, Hindsight 8888/8889, LightRAG 9621, test twins 5432/14000/16379/55434, MCP 7410 |
| Versions (direct) | Dragonfly `v2.1-1bfc6b18e`; Greptime `1.1.4` commit 16e9abe; Timescale ext `2.32.0`; Hindsight image `0.9.1`; LightRAG image `v1.5.7` (probe below); TEI image present |
| Evidence ladder | INSTALLED=image/binary/unit; RUNNING=observed process/container; HEALTHY=probe pass; INTEROPERABLE=loaded-client/round-trip, never config-only |
| Secrets | Redacted to host:port |
