# Builds and runs the proof tool without installing anything on the host.
#   docker build -t ledger-root-proof .
# Compile needs no SIMD; prove and verify need AVX2, so on an older x86 CPU run them as
#   qemu-x86_64 -cpu max ledger-root-proof prove ...
FROM rust:1-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libopenmpi-dev openmpi-bin clang libclang-dev cmake pkg-config qemu-user
WORKDIR /src
COPY rust-toolchain.toml ./
RUN rustup show
COPY . .
RUN cargo build --release --locked && install -m 755 target/release/ledger-root-proof /usr/local/bin/
