#!/usr/bin/env bash
# Builds the L1 block info program the genesis needs, from soonlabs/kona-soon at a pinned commit.
# The sources and the built program are both checked against hashes kept here, so genesis only ever
# gets the reviewed bytes.
set -euo pipefail
cd "$(dirname "$0")"
COMMIT=021fde97513129be0295b9105f2766d4d634bc1b
IMAGE=solanafoundation/solana-verifiable-build@sha256:6b4d1fc2302eb7d8cf527fa67d46ffa8425237a23489f440c47cdabaeec3423a
PROGRAM_SHA256=a49bbec4e03156a8694cd5bc24283c3329054560d02b81533e38ffef0d987449

mkdir -p l1-block-info/src
for module in entrypoint error instruction lib pda processor state; do
  file="l1-block-info/src/$module.rs"
  curl --fail --silent --show-error --location \
    "https://raw.githubusercontent.com/soonlabs/kona-soon/$COMMIT/crates/programs/l1-block-info-program/src/$module.rs" \
    --output "$file"
done
sha256sum --check --strict l1-block-info.sha256

# Build scripts run in the container, so it gets the sources read-only and no writable path on the host:
# the program comes back on standard output.
rm -f l1_block_info.so
docker run --rm --cap-drop ALL --security-opt no-new-privileges -v "$PWD/l1-block-info:/src:ro" "$IMAGE" sh -ec '
  cp -r /src/Cargo.toml /src/Cargo.lock /src/src /build/
  cd /build
  cargo build-sbf -- --locked >&2
  cat target/deploy/l1_block_info.so' > l1_block_info.so.part
echo "$PROGRAM_SHA256  l1_block_info.so.part" | sha256sum --check --strict
chmod 644 l1_block_info.so.part
mv l1_block_info.so.part l1_block_info.so
