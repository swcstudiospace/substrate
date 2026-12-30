"""Unit tests for the pure parts of iceberg_archive (stdlib only).

Live behaviour (Databend extract, REST-catalog append, JetStream publish)
is proven by the wave's live runs, not here; these tests pin the parts
that must not drift silently: delta computation, event payload shape,
HPUB framing, endpoint parsing, and settings validation.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import iceberg_archive as ia


def row(rid, ts="2026-12-25T00:00:00.000Z"):
    return [rid, ts, "corr", "caller", "tool", "ok", "detail"]


# ---------------- delta ----------------

def test_delta_excludes_archived_and_orders_by_receipt_id():
    source = [row("r3"), row("r1"), row("r2")]
    delta = ia.compute_delta(source, {"r2"})
    assert [r[0] for r in delta] == ["r1", "r3"]


def test_delta_empty_when_all_archived():
    assert ia.compute_delta([row("r1")], {"r1"}) == []


def test_delta_dedupes_source_repeats():
    delta = ia.compute_delta([row("r1"), row("r1")], set())
    assert len(delta) == 1


def test_delta_full_when_nothing_archived():
    delta = ia.compute_delta([row("r2"), row("r1")], set())
    assert [r[0] for r in delta] == ["r1", "r2"]


# ---------------- settings ----------------

FULL_ENV = {
    "S3_ACCESS_KEY_ID": "ak",
    "S3_SECRET_ACCESS_KEY": "sk",
    "DATABEND_USER": "u",
    "DATABEND_PASSWORD": "p",
    "NATS_URL": "nats://127.0.0.1:4222",
}


def test_parse_settings_defaults():
    settings, error = ia.parse_settings(FULL_ENV)
    assert error is None
    assert settings["ICEBERG_TABLE"] == "archive.ledger_receipts"
    assert settings["DATABEND_SOURCE"] == "kanbanos_bridge.continuum_receipts"
    assert settings["DATABEND_CATALOG_TABLE"] == "polaris.archive.ledger_receipts"


def test_parse_settings_missing_names_var_not_value():
    env = dict(FULL_ENV)
    del env["NATS_URL"]
    settings, error = ia.parse_settings(env)
    assert settings is None
    assert error == "missing required env var: NATS_URL"


def test_parse_settings_override():
    env = dict(FULL_ENV, ICEBERG_TABLE="archive.other")
    settings, _ = ia.parse_settings(env)
    assert settings["ICEBERG_TABLE"] == "archive.other"


# ---------------- nats endpoint ----------------

def test_endpoint_token_form():
    ep = ia.nats_endpoint_from_url("nats://tok123@127.0.0.1:4222")
    assert ep == {"host": "127.0.0.1", "port": 4222, "secure": False, "token": "tok123"}


def test_endpoint_user_pass_form():
    ep = ia.nats_endpoint_from_url("nats://user:pass@10.0.0.1")
    assert ep["user"] == "user" and ep["password"] == "pass" and ep["port"] == 4222


def test_endpoint_password_only_form_has_no_empty_user():
    ep = ia.nats_endpoint_from_url("nats://:pass@127.0.0.1:4222")
    assert "user" not in ep and ep["password"] == "pass"


def test_endpoint_rejects_non_nats():
    assert ia.nats_endpoint_from_url("http://127.0.0.1:4222") is None
    assert ia.nats_endpoint_from_url("not a url") is None


# ---------------- hpub framing ----------------

def test_header_block():
    assert ia.build_header_block("k1") == b"NATS/1.0\r\nNats-Msg-Id: k1\r\n\r\n"


def test_hpub_frame_layout():
    payload = b'{"a":1}'
    frame = ia.build_hpub_frame("continuum.iceberg.commit", "_INBOX.x", "dedupe-1", payload)
    header = ia.build_header_block("dedupe-1")
    head, rest = frame.split(b"\r\n", 1)
    assert head == f"HPUB continuum.iceberg.commit _INBOX.x {len(header)} {len(header) + len(payload)}".encode()
    assert rest == header + payload + b"\r\n"


# ---------------- event payloads ----------------

def settings():
    s, _ = ia.parse_settings(FULL_ENV)
    return s


def test_commit_payload_shape_and_dedupe():
    p = ia.commit_event_payload(settings(), 999, 111, 295, 1885, 1885)
    assert p["snapshot_id"] == 999 and p["parent_snapshot_id"] == 111
    assert p["added_records"] == 295 and p["total_records"] == 1885
    assert p["dedupeKey"] == "iceberg-commit-999"
    assert p["ts"].endswith("Z")
    # payloads are JSON-serialisable and carry no credential material
    json.dumps(p)
    assert "pass" not in json.dumps(p).lower()


def test_health_payload_shape():
    p = ia.health_event_payload(settings(), 999, 1885)
    assert p["state"] == "up" and p["delta"] == 0
    assert p["current_snapshot_id"] == 999
    assert p["dedupeKey"].startswith("iceberg-health-999-")


# ---------------- redaction at the archive boundary (FR-09) ----------------

def test_redact_detail_strips_secret_shapes():
    secret = "AKIAIOSFODNN7EXAMPLE"
    out, counts = ia.redact_detail(f"call failed for key {secret} retrying")
    assert secret not in out
    assert counts.get("aws-access-key") == 1


def test_redact_detail_strips_credential_assignment_and_bearer():
    out, counts = ia.redact_detail("password=hunter2secret and Bearer abcdefghijklmnopqrstuvwxyz")
    assert "hunter2secret" not in out
    assert "abcdefghijklmnopqrstuvwxyz" not in out
    assert counts.get("credential-assignment") == 1
    assert counts.get("bearer-token") == 1


def test_redact_detail_leaves_ordinary_text_untouched():
    text = "tool completed ok in 42ms, 3 rows"
    out, counts = ia.redact_detail(text)
    assert out == text
    assert counts == {}


def test_redact_rows_receipt_counts_without_values():
    rows = [row("r1"), row("r2")]
    rows[0][ia.DETAIL_INDEX] = "token: sk-abcdefghijklmnopqrstuvwxyz"
    rows[1][ia.DETAIL_INDEX] = "clean detail"
    out, receipt = ia.redact_rows(rows)
    assert "sk-abcdefghijklmnopqrstuvwxyz" not in out[0][ia.DETAIL_INDEX]
    assert out[1][ia.DETAIL_INDEX] == "clean detail"
    assert receipt["redacted_rows"] == 1
    assert receipt["redactions"] >= 1
    assert "sk-" not in json.dumps(receipt)


def test_remediation_rows_selects_only_rows_redaction_changes():
    clean = row("r1")
    leaked = row("r2")
    leaked[ia.DETAIL_INDEX] = "token=sk-abcdefghijklmnopqrstuv"
    done = row("r3")
    done[ia.DETAIL_INDEX] = "password=[REDACTED]"
    stale, receipt = ia.remediation_rows([clean, leaked, done])
    assert [r[0] for r in stale] == ["r2"]
    assert "sk-" not in stale[0][ia.DETAIL_INDEX]
    assert receipt["redacted_rows"] == 1
    assert ia.remediation_rows([done] + stale) == ([], {"redacted_rows": 0, "redactions": 0, "rules": {}})


# ---------------- retention selection (FR-10) ----------------

import iceberg_retention as ir


def _snap(sid, ts):
    from types import SimpleNamespace
    return SimpleNamespace(snapshot_id=sid, timestamp_ms=ts)


def test_select_expired_keeps_newest_regardless_of_age():
    snaps = [_snap(1, 100), _snap(2, 200), _snap(3, 300)]
    assert ir.select_expired(snaps, set(), older_than_ms=1000, keep_last=1) == [2, 1]


def test_select_expired_respects_cutoff():
    snaps = [_snap(1, 100), _snap(2, 200), _snap(3, 300)]
    assert sorted(ir.select_expired(snaps, set(), older_than_ms=250, keep_last=1)) == [1, 2]
    assert ir.select_expired(snaps, set(), older_than_ms=150, keep_last=1) == [1]
    assert ir.select_expired(snaps, set(), older_than_ms=50, keep_last=1) == []


def test_select_expired_never_expires_ref_heads():
    snaps = [_snap(1, 100), _snap(2, 200), _snap(3, 300)]
    assert ir.select_expired(snaps, {1}, older_than_ms=1000, keep_last=1) == [2]


# ---------------- catalog auth (FR-08, Polaris) ----------------

def test_catalog_props_unauthenticated_by_default():
    settings, _ = ia.parse_settings(dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL=""))
    props = ia.catalog_props(settings)
    assert "credential" not in props
    assert props["uri"] == "http://127.0.0.1:18184"


def test_catalog_props_oauth_when_credential_set():
    env = dict(
        FULL_ENV,
        ICEBERG_REST_URI="http://127.0.0.1:18181/api/catalog",
        ICEBERG_WAREHOUSE="substrate-archive",
        ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret",
        ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive_writer",
    )
    settings, _ = ia.parse_settings(env)
    props = ia.catalog_props(settings)
    assert props["credential"] == "client-id:client-secret"
    assert props["scope"] == "PRINCIPAL_ROLE:archive_writer"
    assert props["header.X-Iceberg-Access-Delegation"] == "none"
    assert props["warehouse"] == "substrate-archive"


def test_catalog_props_whitespace_credential_stays_unauthenticated():
    settings, error = ia.parse_settings(dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL="   "))
    assert error is None
    props = ia.catalog_props(settings)
    assert "credential" not in props
    assert "scope" not in props


def test_parse_settings_requires_narrow_oauth_scope():
    env = dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret")
    for scope in (
        "",
        "PRINCIPAL_ROLE:ALL",
        "PRINCIPAL_ROLE:",
        "archive_writer",
        "PRINCIPAL_ROLE:archive writer",
        "PRINCIPAL_ROLE:archive_writer,ALL",
        'PRINCIPAL_ROLE:archive"writer',
        "PRINCIPAL_ROLE:archive'writer",
    ):
        settings, error = ia.parse_settings(dict(env, ICEBERG_OAUTH_SCOPE=scope))
        assert settings is None
        assert "ICEBERG_OAUTH_SCOPE" in error
        assert "client-secret" not in error


def test_parse_settings_rejects_malformed_credential_without_echoing_it():
    for bad in ("bare-secret-value", ":bare-secret-value", "client-id:"):
        settings, error = ia.parse_settings(dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL=bad))
        assert settings is None
        assert "ICEBERG_OAUTH_CREDENTIAL" in error
        assert "bare-secret-value" not in error


def test_parse_settings_rejects_credential_over_remote_plain_http():
    env = dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret", ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive_writer")
    for uri in ("http://polaris.example:8181/api/catalog", "ftp://127.0.0.1/api/catalog"):
        settings, error = ia.parse_settings(dict(env, ICEBERG_REST_URI=uri))
        assert settings is None
        assert "ICEBERG_REST_URI" in error
        assert "client-secret" not in error
    for uri in ("https://polaris.example/api/catalog", "http://localhost:18181/api/catalog"):
        settings, error = ia.parse_settings(dict(env, ICEBERG_REST_URI=uri))
        assert error is None
        assert settings["ICEBERG_REST_URI"] == uri


def test_scrub_secrets_removes_oauth_client_secret_from_errors():
    settings, _ = ia.parse_settings(
        dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL="client-id:s3cr3t-value", ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive_writer")
    )
    text = ia.scrub_secrets("OAuthError: bad credential client-id:s3cr3t-value", settings)
    assert "s3cr3t-value" not in text
    assert "[REDACTED]" in text


def test_main_scrubs_secrets_from_successful_results(monkeypatch, capsys):
    env = dict(FULL_ENV, ICEBERG_OAUTH_CREDENTIAL="client-id:s3cr3t-value", ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive_writer")
    monkeypatch.setattr(os, "environ", env)
    monkeypatch.setattr(ia, "verify", lambda settings: {"ok": True, "detail": "catalog said client-id:s3cr3t-value"})
    assert ia.main(["verify"]) == 0
    out = capsys.readouterr().out
    assert "s3cr3t-value" not in out
    assert "[REDACTED]" in out


def test_main_scrub_keeps_json_and_nats_address_intact(monkeypatch, capsys):
    env = dict(FULL_ENV, DATABEND_PASSWORD="ok", NATS_URL="nats://archiver:natspw@127.0.0.1:4222")
    monkeypatch.setattr(os, "environ", env)
    detail = "server nats://archiver:natspw@127.0.0.1:4222 said ok to book"
    monkeypatch.setattr(ia, "verify", lambda settings: {"ok": True, "detail": detail})
    assert ia.main(["verify"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out == {"ok": True, "detail": "server nats://archiver:[REDACTED]@127.0.0.1:4222 said [REDACTED] to book"}


# ---------------- retention catalog auth (FR-08 parity, audit F-10) ----------------

RET_ENV = {"S3_ACCESS_KEY_ID": "ak", "S3_SECRET_ACCESS_KEY": "sk"}


def test_retention_catalog_props_unauthenticated_by_default():
    settings, error = ir.parse_settings(dict(RET_ENV))
    assert error is None
    props = ir.catalog_props(settings)
    assert "credential" not in props
    assert props["uri"] == "http://127.0.0.1:18184"


def test_retention_catalog_props_oauth_when_credential_set():
    env = dict(
        RET_ENV,
        ICEBERG_REST_URI="http://127.0.0.1:18181/api/catalog",
        ICEBERG_WAREHOUSE="substrate-archive",
        ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret",
        ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive-operator",
    )
    settings, error = ir.parse_settings(env)
    assert error is None
    props = ir.catalog_props(settings)
    assert props["credential"] == "client-id:client-secret"
    assert props["scope"] == "PRINCIPAL_ROLE:archive-operator"
    assert props["header.X-Iceberg-Access-Delegation"] == "none"
    assert props["warehouse"] == "substrate-archive"


def test_retention_parse_settings_requires_narrow_oauth_scope():
    base = dict(RET_ENV, ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret")
    for scope in ("", "PRINCIPAL_ROLE:ALL", "PRINCIPAL_ROLE:all", "PRINCIPAL_ROLE:All", "PRINCIPAL_ROLE:-", "PRINCIPAL_ROLE:.", "PRINCIPAL_ROLE:", "archive-operator", "PRINCIPAL_ROLE:archive operator"):
        settings, error = ir.parse_settings(dict(base, ICEBERG_OAUTH_SCOPE=scope))
        assert settings is None
        assert "ICEBERG_OAUTH_SCOPE" in error
        assert "client-secret" not in error


def test_retention_parse_settings_rejects_malformed_credential_without_echoing_it():
    for bad in ("bare-secret-value", ":bare-secret-value", "client-id:"):
        settings, error = ir.parse_settings(dict(RET_ENV, ICEBERG_OAUTH_CREDENTIAL=bad))
        assert settings is None
        assert "ICEBERG_OAUTH_CREDENTIAL" in error
        assert "bare-secret-value" not in error


def test_retention_parse_settings_rejects_credential_over_remote_plain_http():
    env = dict(
        RET_ENV,
        ICEBERG_REST_URI="http://example.com:8181/api/catalog",
        ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret",
        ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive-operator",
    )
    settings, error = ir.parse_settings(env)
    assert settings is None
    assert "ICEBERG_REST_URI" in error


def test_retention_parse_settings_accepts_https_remote_and_loopback_uris():
    env = dict(
        RET_ENV,
        ICEBERG_OAUTH_CREDENTIAL="client-id:client-secret",
        ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive-operator",
    )
    for uri in (
        "https://polaris.example/api/catalog",
        "http://localhost:18181/api/catalog",
        "http://LOCALHOST:18181/api/catalog",
        "http://LocalHost:18181/api/catalog",
        "http://[::1]:18181/api/catalog",
        "http://hostname@[::1]:18181/api/catalog",
        "http://127.0.0.1:18181/api/catalog",
    ):
        settings, error = ir.parse_settings(dict(env, ICEBERG_REST_URI=uri))
        assert error is None
        assert settings["ICEBERG_REST_URI"] == uri
    # Fail-closed spellings rejected rather than treated as loopback.
    for uri in (
        "http://localhost@evil.com/api/catalog",
        "http://localhost.:18181/api/catalog",
        "http://127.1:18181/api/catalog",
        "http://0.0.0.0:18181/api/catalog",
    ):
        settings, error = ir.parse_settings(dict(env, ICEBERG_REST_URI=uri))
        assert settings is None
        assert "ICEBERG_REST_URI" in error


def test_retention_parse_settings_accepts_colon_in_secret_and_trims_credential_parts():
    env = dict(
        RET_ENV,
        ICEBERG_OAUTH_CREDENTIAL=" client-id : sec:ret:with:colons ",
        ICEBERG_OAUTH_SCOPE="PRINCIPAL_ROLE:archive-operator",
    )
    settings, error = ir.parse_settings(env)
    assert error is None
    assert settings["ICEBERG_OAUTH_CREDENTIAL"] == "client-id:sec:ret:with:colons"
    assert ir.catalog_props(settings)["credential"] == "client-id:sec:ret:with:colons"


def test_retention_parse_settings_rejects_whitespace_or_control_in_credential_parts():
    for bad in (
        "client id:mark3r-secret",
        "cli\tent:mark3r-secret",
        "client-id:mark3r secret",
        "client-id:mark3r\x01secret",
    ):
        settings, error = ir.parse_settings(dict(RET_ENV, ICEBERG_OAUTH_CREDENTIAL=bad))
        assert settings is None
        assert "ICEBERG_OAUTH_CREDENTIAL" in error
        assert "mark3r" not in error


def test_retention_catalog_props_missing_scope_key_fails_closed():
    base = {
        "ICEBERG_REST_URI": "https://polaris.example/api/catalog",
        "ICEBERG_WAREHOUSE": "substrate-archive",
        "S3_ENDPOINT": "http://127.0.0.1:19000",
        "S3_ACCESS_KEY_ID": "ak",
        "S3_SECRET_ACCESS_KEY": "sk",
        "S3_REGION": "us-east-1",
        "ICEBERG_OAUTH_CREDENTIAL": "client-id:client-secret",
    }
    for settings in (dict(base), dict(base, ICEBERG_OAUTH_SCOPE=""), dict(base, ICEBERG_OAUTH_SCOPE="   "), dict(base, ICEBERG_OAUTH_SCOPE=None)):
        try:
            ir.catalog_props(settings)
        except ValueError as exc:
            assert "ICEBERG_OAUTH_SCOPE" in str(exc)
            assert "client-secret" not in str(exc)
        else:
            raise AssertionError("catalog_props must fail closed when scope is missing or empty")


# ---------------- verify (SUBSTRATE-352: readback through Polaris) ----------------


def test_verify_reads_back_through_polaris_catalog(monkeypatch):
    settings, error = ia.parse_settings(FULL_ENV)
    assert error is None

    class FakeSnapshot:
        snapshot_id = 4242

    class FakeTable:
        def current_snapshot(self):
            return FakeSnapshot()

    calls = []

    def fake_databend_count(settings_arg, table):
        calls.append(table)
        return 7

    monkeypatch.setattr(ia, "load_table", lambda settings_arg: FakeTable())
    monkeypatch.setattr(ia, "table_row_count", lambda table: 7)
    monkeypatch.setattr(ia, "databend_count", fake_databend_count)

    result = ia.verify(settings)
    # The Databend readback leg must address the Polaris catalog attach
    # (polaris.archive.ledger_receipts), never the dropped spike_cat one.
    assert calls == [
        "kanbanos_bridge.continuum_receipts",
        "polaris.archive.ledger_receipts",
    ]
    assert result["ok"] is True
    assert result["catalog_consistent"] is True
    assert result["databend_polaris_count"] == 7
    assert "databend_spike_cat_count" not in result
    assert result["pyiceberg_scan_count"] == 7
    assert result["current_snapshot_id"] == 4242
