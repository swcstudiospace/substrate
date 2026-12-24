#!/usr/bin/env bash
# Builds the L1 block info program the genesis needs, from soonlabs/kona-soon at a pinned commit.
set -euo pipefail
cd "$(dirname "$0")"
COMMIT=021fde97513129be0295b9105f2766d4d634bc1b
IMAGE=solanafoundation/solana-verifiable-build@sha256:6b4d1fc2302eb7d8cf527fa67d46ffa8425237a23489f440c47cdabaeec3423a
mkdir -p l1-block-info/src
for module in entrypoint error instruction lib pda processor state; do
  file="l1-block-info/src/$module.rs"
  # Always fetched, and moved into place only when complete: a stale or cut-off file is never built.
  curl --fail --silent --show-error --location \
    "https://raw.githubusercontent.com/soonlabs/kona-soon/$COMMIT/crates/programs/l1-block-info-program/src/$module.rs" \
    --output "$file.part"
  mv "$file.part" "$file"
done
docker run --rm --security-opt no-new-privileges -v "$PWD/l1-block-info:/build" -w /build "$IMAGE" \
  sh -c 'cargo build-sbf -- --locked && chmod -R a+rX target/deploy'
install -m 644 l1-block-info/target/deploy/l1_block_info.so l1_block_info.so
sha256sum l1_block_info.so
