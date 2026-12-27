#!/usr/bin/env python3
"""Receipts archive pipeline: Databend continuum_receipts -> Iceberg REST catalog.

Resource Uplift programme (goal_83403328b137), Wave 5 (goal_bbb7c8cec18d).
Design record: the programme's .planning/phases/w5-iceberg/W5-RECORD.md.

What this does, per run:
  1. Loads archive.ledger_receipts through the spike REST catalog and reads
     the set of receipt_ids already archived.
  2. Extracts every row of Databend kanbanos_bridge.continuum_receipts
     (the source of truth) ordered by receipt_id.
  3. Redacts the `detail` field of every delta row at the archive boundary
     (FR-09): estate secret shapes never reach the bucket, and the batch's
     redaction receipt rides the snapshot properties and the commit event.
  4. Appends exactly the rows whose receipt_id is not yet archived, as ONE
     new snapshot, through the REST catalog (never around it).
  5. Verifies parity: catalog total == archived-before + appended ==
     source count at extract time.
  6. Emits continuum.iceberg.commit (or continuum.iceberg.health on a
     no-delta run) onto CONTINUUM_MACHINES via a raw-socket JetStream
     publish (HPUB + Nats-Msg-Id dedupe, PUBACK required) — the estate's
     hand-rolled publisher pattern.

Modes: run | verify | health | remediate. Every mode prints one JSON result
object to stdout and exits 0 on success, 1 on failure. Failures change
nothing upstream: the job is a leaf, and the next run re-derives the full
delta, so the pipeline is idempotent and crash-safe with no watermark file.

`remediate` is the one-time FR-09 rewrite of rows archived before
redaction existed: it overwrites every archived row whose detail still
carries a secret shape with its redacted form, expires every snapshot
that predates the rewrite, and deletes the metadata and data files only
those snapshots referenced, so no data file holding unredacted detail
stays in the bucket. A rerun after a completed remediation rewrites
nothing.

Credentials come from the process environment only (the systemd unit
delivers them via EnvironmentFile) and are never printed, logged, or put
in event payloads.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import socket
import sys
import urllib.request
from datetime import datetime, timezone
from urllib.parse import unquote, urlparse

COLUMNS = ["receipt_id", "ts", "correlation_id", "caller", "tool", "outcome", "detail"]
COMMIT_SUBJECT = "continuum.iceberg.commit"
HEALTH_SUBJECT = "continuum.iceberg.health"
SNAPSHOT_PROPERTIES = {
    "archive.pipeline": "substrate-iceberg-archive",
    "archive.source": "kanbanos_bridge.continuum_receipts",
}
CONNECT_TIMEOUT_S = 3.0
ACK_TIMEOUT_S = 5.0


def utc_now_z() -> str:
    """Z-form UTC timestamp, the estate's event convention."""
    now = datetime.now(timezone.utc)
    return now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z"


# --------------------------------------------------------------------------
# Settings (environment only; errors name the variable, never the value)
# --------------------------------------------------------------------------

REQUIRED_ENV = [
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "DATABEND_USER",
    "DATABEND_PASSWORD",
    "NATS_URL",
]

DEFAULTS = {
    "ICEBERG_REST_URI": "http://127.0.0.1:18184",
    "ICEBERG_WAREHOUSE": "s3://warehouse/",
    "ICEBERG_TABLE": "archive.ledger_receipts",
    "S3_ENDPOINT": "http://127.0.0.1:19000",
    "S3_REGION": "us-east-1",
    "DATABEND_URL": "http://127.0.0.1:18000",
    "DATABEND_SOURCE": "kanbanos_bridge.continuum_receipts",
    "DATABEND_CATALOG_TABLE": "spike_cat.archive.ledger_receipts",
    # FR-08: OAuth2 client credential ("<client-id>:<client-secret>") for an
    # authenticated REST catalog (Apache Polaris). Empty keeps the legacy
    # unauthenticated fixture behaviour. When set, ICEBERG_REST_URI must be
    # https:// (plain http:// is accepted only for a loopback host), so the
    # client secret never crosses the network in cleartext.
    "ICEBERG_OAUTH_CREDENTIAL": "",
    # The Polaris scope the OAuth2 token is requested for, as
    # "PRINCIPAL_ROLE:<role>": name the one principal role the archive job
    # needs. Required with ICEBERG_OAUTH_CREDENTIAL; PRINCIPAL_ROLE:ALL is
    # refused so a leaked credential cannot reach every role.
    "ICEBERG_OAUTH_SCOPE": "",
}


SECRET_ENV = ["S3_SECRET_ACCESS_KEY", "DATABEND_PASSWORD", "ICEBERG_OAUTH_CREDENTIAL"]

LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost"}

# Secrets shorter than this are redacted only as standalone tokens; see
# scrub_secrets.
SHORT_SECRET_LEN = 8

# A Polaris principal role name: letters, digits, '_', '-' and '.' only, so
# no comma, quote, space or other separator can widen the OAuth scope.
ROLE_NAME = re.compile(r"[A-Za-z0-9_.-]+")


def parse_settings(env: dict) -> tuple[dict | None, str | None]:
    settings = dict(DEFAULTS)
    for key in DEFAULTS:
        if env.get(key):
            settings[key] = env[key]
    for key in REQUIRED_ENV:
        if not env.get(key):
            return None, f"missing required env var: {key}"
        settings[key] = env[key]
    credential = settings["ICEBERG_OAUTH_CREDENTIAL"].strip()
    settings["ICEBERG_OAUTH_CREDENTIAL"] = credential
    if credential:
        client_id, sep, client_secret = credential.partition(":")
        if not (sep and client_id and client_secret):
            return None, "malformed env var: ICEBERG_OAUTH_CREDENTIAL (expected <client-id>:<client-secret>)"
        uri = urlparse(settings["ICEBERG_REST_URI"])
        if uri.scheme != "https" and not (uri.scheme == "http" and uri.hostname in LOOPBACK_HOSTS):
            return None, "insecure env var: ICEBERG_REST_URI must be https:// when ICEBERG_OAUTH_CREDENTIAL is set"
        scope = settings["ICEBERG_OAUTH_SCOPE"].strip()
        role = scope.partition("PRINCIPAL_ROLE:")[2] if scope.startswith("PRINCIPAL_ROLE:") else ""
        if not ROLE_NAME.fullmatch(role) or role == "ALL":
            return None, "invalid env var: ICEBERG_OAUTH_SCOPE (expected PRINCIPAL_ROLE:<role>, not ALL, when ICEBERG_OAUTH_CREDENTIAL is set)"
        settings["ICEBERG_OAUTH_SCOPE"] = scope
    return settings, None


def scrub_secrets(value, settings: dict):
    """Replace every secret setting value in each string inside value.

    Secrets are the SECRET_ENV values, the OAuth client secret and any
    password or token carried in NATS_URL; the URL itself is not secret.
    value may be a string or a JSON-shaped dict/list; only string values are
    rewritten, never dict keys or other structure. main() applies this to the
    result before serializing, so results, catalog and broker messages and
    exception text all leave the job redacted. A secret shorter than
    SHORT_SECRET_LEN is redacted only where it stands alone, not inside a
    longer run of letters and digits, so a short password such as "ok" does
    not rewrite "book"; longer secrets are redacted wherever they occur.
    Every string value is scrubbed, not only error text, because a secret
    can reach any field (catalog and broker messages are copied into the
    result). The accepted trade-off is over-redaction: a legitimate value
    that equals a short secret, such as a status "ok" when the password is
    "ok", is also printed as "[REDACTED]". That loses output detail but
    never leaks a secret.
    """
    if isinstance(value, dict):
        return {k: scrub_secrets(v, settings) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub_secrets(v, settings) for v in value]
    if not isinstance(value, str):
        return value
    secrets = [settings.get(key, "") for key in SECRET_ENV]
    secrets.append(settings.get("ICEBERG_OAUTH_CREDENTIAL", "").partition(":")[2])
    nats = nats_endpoint_from_url(settings.get("NATS_URL", "")) or {}
    secrets += [nats.get("password", ""), nats.get("token", "")]
    for secret in sorted({s for s in secrets if s}, key=len, reverse=True):
        if len(secret) >= SHORT_SECRET_LEN:
            value = value.replace(secret, "[REDACTED]")
        else:
            value = re.sub(rf"(?<![A-Za-z0-9]){re.escape(secret)}(?![A-Za-z0-9])", "[REDACTED]", value)
    return value


# --------------------------------------------------------------------------
# Databend (HTTP query API, basic auth, paged)
# --------------------------------------------------------------------------

def databend_query(settings: dict, sql: str) -> list[list]:
    auth = base64.b64encode(
        f"{settings['DATABEND_USER']}:{settings['DATABEND_PASSWORD']}".encode()
    ).decode()
    url = settings["DATABEND_URL"].rstrip("/") + "/v1/query/"
    rows: list[list] = []
    payload: dict | None = {"sql": sql}
    while True:
        if payload is not None:
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode(),
                headers={"Content-Type": "application/json", "Authorization": f"Basic {auth}"},
                method="POST",
            )
        else:
            req = urllib.request.Request(
                url, headers={"Authorization": f"Basic {auth}"}, method="GET"
            )
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read())
        if body.get("error"):
            raise RuntimeError(f"databend query failed: {body['error']}")
        rows.extend(body.get("data") or [])
        next_uri = body.get("next_uri")
        if not next_uri:
            return rows
        url = settings["DATABEND_URL"].rstrip("/") + next_uri
        payload = None


def databend_count(settings: dict, table: str) -> int:
    rows = databend_query(settings, f"SELECT count(*) FROM {table}")
    return int(rows[0][0])


# --------------------------------------------------------------------------
# Delta (pure)
# --------------------------------------------------------------------------

def compute_delta(source_rows: list[list], archived_ids: set) -> list[list]:
    """Rows whose receipt_id is not archived, in receipt_id order.

    A receipt_id repeated inside the source itself is appended once
    (the first occurrence wins); the source table's receipt_id is unique
    on record, so this is defence, not expectation.
    """
    seen: set = set()
    delta: list[list] = []
    for row in sorted(source_rows, key=lambda r: r[0]):
        rid = row[0]
        if rid in archived_ids or rid in seen:
            continue
        seen.add(rid)
        delta.append(row)
    return delta


# --------------------------------------------------------------------------
# Redaction at the archive boundary (FR-09)
#
# The `detail` column is free text copied from the source receipts; before
# W7 it reached the archive verbatim (forensic F-3/F-4). The rule set below
# mirrors the estate redactor's high-confidence shapes (packages/mcp-server
# src/redact.ts): PEM/private blocks, provider token prefixes, AWS access
# keys, bearer tokens, and credential-named assignments. A redacted value
# is replaced whole with the marker; the batch receipt counts redactions
# and names the rules that fired, never the values.
# --------------------------------------------------------------------------

REDACTED = "[REDACTED]"
DETAIL_INDEX = COLUMNS.index("detail")

_REDACTION_RULES: list[tuple[str, "re.Pattern[str]", str]] = [
    ("pem-block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----", re.DOTALL), "[REDACTED-PEM]"),
    ("private-tag", re.compile(r"<private>.*?</private>", re.DOTALL | re.IGNORECASE), REDACTED),
    ("aws-access-key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), REDACTED),
    ("provider-token", re.compile(r"\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b"), REDACTED),
    ("bearer-token", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{12,}"), "Bearer " + REDACTED),
    ("credential-assignment", re.compile(r"(?i)\b(password|passwd|secret|token|api[_-]?key|access[_-]?key)\b(\s*[:=]\s*)(?:\"[^\"]*\"|\'[^\']*\'|[^\s,;]+)"), None),
]


def redact_detail(text):
    """Redact one detail string. Returns (redacted_text, {rule: count})."""
    if not text:
        return text, {}
    counts: dict[str, int] = {}
    out = text
    for name, pattern, replacement in _REDACTION_RULES:
        if name == "credential-assignment":
            def _sub(m):
                counts[name] = counts.get(name, 0) + 1
                return f"{m.group(1)}{m.group(2)}{REDACTED}"
            out = pattern.sub(_sub, out)
        else:
            out, n = pattern.subn(replacement, out)
            if n:
                counts[name] = counts.get(name, 0) + n
    return out, counts


def redact_rows(rows: list[list]) -> tuple[list[list], dict]:
    """Apply redact_detail to the detail column of every row.

    Returns (new_rows, receipt) where receipt = {redacted_rows,
    redactions, rules} — counts and rule names only, safe to publish in
    snapshot properties and event payloads.
    """
    out_rows: list[list] = []
    receipt = {"redacted_rows": 0, "redactions": 0, "rules": {}}
    for row in rows:
        new_row = list(row)
        redacted, counts = redact_detail(new_row[DETAIL_INDEX])
        if counts:
            new_row[DETAIL_INDEX] = redacted
            receipt["redacted_rows"] += 1
            receipt["redactions"] += sum(counts.values())
            for rule, n in counts.items():
                receipt["rules"][rule] = receipt["rules"].get(rule, 0) + n
        out_rows.append(new_row)
    return out_rows, receipt


def remediation_rows(rows: list[list]) -> tuple[list[list], dict]:
    """Archived rows whose detail still carries a secret shape, redacted.

    Selects a row only when redaction changes its text (an already redacted
    credential assignment re-matches but rewrites to itself), so a rerun
    after a completed remediation selects nothing.
    """
    stale = [row for row in rows if redact_detail(row[DETAIL_INDEX])[0] != row[DETAIL_INDEX]]
    return redact_rows(stale)


def redaction_properties(receipt: dict) -> dict:
    """Snapshot properties for a redaction receipt (counts and rule names only)."""
    return {
        "archive.redaction.applied": "true",
        "archive.redaction.redacted_rows": str(receipt["redacted_rows"]),
        "archive.redaction.redactions": str(receipt["redactions"]),
        "archive.redaction.rules": ",".join(sorted(receipt["rules"])) or "none",
    }


# --------------------------------------------------------------------------
# Iceberg via the REST catalog (pyiceberg imports are lazy so the pure
# parts of this module — and its tests — need only the stdlib)
# --------------------------------------------------------------------------

def catalog_props(settings: dict) -> dict:
    """The pyiceberg REST catalog properties for these settings.

    With ICEBERG_OAUTH_CREDENTIAL set (FR-08, Apache Polaris), the catalog
    authenticates with the OAuth2 client-credentials grant and declines
    credential vending: the client sends X-Iceberg-Access-Delegation: none,
    so it presents its own scoped S3 credentials (above) instead of asking
    the catalog to mint some. parse_settings has already required an
    https:// ICEBERG_REST_URI (or a loopback http:// one) for that case.
    Without it, the legacy fixture catalog is used unauthenticated, exactly
    as before.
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
        props["credential"] = credential
        props["scope"] = settings["ICEBERG_OAUTH_SCOPE"]
        props["header.X-Iceberg-Access-Delegation"] = "none"
    return props


def load_table(settings: dict):
    from pyiceberg.catalog import load_catalog

    catalog = load_catalog("rest_backend", **catalog_props(settings))
    return catalog.load_table(settings["ICEBERG_TABLE"])


def archived_receipt_ids(table) -> set:
    arrow = table.scan(selected_fields=("receipt_id",)).to_arrow()
    return set(arrow.column("receipt_id").to_pylist())


def table_row_count(table) -> int:
    return table.scan().count()


def build_arrow_table(rows: list[list]):
    import pyarrow as pa

    return pa.table(
        {col: [row[i] for row in rows] for i, col in enumerate(COLUMNS)},
        schema=pa.schema(
            [pa.field("receipt_id", pa.string(), nullable=False)]
            + [pa.field(col, pa.string()) for col in COLUMNS[1:]]
        ),
    )


def snapshot_files(table, snapshot) -> set:
    """Every object a snapshot references: manifest list, manifests, and its
    live data files (entries a snapshot marks deleted are not kept by it)."""
    files = {snapshot.manifest_list}
    for manifest in snapshot.manifests(table.io):
        files.add(manifest.manifest_path)
        for entry in manifest.fetch_manifest_entry(table.io, discard_deleted=True):
            files.add(entry.data_file.file_path)
    return files


# --------------------------------------------------------------------------
# Events: raw-socket JetStream publish (HPUB + dedupe, PUBACK required)
# --------------------------------------------------------------------------

def nats_endpoint_from_url(raw: str) -> dict | None:
    try:
        url = urlparse(raw)
    except ValueError:
        return None
    if url.scheme not in ("nats", "tls", "nats+tls"):
        return None
    if not url.hostname:
        return None
    host = url.hostname  # urlparse strips IPv6 brackets
    port = url.port or 4222
    endpoint: dict = {"host": host, "port": port, "secure": url.scheme != "nats"}
    if url.password:
        if url.username:
            endpoint["user"] = unquote(url.username)
        endpoint["password"] = unquote(url.password)
    elif url.username:
        endpoint["token"] = unquote(url.username)
    return endpoint


def build_header_block(dedupe_key: str) -> bytes:
    return f"NATS/1.0\r\nNats-Msg-Id: {dedupe_key}\r\n\r\n".encode()


def build_hpub_frame(subject: str, reply: str, dedupe_key: str, payload: bytes) -> bytes:
    header_block = build_header_block(dedupe_key)
    total = len(header_block) + len(payload)
    return (
        f"HPUB {subject} {reply} {len(header_block)} {total}\r\n".encode()
        + header_block
        + payload
        + b"\r\n"
    )


def _read_line(sock_file) -> bytes:
    line = sock_file.readline()
    if not line:
        raise RuntimeError("nats connection closed by broker")
    return line.rstrip(b"\r\n")


def publish_jetstream(settings: dict, subject: str, dedupe_key: str, payload_obj: dict) -> dict:
    endpoint = nats_endpoint_from_url(settings["NATS_URL"])
    if endpoint is None:
        raise RuntimeError("NATS_URL does not parse as a nats endpoint")
    if endpoint["secure"]:
        raise RuntimeError("TLS nats endpoints are not supported by this publisher")
    payload = json.dumps(payload_obj).encode()
    inbox = f"_INBOX.w5.{os.getpid()}"
    with socket.create_connection(
        (endpoint["host"], endpoint["port"]), timeout=CONNECT_TIMEOUT_S
    ) as sock:
        sock.settimeout(ACK_TIMEOUT_S)
        f = sock.makefile("rb")
        info_line = _read_line(f)
        if not info_line.startswith(b"INFO "):
            raise RuntimeError("nats broker did not open with INFO")
        connect_opts: dict = {
            "verbose": False,
            "pedantic": False,
            "lang": "python-stdlib",
            "version": "w5-1",
            "name": "substrate-iceberg-archive",
            "headers": True,
            "no_responders": False,
        }
        if "token" in endpoint:
            connect_opts["auth_token"] = endpoint["token"]
        if "user" in endpoint:
            connect_opts["user"] = endpoint["user"]
        if "password" in endpoint:
            connect_opts["pass"] = endpoint["password"]
        sock.sendall(b"CONNECT " + json.dumps(connect_opts).encode() + b"\r\n")
        sock.sendall(b"PING\r\n")
        if _read_line(f) != b"PONG":
            raise RuntimeError("nats broker did not answer PING with PONG")
        sock.sendall(f"SUB {inbox} 1\r\n".encode())
        sock.sendall(build_hpub_frame(subject, inbox, dedupe_key, payload))
        # Read protocol lines until the PUBACK lands on our inbox.
        while True:
            line = _read_line(f)
            if line == b"PING":
                sock.sendall(b"PONG\r\n")
                continue
            if line.startswith(b"MSG "):
                parts = line.split(b" ")
                size = int(parts[-1])
                body = f.read(size)
                f.read(2)  # trailing CRLF
                ack = json.loads(body)
                if ack.get("error"):
                    raise RuntimeError(f"jetstream publish rejected: {ack['error']}")
                if "stream" in ack and "seq" in ack:
                    return {"stream": ack["stream"], "seq": ack["seq"], "duplicate": bool(ack.get("duplicate"))}
                raise RuntimeError("jetstream PUBACK carried no stream/seq")
            if line.startswith(b"-ERR"):
                raise RuntimeError(f"nats broker error: {line.decode(errors='replace')}")


def commit_event_payload(settings: dict, snapshot_id: int, parent_id, added: int, total: int, source_count: int) -> dict:
    return {
        "event": "iceberg.commit",
        "table": settings["ICEBERG_TABLE"],
        "snapshot_id": snapshot_id,
        "parent_snapshot_id": parent_id,
        "added_records": added,
        "total_records": total,
        "source_count": source_count,
        "source": settings["DATABEND_SOURCE"],
        "ts": utc_now_z(),
        "dedupeKey": f"iceberg-commit-{snapshot_id}",
    }


def health_event_payload(settings: dict, snapshot_id, total: int) -> dict:
    return {
        "event": "iceberg.health",
        "state": "up",
        "table": settings["ICEBERG_TABLE"],
        "current_snapshot_id": snapshot_id,
        "total_records": total,
        "delta": 0,
        "ts": utc_now_z(),
        "dedupeKey": f"iceberg-health-{snapshot_id}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M')}",
    }


# --------------------------------------------------------------------------
# Modes
# --------------------------------------------------------------------------

def extract_source(settings: dict) -> list[list]:
    cols = ", ".join(COLUMNS)
    return databend_query(
        settings, f"SELECT {cols} FROM {settings['DATABEND_SOURCE']} ORDER BY receipt_id"
    )


def run(settings: dict) -> dict:
    table = load_table(settings)
    before_snapshot = table.current_snapshot()
    before_id = before_snapshot.snapshot_id if before_snapshot else None
    archived = archived_receipt_ids(table)
    source_rows = extract_source(settings)
    delta = compute_delta(source_rows, archived)

    if not delta:
        total = table_row_count(table)
        payload = health_event_payload(settings, before_id, total)
        ack = publish_jetstream(settings, HEALTH_SUBJECT, payload["dedupeKey"], payload)
        return {
            "ok": True,
            "mode": "run",
            "table": settings["ICEBERG_TABLE"],
            "delta": 0,
            "total_records": total,
            "current_snapshot_id": before_id,
            "event": {"subject": HEALTH_SUBJECT, **ack},
        }

    delta, receipt = redact_rows(delta)
    snapshot_properties = {**SNAPSHOT_PROPERTIES, **redaction_properties(receipt)}
    table.append(build_arrow_table(delta), snapshot_properties=snapshot_properties)
    table.refresh()
    after_snapshot = table.current_snapshot()
    after_id = after_snapshot.snapshot_id if after_snapshot else None
    total = table_row_count(table)
    expected = len(archived) + len(delta)
    if total != expected or total != len(source_rows):
        return {
            "ok": False,
            "mode": "run",
            "error": "parity check failed after append",
            "catalog_total": total,
            "expected_from_delta": expected,
            "source_count_at_extract": len(source_rows),
            "snapshot_id": after_id,
        }
    payload = commit_event_payload(settings, after_id, before_id, len(delta), total, len(source_rows))
    payload["redaction"] = receipt
    ack = publish_jetstream(settings, COMMIT_SUBJECT, payload["dedupeKey"], payload)
    return {
        "ok": True,
        "mode": "run",
        "table": settings["ICEBERG_TABLE"],
        "delta": len(delta),
        "parent_snapshot_id": before_id,
        "snapshot_id": after_id,
        "total_records": total,
        "source_count_at_extract": len(source_rows),
        "event": {"subject": COMMIT_SUBJECT, **ack},
        "redaction": receipt,
    }


def verify(settings: dict) -> dict:
    table = load_table(settings)
    snapshot = table.current_snapshot()
    catalog_count = table_row_count(table)
    source_count = databend_count(settings, settings["DATABEND_SOURCE"])
    databend_readback = databend_count(settings, settings["DATABEND_CATALOG_TABLE"])
    return {
        "ok": databend_readback == catalog_count,
        "mode": "verify",
        "table": settings["ICEBERG_TABLE"],
        "current_snapshot_id": snapshot.snapshot_id if snapshot else None,
        "source_count_now": source_count,
        "databend_spike_cat_count": databend_readback,
        "pyiceberg_scan_count": catalog_count,
        "catalog_consistent": databend_readback == catalog_count,
        "source_ahead_by": source_count - catalog_count,
    }


def health(settings: dict) -> dict:
    table = load_table(settings)
    snapshot = table.current_snapshot()
    total = table_row_count(table)
    payload = health_event_payload(settings, snapshot.snapshot_id if snapshot else None, total)
    ack = publish_jetstream(settings, HEALTH_SUBJECT, payload["dedupeKey"], payload)
    return {
        "ok": True,
        "mode": "health",
        "state": "up",
        "table": settings["ICEBERG_TABLE"],
        "current_snapshot_id": snapshot.snapshot_id if snapshot else None,
        "total_records": total,
        "event": {"subject": HEALTH_SUBJECT, **ack},
    }


def remediate(settings: dict) -> dict:
    table = load_table(settings)
    pinned = sorted(name for name in table.metadata.refs if name != "main")
    if pinned:
        # A branch or tag would keep pre-remediation snapshots (and their
        # unredacted files) reachable; refuse before writing anything.
        return {"ok": False, "mode": "remediate", "error": "refs other than main pin snapshots", "refs": pinned}
    prior = list(table.snapshots())
    before_total = table_row_count(table)
    arrow = table.scan(selected_fields=tuple(COLUMNS)).to_arrow()
    rows = [[record[col] for col in COLUMNS] for record in arrow.to_pylist()]
    stale, receipt = remediation_rows(rows)
    if stale:
        from pyiceberg.expressions import In

        table.overwrite(
            build_arrow_table(stale),
            overwrite_filter=In("receipt_id", {row[0] for row in stale}),
            snapshot_properties={
                **SNAPSHOT_PROPERTIES,
                **redaction_properties(receipt),
                "archive.redaction.remediation": "true",
            },
        )
        table.refresh()
    total = table_row_count(table)
    current = table.current_snapshot()
    if total != before_total:
        return {
            "ok": False,
            "mode": "remediate",
            "error": "row count changed during remediation",
            "total_before": before_total,
            "total_after": total,
            "snapshot_id": current.snapshot_id if current else None,
        }
    expire = [s for s in prior if current is None or s.snapshot_id != current.snapshot_id]
    keep = snapshot_files(table, current) if current else set()
    orphaned = set().union(*(snapshot_files(table, s) for s in expire)) - keep
    if expire:
        table.maintenance.expire_snapshots().by_ids([s.snapshot_id for s in expire]).commit()
        table.refresh()
    for path in sorted(orphaned):
        table.io.delete(path)
    return {
        "ok": True,
        "mode": "remediate",
        "table": settings["ICEBERG_TABLE"],
        "rewritten_rows": len(stale),
        "redaction": receipt,
        "total_records": total,
        "snapshot_id": current.snapshot_id if current else None,
        "expired_snapshots": len(expire),
        "deleted_files": len(orphaned),
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="iceberg_archive")
    parser.add_argument("mode", choices=["run", "verify", "health", "remediate"])
    args = parser.parse_args(argv)
    settings, error = parse_settings(os.environ)
    if settings is None:
        print(json.dumps({"ok": False, "mode": args.mode, "error": error}))
        return 1
    try:
        result = {"run": run, "verify": verify, "health": health, "remediate": remediate}[args.mode](settings)
    except Exception as exc:  # leaf job: structured failure, nothing upstream changes
        result = {"ok": False, "mode": args.mode, "error": f"{type(exc).__name__}: {exc}"}
    print(json.dumps(scrub_secrets(result, settings)))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
