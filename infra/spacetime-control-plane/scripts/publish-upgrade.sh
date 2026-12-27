#!/usr/bin/env bash
# Upgrade publish of this module over a live database, staged through a scratch database first.
#
#   scripts/publish-upgrade.sh <live-db> <scratch-db> [--server <server>] [-- <publish args>]
#
# <scratch-db> must already run the module version that is live (the same `spacetime describe --json` output as
# <live-db>) and hold at least one cp_seam_request row. Both databases' cp_seam_request tables are read and must have
# the pre-ref column layout (checked, not assumed). The script publishes this module over the scratch database,
# checks that every seam row survived and reads ref, seeds the owner there with bootstrap_owner, and only then
# publishes over <live-db> with the same arguments and seeds the live owner the same way. It fails unless each
# database ends with the logged-in (publishing) identity as its owner, so a wrong or missing BOOTSTRAP_OWNER stops it
# at the scratch database, and the upgrade is not complete until the live owner is verified.
# A host that refuses the migration stops the script at the scratch publish, before the live database is touched.
# Rerun after a failed live owner step: once the live cp_seam_request already ends in ref (the live publish went
# through), the script publishes nothing and only seeds and verifies the live owner, so a rerun finishes the job.
# Nothing here deletes data: --delete-data (and -c) is refused wherever it appears.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() { echo "usage: $0 <live-db> <scratch-db> [--server <server>] [-- <publish args>]" >&2; exit 2; }
[ $# -ge 2 ] || usage
live=$1 scratch=$2
shift 2
server=maincloud
if [ "${1:-}" = --server ]; then
  [ $# -ge 2 ] || usage
  server=$2
  shift 2
fi
if [ $# -gt 0 ]; then
  [ "$1" = -- ] || usage
  shift
fi
# The ${a[@]+...} form keeps an empty array legal under set -u on bash older than 4.4 (macOS bash 3.2).
publish_args=("$@")
for arg in ${publish_args[@]+"${publish_args[@]}"}; do
  case $arg in
    --delete-data* | --clear-database* | -c* | -[!-]*c*)
      echo "refusing $arg: an upgrade publish keeps the live rows" >&2
      exit 2
      ;;
  esac
done
[ "$live" != "$scratch" ] || { echo "the scratch database must not be the live one" >&2; exit 2; }
command -v python3 >/dev/null || { echo "python3 is required to compare the describe outputs; nothing published" >&2; exit 2; }
# The publishing identity: the one bootstrap_owner must admit, and the one the presence mirror runs as.
# Maximal hex runs, kept only at exactly 64 digits: BSD grep does not reliably support \b, so no word boundary.
me=$(spacetime login show | grep -oiE '[0-9a-f]{64,}' | awk 'length($0) == 64' | head -n1 | tr 'A-F' 'a-f')
[ -n "$me" ] || { echo "no identity in \`spacetime login show\`; run \`spacetime login\` first" >&2; exit 2; }

seam_rows() {
  spacetime sql "$1" 'SELECT request_id, kind, payload, state, attempts, last_error, created_at FROM cp_seam_request' \
    --server "$server" | sort
}

# Canonicalise before comparing: the host returns schema elements in no stable order, so a raw
# diff of two describe outputs can differ on identical modules. Only unordered collections are sorted, matched by
# exact key: the sections Types, Tables, Reducers, Procedures, Views, Schedules, LifeCycleReducers and
# RowLevelSecurity, the table fields indexes, constraints and sequences, and the lists held by Typespace and
# ExplicitNames. Every other array keeps its order: product-type elements and sum-type variants define the BSATN
# layout. Typespace.types is indexed by type ref, so every integer type ref (a "Ref" type, a type definition's
# "ty", a table's "product_type_ref") is first replaced by the scoped name the Types section gives that ref, or by
# the referenced type itself when no name does; each typespace entry is tagged the same way, and only then sorted.
# A ref under any other key stays an index and fails the comparison rather than passing it. A scoped name given to
# two refs, a ref outside the typespace, an unnamed recursive type or a missing Typespace section exits non-zero.
canon() {
  spacetime describe --json "$1" --server "$server" | python3 -c '
import json, sys
doc = json.load(sys.stdin)
sections = doc.get("sections") if isinstance(doc, dict) else None
typespace = next((s["Typespace"] for s in sections or () if isinstance(s, dict) and "Typespace" in s), None)
if not isinstance(typespace, dict) or not isinstance(typespace.get("types"), list):
    sys.exit("describe output has no Typespace section")
types = typespace["types"]
def scoped(sn):
    if isinstance(sn, dict):
        return [list(sn.get("scope") or []), sn.get("source_name")]
    return [[], sn]
names, owner = {}, {}
for s in sections:
    for d in s.get("Types") or () if isinstance(s, dict) else ():
        ref, full = d.get("ty"), scoped(d.get("source_name"))
        if not isinstance(ref, int) or not 0 <= ref < len(types):
            sys.exit(f"type {full} names no typespace entry")
        if owner.setdefault(json.dumps(full), ref) != ref:
            sys.exit(f"type name {full} names two typespace entries")
        names.setdefault(ref, []).append(full)
REF_KEYS = {"Ref", "ty", "product_type_ref"}
anon = {}
def ref_name(i):
    if not 0 <= i < len(types):
        sys.exit(f"type ref {i} is outside the typespace")
    if i in names:
        return {"ty_name": sorted(names[i], key=json.dumps)}
    if i not in anon:
        anon[i] = None
        anon[i] = {"ty_anon": remap(types[i])}
    elif anon[i] is None:
        sys.exit(f"type ref {i} is recursive and has no name")
    return anon[i]
def remap(node):
    if isinstance(node, dict):
        return {k: ref_name(v) if k in REF_KEYS and type(v) is int else remap(v) for k, v in node.items()}
    if isinstance(node, list):
        return [remap(x) for x in node]
    return node
out = remap(doc)
for s in out["sections"]:
    if isinstance(s, dict) and "Typespace" in s:
        s["Typespace"]["types"] = [{"ref": ref_name(i), "type": remap(t)} for i, t in enumerate(types)]
UNORDERED = {"Types", "Tables", "Reducers", "Procedures", "Views", "Schedules", "LifeCycleReducers",
             "RowLevelSecurity", "indexes", "constraints", "sequences"}
UNORDERED_IN = {"Typespace", "ExplicitNames"}
def canon(v, path=()):
    if isinstance(v, dict):
        return {k: canon(x, path + (k,)) for k, x in v.items()}
    if isinstance(v, list):
        items = [canon(x, path + ("[]",)) for x in v]
        if path and (path[-1] in UNORDERED or (len(path) > 1 and path[-2] in UNORDERED_IN)):
            items.sort(key=lambda x: json.dumps(x, sort_keys=True))
        return items
    return v
print(json.dumps(canon(out), sort_keys=True))
'
}
# The value of a single-row COUNT query: the data line under the table's dashed separator. Reading it there rather
# than scanning the output for a digit keeps a header, notice or error line that carries one from counting.
count_rows() {
  spacetime sql "$1" "$2" --server "$server" |
    awk 'below { gsub(/[[:space:]]/, ""); print; exit } /^[[:space:]]*-+[[:space:]]*$/ { below = 1 }'
}
# The column names of a table, in row order: the header line above the first dashed (+-joined) separator. The
# `spacetime sql` table layout is not a stable contract, so the parse fails closed: it prints nothing and fails unless
# the header splits on | into as many plain column names as the separator has +-joined segments.
seam_columns() {
  spacetime sql "$1" 'SELECT * FROM cp_seam_request' --server "$server" |
    awk 'found { next }
         /^[-+[:space:]]+$/ && /-/ {
           found = 1
           sep = $0; gsub(/[[:space:]]/, "", sep)
           head = prev; gsub(/[[:space:]]/, "", head)
           n = split(head, names, "|")
           if (n == 0 || n != split(sep, dashes, "+")) next
           for (i = 1; i <= n; i++) if (names[i] !~ /^[A-Za-z_][A-Za-z0-9_]*$/) next
           gsub(/\|/, " ", head); print head; ok = 1; next
         }
         { prev = $0 }
         END { exit !ok }'
}
# Seed the owner with bootstrap_owner if the database has none, then require the publishing identity to be it.
ensure_owner() {
  local owners mine
  owners=$(count_rows "$1" 'SELECT COUNT(*) AS n FROM cp_operator WHERE is_owner = true')
  [[ $owners =~ ^[0-9]+$ ]] || { echo "could not count the owners of $1" >&2; exit 1; }
  [ "$owners" -gt 0 ] || spacetime call "$1" bootstrap_owner --server "$server"
  mine=$(count_rows "$1" "SELECT COUNT(*) AS n FROM cp_operator WHERE is_owner = true AND identity = 0x$me")
  [ "$mine" = 1 ] || { echo "the owner of $1 is not the publishing identity $me" >&2; exit 1; }
}
pre_ref='request_id kind payload state attempts last_error created_at updated_at'
# Recovery: a live table that already ends in ref means an earlier run published over it and stopped at the live
# owner step. Nothing is published again; only the live owner is seeded and checked.
live_columns=$(seam_columns "$live") || { echo "could not read the cp_seam_request columns of $live; nothing published" >&2; exit 1; }
if [ "$live_columns" = "$pre_ref ref" ]; then
  ensure_owner "$live"
  echo "$live already has the ref column; publish skipped, owner verified" >&2
  exit 0
fi
# Each describe is checked on its own: two failed describes would both canonicalise to nothing and compare equal.
live_schema=$(canon "$live") && [ -n "$live_schema" ] ||
  { echo "could not describe $live; nothing published" >&2; exit 1; }
scratch_schema=$(canon "$scratch") && [ -n "$scratch_schema" ] ||
  { echo "could not describe $scratch; nothing published" >&2; exit 1; }
if [ "$live_schema" != "$scratch_schema" ]; then
  echo "$scratch does not run the module that $live runs; nothing published" >&2
  exit 1
fi
before=$(seam_rows "$scratch")
count=$(count_rows "$scratch" 'SELECT COUNT(*) AS n FROM cp_seam_request')
[[ $count =~ ^[0-9]+$ ]] && [ "$count" -gt 0 ] ||
  { echo "$scratch holds no cp_seam_request row to carry; nothing published" >&2; exit 1; }
# This module appends ref after the pre-ref columns, which is an automatic migration only from that exact layout.
# The repository has carried module sources with ref declared mid-row, so the layout is checked here rather than
# assumed, on the live table itself as well as on the scratch copy, before anything is published.
for db in "$live" "$scratch"; do
  columns=$(seam_columns "$db") || { echo "could not read the cp_seam_request columns of $db; nothing published" >&2; exit 1; }
  [ "$columns" = "$pre_ref" ] || {
    echo "the cp_seam_request columns of $db are '$columns', not the pre-ref '$pre_ref'; nothing published" >&2
    exit 1
  }
done

spacetime publish "$scratch" --server "$server" ${publish_args[@]+"${publish_args[@]}"}
if [ "$(seam_rows "$scratch")" != "$before" ]; then
  echo "the publish over $scratch changed its cp_seam_request rows; $live not published" >&2
  exit 1
fi
spacetime sql "$scratch" 'SELECT ref FROM cp_seam_request' --server "$server" >/dev/null
ensure_owner "$scratch"

spacetime publish "$live" --server "$server" ${publish_args[@]+"${publish_args[@]}"}
ensure_owner "$live"
