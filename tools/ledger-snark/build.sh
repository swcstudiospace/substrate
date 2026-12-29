#!/usr/bin/env bash
# Builds one circuit version's proving artefacts into $SUBSTRATE_SNARK_DIR/<version>.
#   usage: build.sh <circuit-version> <powers-of-tau.ptau>
# Needs: circom (CIRCOM), snarkjs (SUBSTRATE_SNARK_SNARKJS), a circomlib checkout (CIRCOMLIB) and a
# powers-of-tau file prepared for phase 2, of at least 2^19 constraints (the circuit has 505,640 with --O2).
set -euo pipefail

version=${1:?circuit version}
ptau=${2:?powers-of-tau file}
circomlib=${CIRCOMLIB:?path to circomlib}
out=${SUBSTRATE_SNARK_DIR:?artefact directory}/$version
circom=${CIRCOM:-circom}
snarkjs=${SUBSTRATE_SNARK_SNARKJS:-snarkjs}
here=$(cd "$(dirname "$0")" && pwd)

if [[ -e $out ]]; then
	echo "circuit version $version is already built; choose a new version" >&2
	exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

"$circom" "$here/circuit/period_root.circom" --r1cs --wasm --O2 -l "$circomlib/circuits" -o "$work"
cp "$work/period_root_js/period_root.wasm" "$out/period_root.wasm"
"$snarkjs" groth16 setup "$work/period_root.r1cs" "$ptau" "$work/initial.zkey"
"$snarkjs" zkey contribute "$work/initial.zkey" "$out/final.zkey" --name=operator -e="$(head -c 64 /dev/urandom | od -An -tx1 | tr -d ' \n')"
"$snarkjs" zkey export verificationkey "$out/final.zkey" "$out/verification_key.json"
printf '{"depth":10}\n' >"$out/circuit.json"
