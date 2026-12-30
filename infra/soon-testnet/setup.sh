#!/usr/bin/env bash
# One-time set-up of the private SOON testnet. Safe to re-run: existing keys and ledger are kept.
set -euo pipefail
cd "$(dirname "$0")"

AGAVE=anzaxyz/agave@sha256:f8da7a454e2ef0627d23f03572f3cd7707e743feb0a974e0c448404f39f9c039
PYTHON=python@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc
QEMU=/usr/bin/qemu-x86_64
[ -x "$QEMU" ] || { echo "qemu-user is required: $QEMU not found" >&2; exit 1; }

# The Agave tools need AVX2 as well, so they run under the emulated CPU.
agave() {
  docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
    --ulimit nofile=1000000:1000000 --user 65534:65534 \
    -v "$QEMU:/qemu:ro" -v "$PWD/data:/data" -v "$PWD/programs:/programs:ro" \
    --entrypoint /qemu "$AGAVE" -cpu max "$@"
}
in_data() { docker run --rm --network none --user 65534:65534 -v "$PWD/data:/data" --entrypoint sh "$AGAVE" -c "$1"; }
py() { # run a script from scripts/ on the testnet's internal network
  docker run --rm --network soon-testnet_internal --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
    -v "$PWD/scripts:/scripts:ro" -v "$PWD/data:/data" "$PYTHON" python -I "$@"
}

mkdir -p data
docker run --rm --network none -v "$PWD/data:/data" --entrypoint sh "$AGAVE" -c \
  'mkdir -p /data/keys /data/store/keypair /data/l1 && chown 65534:65534 /data /data/keys /data/store /data/store/keypair /data/l1 && chmod 700 /data/keys /data/store/keypair'

for name in identity vote stake faucet; do
  in_data "[ -s /data/keys/$name.json ]" ||
    agave /usr/bin/solana-keygen new --no-bip39-passphrase --silent --outfile "/data/keys/$name.json" >/dev/null 2>&1
  in_data "[ -s /data/keys/$name.json ]" || { echo "could not create the $name key" >&2; exit 1; }
done
# The node looks for these two under its storage path.
in_data 'for k in identity faucet; do [ -s /data/store/keypair/$k.json ] || cp /data/keys/$k.json /data/store/keypair/$k.json; done'

docker compose up -d --wait l1
py /scripts/stub_l1.py http://l1:8545 /data/keys/identity.json

if ! in_data '[ -s /data/rollup.json ]'; then
  if in_data '[ -e /data/store/ledger ]'; then
    echo "data/store/ledger exists without data/rollup.json; move it aside before setting up again" >&2
    exit 1
  fi
  programs/build.sh # rebuilt for every new genesis, so the program always matches the pinned source
  programs/fetch-memo.sh # the SPL Memo programs our anchor memos are sent to
  pda=$(agave /usr/bin/solana find-program-derived-address \
    L1BLockinfo11111111111111111111111111111111 string:l1-block-info | tail -1)
  py /scripts/genesis_accounts.py http://l1:8545 "$pda" /data/store/accounts.yml
  out=$(agave /usr/bin/solana-genesis --ledger /data/store/ledger \
    --bootstrap-validator /data/keys/identity.json /data/keys/vote.json /data/keys/stake.json \
    --faucet-pubkey /data/keys/faucet.json --faucet-lamports 500000000000000 \
    --cluster-type development --hashes-per-tick sleep \
    --primordial-accounts-file /data/store/accounts.yml \
    --bpf-program L1BLockinfo11111111111111111111111111111111 BPFLoader2111111111111111111111111111111111 /programs/l1_block_info.so \
    --bpf-program MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr BPFLoader2111111111111111111111111111111111 /programs/memo.so \
    --bpf-program Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH BPFLoader2111111111111111111111111111111111 /programs/memo4.so \
    --max-genesis-archive-unpacked-size 1073741824 2>&1) || { echo "$out" | tail -15 >&2; exit 1; }
  hash=$(sed -n 's/^Genesis hash: //p' <<<"$out")
  shred=$(sed -n 's/^Shred version: //p' <<<"$out")
  [ -n "$hash" ] && [ -n "$shred" ] || { echo "$out" | tail -15 >&2; exit 1; }
  sed "s/\"genesis_hash\":\"\"/\"genesis_hash\":\"$hash\"/; s/\"shred_version\":0/\"shred_version\":$shred/" rollup.template.json |
    docker run --rm -i --network none --user 65534:65534 -v "$PWD/data:/data" --entrypoint sh "$AGAVE" -c 'cat > /data/rollup.json'
  echo "genesis $hash"
fi

docker compose up -d --wait
docker compose ps
