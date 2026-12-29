#!/usr/bin/env bash
# Fetches the SPL Memo programs from Solana devnet for the SOON genesis and checks them against memo.sha256, so genesis only
# ever gets the reviewed bytes: MemoSq4... (loader v2: the account data is the program) and Memo4..., which the v4 Solana CLI
# sends memos to (upgradeable: the program follows a 45-byte header in its ProgramData account).
set -euo pipefail
cd "$(dirname "$0")"
if sha256sum --check --status memo.sha256 2>/dev/null; then exit 0; fi

# fetch ACCOUNT SKIP FILE: the account's data without its first SKIP bytes, kept only if it matches memo.sha256.
fetch() {
  curl --fail --silent --show-error https://api.devnet.solana.com -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["'"$1"'",{"encoding":"base64"}]}' |
    python3 -I -c 'import base64,json,sys; sys.stdout.buffer.write(base64.b64decode(json.load(sys.stdin)["result"]["value"]["data"][0])[int(sys.argv[1]):])' "$2" > "$3.part"
  echo "$(awk -v f="$3" '$2 == f {print $1}' memo.sha256)  $3.part" | sha256sum --check --strict
  chmod 644 "$3.part"
  mv "$3.part" "$3"
}

fetch MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr 0 memo.so
# The ProgramData account of Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH.
fetch HPD8Gxq19uaXy6zDaEGBtkb9NEZwd4jRTnXQ4GM8qe86 45 memo4.so
