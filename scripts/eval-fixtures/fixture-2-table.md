# Docs plane wiring

| Component | Host | Role |
| LightRAG | Railway | primary docs backend |
| TEI | substrate-prod-tei | bge-small embeddings |
| Hindsight | VPS Postgres | brief recall only |
| GreptimeDB | standby | demoted per ADR-0012 |
