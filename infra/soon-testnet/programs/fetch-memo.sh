#!/usr/bin/env bash
# Fetches the SPL Memo program (MemoSq4..., loader v2, so the account data is the program itself) from Solana devnet for the
# SOON genesis, and checks it against memo.sha256, so genesis only ever gets the reviewed bytes.
set -euo pipefail
cd "$(dirname "$0")"
if sha256sum --check --status memo.sha256 2>/dev/null; then exit 0; fi

curl --fail --silent --show-error https://api.devnet.solana.com -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",{"encoding":"base64"}]}' |
  python3 -I -c 'import base64,json,sys; sys.stdout.buffer.write(base64.b64decode(json.load(sys.stdin)["result"]["value"]["data"][0]))' > memo.so.part
echo "$(cut -d' ' -f1 memo.sha256)  memo.so.part" | sha256sum --check --strict
chmod 644 memo.so.part
mv memo.so.part memo.so
