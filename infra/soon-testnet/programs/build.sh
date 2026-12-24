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
    --output "$file.part"
  mv "$file.part" "$file" # only a finished download replaces a good file
done
sha256sum --check --strict l1-block-info.sha256

# Two steps, so that no crate's build code ever has a network: downloading runs no crate code, and the
# build then runs offline. Neither container has a writable host path: the program comes back on stdout.
registry=$(docker volume create)
trap 'docker volume rm --force "$registry" >/dev/null' EXIT
in_image() { # run a step on a private copy of the sources
  docker run --rm --cap-drop ALL --security-opt no-new-privileges \
    -v "$PWD/l1-block-info:/src:ro" -v "$registry:/usr/local/cargo/registry" "$@"
}
copy='cp -r /src/Cargo.toml /src/Cargo.lock /src/src /build/ && cd /build'
in_image "$IMAGE" sh -ec "$copy && cargo fetch --locked >&2"
rm -f l1_block_info.so
in_image --network none "$IMAGE" sh -ec "$copy && cargo build-sbf --offline -- --locked >&2 && cat target/deploy/l1_block_info.so" \
  > l1_block_info.so.part
echo "$PROGRAM_SHA256  l1_block_info.so.part" | sha256sum --check --strict
chmod 644 l1_block_info.so.part
mv l1_block_info.so.part l1_block_info.so
