#!/usr/bin/env python3
"""Iceberg archive retention: snapshot expiry + policy read-back (FR-10).

Before W7 nothing expired anything on the archive path: snapshot growth
was unbounded and bucket lifecycle was owner-manual. This job is the
scheduled half of the retention policy (the bucket half is the MinIO
lifecycle rules recorded in the README):

  * Policy (defaults, env-overridable):
      ICEBERG_RETENTION_MAX_AGE_DAYS  30   snapshots older than this expire
      ICEBERG_RETENTION_KEEP_LAST     10   newest snapshots always kept
  * Each run loads every table in ICEBERG_RETENTION_TABLES (comma list,
    default archive.ledger_receipts), stamps the policy onto the table
    properties (history.expire.*) when they drift, expires snapshots
    older than the policy through the REST catalog, and prints one JSON
    result with before/after snapshot counts per table.
  * Expiry goes through table.maintenance.expire_snapshots() (pyiceberg
    >= 0.10; the venv pins 0.11.1, which has no Table-level method), so
    the catalog stays the single writer path. Note: pyiceberg expiry is
    a metadata operation — snapshots leave the table history; physical
    deletion of files only an expired snapshot referenced is the engine
    orphan-cleanup leg and is NOT claimed here.

Catalog auth mirrors iceberg_archive.py (FR-08): with
ICEBERG_OAUTH_CREDENTIAL set, the catalog authenticates to Apache Polaris
with the OAuth2 client-credentials grant and declines credential vending;
empty keeps the legacy unauthenticated fixture behaviour. (Before this
parity fix the retention job never read the OAuth settings at all and
failed 401 against Polaris on 2026-12-28 - data-planes audit F-10.)

Modes: run | show. Exit 0 on success, 1 on failure; a leaf job like the
archive writer — failures stall nothing upstream and the next timer run
retries. Credentials come from the environment only and are never printed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

DEFAULTS = {
    "ICEBERG_REST_URI": "http://127.0.0.1:18184",
    "ICEBERG_WAREHOUSE": "s3://warehouse/",
    "S3_ENDPOINT": "http://127.0.0.1:19000",
    "S3_REGION": "us-east-1",
    "ICEBERG_RETENTION_TABLES": "archive.ledger_receipts",
    "ICEBERG_RETENTION_MAX_AGE_DAYS": "30",
    "ICEBERG_RETENTION_KEEP_LAST": "10",
    # FR-08: OAuth2 client credential ("<client-id>:<client-secret>") for an
    # authenticated REST catalog (Apache Polaris). Empty keeps the legacy
    # unauthenticated fixture behaviour. When set, ICEBERG_REST_URI must be
    # https:// (plain http:// is accepted only for a loopback host), so the
    # client secret never crosses the network in cleartext.
    "ICEBERG_OAUTH_CREDENTIAL": "",
    # The Polaris scope the OAuth2 token is requested for, as
    # "PRINCIPAL_ROLE:<role>": name the one principal role the retention
    # job needs. Required with ICEBERG_OAUTH_CREDENTIAL; PRINCIPAL_ROLE:ALL
    # is refused so a leaked credential cannot reach every role.
    "ICEBERG_OAUTH_SCOPE": "",
}
REQUIRED_ENV = ["S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]

LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost"}

# A Polaris principal role name: letters, digits, '_', '-' and '.' only, so
# no comma, quote, space or other separator can widen the OAuth scope; it
# must start and end with a letter/digit, so '-' or '.' alone is not a role.
ROLE_NAME = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?")


def parse_settings(env: dict) -> tuple[dict | None, str | None]:
    settings = dict(DEFAULTS)
    for key in DEFAULTS:
        if env.get(key):
            settings[key] = env[key]
    for key in REQUIRED_ENV:
        if not env.get(key):
            return None, f"missing required env var: {key}"
        settings[key] = env[key]
    try:
        settings["max_age_days"] = int(settings["ICEBERG_RETENTION_MAX_AGE_DAYS"])
        settings["keep_last"] = int(settings["ICEBERG_RETENTION_KEEP_LAST"])
    except ValueError:
        return None, "retention period/keep values must be integers"
    if settings["max_age_days"] < 0 or settings["keep_last"] < 1:
        return None, "retention max age must be >= 0 and keep_last >= 1"
    settings["tables"] = [t.strip() for t in settings["ICEBERG_RETENTION_TABLES"].split(",") if t.strip()]
    credential = settings["ICEBERG_OAUTH_CREDENTIAL"].strip()
    settings["ICEBERG_OAUTH_CREDENTIAL"] = credential
    if credential:
        client_id, sep, client_secret = credential.partition(":")
        client_id, client_secret = client_id.strip(), client_secret.strip()
        if (
            not (sep and client_id and client_secret)
            or any(c.isspace() or not c.isprintable() for c in client_id)
            or any(c.isspace() or not c.isprintable() for c in client_secret)
        ):
            return None, "malformed env var: ICEBERG_OAUTH_CREDENTIAL (expected <client-id>:<client-secret>)"
        settings["ICEBERG_OAUTH_CREDENTIAL"] = f"{client_id}:{client_secret}"
        uri = urlparse(settings["ICEBERG_REST_URI"])
        if uri.scheme != "https" and not (uri.scheme == "http" and (uri.hostname or "").lower() in LOOPBACK_HOSTS):
            return None, "insecure env var: ICEBERG_REST_URI must be https:// when ICEBERG_OAUTH_CREDENTIAL is set"
        scope = settings["ICEBERG_OAUTH_SCOPE"].strip()
        role = scope.partition("PRINCIPAL_ROLE:")[2] if scope.startswith("PRINCIPAL_ROLE:") else ""
        if not ROLE_NAME.fullmatch(role) or role.upper() == "ALL":
            return None, "invalid env var: ICEBERG_OAUTH_SCOPE (expected PRINCIPAL_ROLE:<role>, not ALL, when ICEBERG_OAUTH_CREDENTIAL is set)"
        settings["ICEBERG_OAUTH_SCOPE"] = scope
    return settings, None


def policy_properties(settings: dict) -> dict:
    return {
        "history.expire.max-snapshot-age-ms": str(settings["max_age_days"] * 24 * 3600 * 1000),
        "history.expire.min-snapshots-to-keep": str(settings["keep_last"]),
    }


def catalog_props(settings: dict) -> dict:
    """The pyiceberg REST catalog properties for these settings.

    Mirrors iceberg_archive.py's catalog_props (FR-08): with
    ICEBERG_OAUTH_CREDENTIAL set, the catalog authenticates with the
    OAuth2 client-credentials grant and declines credential vending
    (X-Iceberg-Access-Delegation: none), presenting its own scoped S3
    credentials instead of asking the catalog to mint some. Without it,
    the legacy fixture catalog is used unauthenticated, exactly as before.
    """
    props = {
        "type": "rest",
        "uri": settings["ICEBERG_REST_URI"],
        "warehouse": settings["ICEBERG_WAREHOUSE"],
        "s3.endpoint": settings["S3_ENDPOINT"],
        "s3.access-key-id": settings["S3_ACCESS_KEY_ID"],
        "s3.secret-access-key": settings["S3_SECRET_ACCESS_KEY"],
        "s3.region": settings["S3_REGION"],
        "s3.path-style-access": "true",
    }
    credential = settings.get("ICEBERG_OAUTH_CREDENTIAL", "")
    if credential:
        scope = settings.get("ICEBERG_OAUTH_SCOPE", "")
        if not scope or not scope.strip():
            raise ValueError("ICEBERG_OAUTH_SCOPE is required when ICEBERG_OAUTH_CREDENTIAL is set")
        props["credential"] = credential
        props["scope"] = scope
        props["header.X-Iceberg-Access-Delegation"] = "none"
    return props


def load_catalog(settings: dict):
    from pyiceberg.catalog import load_catalog

    return load_catalog("rest_backend", **catalog_props(settings))


def snapshot_census(table) -> dict:
    snapshots = list(table.snapshots())
    stamps = [s.timestamp_ms for s in snapshots]
    current = table.current_snapshot()
    return {
        "snapshots": len(snapshots),
        "oldest_ms": min(stamps) if stamps else None,
        "newest_ms": max(stamps) if stamps else None,
        "current_snapshot_id": current.snapshot_id if current else None,
    }


def select_expired(snapshots, protected_ids: set, older_than_ms: int, keep_last: int) -> list[int]:
    """Snapshot ids to expire: older than the cutoff, outside the newest
    keep_last, and not a branch/tag head (pyiceberg refuses those)."""
    newest_first = sorted(snapshots, key=lambda s: s.timestamp_ms, reverse=True)
    return [
        s.snapshot_id
        for s in newest_first[keep_last:]
        if s.timestamp_ms < older_than_ms and s.snapshot_id not in protected_ids
    ]


def run(settings: dict) -> dict:
    catalog = load_catalog(settings)
    older_than_ms = int((datetime.now(timezone.utc) - timedelta(days=settings["max_age_days"])).timestamp() * 1000)
    results = []
    for name in settings["tables"]:
        table = catalog.load_table(name)
        before = snapshot_census(table)
        wanted = policy_properties(settings)
        current_props = table.properties
        if any(current_props.get(k) != v for k, v in wanted.items()):
            table.transaction().set_properties(wanted).commit_transaction()
            table.refresh()
        protected = {ref.snapshot_id for ref in table.metadata.refs.values()}
        expired_ids = select_expired(table.snapshots(), protected, older_than_ms, settings["keep_last"])
        if expired_ids:
            table.maintenance.expire_snapshots().by_ids(expired_ids).commit()
            table.refresh()
        after = snapshot_census(table)
        results.append({
            "table": name,
            "policy": wanted,
            "before": before,
            "after": after,
            "expired": before["snapshots"] - after["snapshots"],
        })
    return {"ok": True, "mode": "run", "tables": results}


def show(settings: dict) -> dict:
    catalog = load_catalog(settings)
    results = []
    for name in settings["tables"]:
        table = catalog.load_table(name)
        results.append({"table": name, "properties": {k: table.properties.get(k) for k in policy_properties(settings)}, **snapshot_census(table)})
    return {"ok": True, "mode": "show", "tables": results}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="iceberg_retention")
    parser.add_argument("mode", choices=["run", "show"])
    args = parser.parse_args(argv)
    settings, error = parse_settings(os.environ)
    if settings is None:
        print(json.dumps({"ok": False, "mode": args.mode, "error": error}))
        return 1
    try:
        result = {"run": run, "show": show}[args.mode](settings)
    except Exception as exc:  # leaf job: structured failure
        print(json.dumps({"ok": False, "mode": args.mode, "error": f"{type(exc).__name__}: {exc}"}))
        return 1
    print(json.dumps(result))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
