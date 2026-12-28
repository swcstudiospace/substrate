#!/usr/bin/env python3
"""Parity check: standby embeddings vs primary TEI (cosine >= 0.999).

Sends a 15-string fixture set (empty, long, technical, ascii-odd, plain) to
both the primary TEI and the standby, compares vectors by cosine similarity,
and writes a markdown report. Embeddings are computed live by both servers —
no cached vectors, no network beyond the two local endpoints.

The empty fixture is special: the primary TEI rejects an empty string with
400 (verified live). If the standby rejects it the same way, that fixture is
recorded as a compatible rejection (vacuously equal); any mismatch in
acceptance behaviour fails the check.

Exit 0: minimum cosine over comparable fixtures >= 0.999 and no behaviour
mismatch. Exit 1: below tolerance, a behaviour mismatch, a server unreachable,
or a dim other than 384. Report is written either way.

Run:
    python3 infra/vps/embed-standby/parity.py \
        [--primary http://127.0.0.1:8080] [--standby http://127.0.0.1:18080] \
        [--report docs/embedding-standby-parity.md] \
        [--model BAAI/bge-small-en-v1.5]
"""

from __future__ import annotations

import argparse
import json
import math
import urllib.error
import urllib.request

DIM = 384
TOLERANCE = 0.999

FIXTURES: list[tuple[str, str]] = [
    ("empty", ""),
    ("plain-short", "the quick brown fox"),
    ("plain", "substrate embedding standby parity fixture sentence"),
    ("ascii-odd", "Café naïve — résumé, piñata… Æsop; 12345 symbols !@#$%^&*()"),
    ("technical", "SLSA provenance attestation Sigstore Rekor cosign SBOM CycloneDX SPDX"),
    ("technical-ids", "ghcr.io/huggingface/text-embeddings-inference:1.5.0-cpu sha256:da9a9ce"),
    ("url-like", "http://127.0.0.1:8080/v1/embeddings?model=BAAI/bge-small-en-v1.5&batch=32"),
    ("code-like", "def embed(texts): return [normalize(v) for v in model.embed(texts)]"),
    ("whitespace", "  padded   spaces\tand\ttabs\nwith newlines  "),
    ("single-char", "a"),
    ("numbers", "0123456789 3.14159 1e10 0xDEADBEEF"),
    ("repeated", "standby standby standby standby"),
    (
        "long",
        "The standby server keeps a cold copy of the embedding model for rapid "
        "failover. When the primary TEI instance stops answering on its health "
        "endpoint, the operator flips TEI_URL to the standby, restarts the "
        "substrate MCP server, and runs a recall spot-check to confirm that "
        "hybrid retrieval still returns sensible neighbours. " * 12,
    ),
    (
        "long-technical",
        "maximum client batch size thirty-two, max batch requests eight, "
        "max concurrent requests five hundred twelve, memory peak four hundred "
        "ninety-four thousand seven hundred eighty-four thousand bytes, ceiling "
        "640 MiB memory with 1280 MiB swap, soak pending. " * 6,
    ),
    ("mixed-case", "BAAI bge SMALL en V1.5 OnNx QuAntIzEd FaStEmBeD"),
]


def post_embeddings(base: str, model: str, text: str) -> tuple[int, list[float] | None]:
    """POST one text to base/v1/embeddings; return (status, vector|None)."""
    body = json.dumps({"input": [text], "model": model}).encode("utf-8")
    request = urllib.request.Request(  # noqa: S310 - operator-supplied --primary/--standby endpoint
        f"{base.rstrip('/')}/v1/embeddings",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310 - operator-supplied --primary/--standby endpoint
            payload = json.loads(response.read().decode("utf-8"))
            return response.status, payload["data"][0]["embedding"]
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except (urllib.error.URLError, TimeoutError):
        return 0, None


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def main() -> int:
    parser = argparse.ArgumentParser(description="Embedding standby vs TEI cosine parity.")
    parser.add_argument("--primary", default="http://127.0.0.1:8080")
    parser.add_argument("--standby", default="http://127.0.0.1:18080")
    parser.add_argument("--report", default="docs/embedding-standby-parity.md")
    parser.add_argument("--model", default="BAAI/bge-small-en-v1.5")
    args = parser.parse_args()

    rows: list[dict] = []
    failures: list[str] = []
    compared = 0
    min_cosine: float | None = None

    for name, text in FIXTURES:
        p_status, p_vec = post_embeddings(args.primary, args.model, text)
        s_status, s_vec = post_embeddings(args.standby, args.model, text)
        row: dict = {
            "name": name,
            "chars": len(text),
            "primary_status": p_status,
            "standby_status": s_status,
            "primary_dim": len(p_vec) if p_vec else None,
            "standby_dim": len(s_vec) if s_vec else None,
            "cosine": None,
            "verdict": "fail",
        }
        if p_status == 0 or s_status == 0:
            row["verdict"] = "unreachable"
            failures.append(f"{name}: endpoint unreachable (primary={p_status}, standby={s_status})")
        elif p_vec is None and s_vec is None:
            row["verdict"] = "both-reject"
        elif p_vec is None or s_vec is None:
            failures.append(
                f"{name}: acceptance mismatch "
                f"(primary={'ok' if p_vec else p_status}, standby={'ok' if s_vec else s_status})"
            )
        elif len(p_vec) != DIM or len(s_vec) != DIM:
            row["verdict"] = "dim-mismatch"
            failures.append(f"{name}: dim mismatch (primary {len(p_vec)}, standby {len(s_vec)})")
        else:
            score = cosine(p_vec, s_vec)
            row["cosine"] = score
            row["verdict"] = "ok" if score >= TOLERANCE else "below-tolerance"
            compared += 1
            if min_cosine is None or score < min_cosine:
                min_cosine = score
            if score < TOLERANCE:
                failures.append(f"{name}: cosine {score:.6f} < {TOLERANCE}")
        rows.append(row)

    passed = not failures and compared > 0 and (min_cosine or 0.0) >= TOLERANCE

    lines = [
        "# Embedding standby parity report",
        "",
        f"- primary: `{args.primary}`",
        f"- standby: `{args.standby}`",
        f"- model: `{args.model}` (dim {DIM})",
        f"- tolerance: cosine >= {TOLERANCE}",
        f"- verdict: **{'PASS' if passed else 'FAIL'}**",
        f"- comparable fixtures: {compared}/{len(FIXTURES)}; min cosine: "
        f"{f'{min_cosine:.6f}' if min_cosine is not None else 'n/a'}",
        "",
        "| fixture | chars | primary | standby | cosine | verdict |",
        "|---|---|---|---|---|---|",
    ]
    for row in rows:
        cos = f"{row['cosine']:.6f}" if row["cosine"] is not None else "—"
        lines.append(
            f"| {row['name']} | {row['chars']} | {row['primary_status']} "
            f"(dim {row['primary_dim']}) | {row['standby_status']} (dim {row['standby_dim']}) "
            f"| {cos} | {row['verdict']} |"
        )
    lines += ["", "## Failures"]
    lines += [f"- {f}" for f in failures] if failures else ["- none"]
    lines += ["", f"Generated by `parity.py` against live servers. Exit {'0' if passed else '1'}.", ""]
    with open(args.report, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines))
    print(f"parity {'PASS' if passed else 'FAIL'}: min_cosine={min_cosine} compared={compared} report={args.report}")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
