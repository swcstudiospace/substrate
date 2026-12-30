// CF-LEDGER-11: the Poseidon Merkle root over one period's leaves (SHA-256 event hashes, as two 128-bit halves).
// Unused slots are zero and `count` is public. The SHA-256 root of the same leaves is a public input the proof is
// bound to; the server computes both roots from the same leaves and compares them.
pragma circom 2.1.6;

include "poseidon.circom";
include "bitify.circom";
include "comparators.circom";

template PeriodRoot(depth) {
    var size = 1 << depth;

    signal input shaHi;
    signal input shaLo;
    signal input count;
    signal input leafHi[size];
    signal input leafLo[size];
    signal output root;

    // 1 <= count <= size
    component range = Num2Bits(depth + 1);
    range.in <== count - 1;
    component atMost = LessThan(depth + 1);
    atMost.in[0] <== count - 1;
    atMost.in[1] <== size;
    atMost.out === 1;

    component used[size];
    component leaves[size];
    signal nodes[2 * size - 1];
    for (var i = 0; i < size; i++) {
        used[i] = LessThan(depth + 1);
        used[i].in[0] <== i;
        used[i].in[1] <== count;
        (1 - used[i].out) * leafHi[i] === 0;
        (1 - used[i].out) * leafLo[i] === 0;

        leaves[i] = Poseidon(2);
        leaves[i].inputs[0] <== leafHi[i];
        leaves[i].inputs[1] <== leafLo[i];
        nodes[size - 1 + i] <== leaves[i].out;
    }

    component parents[size - 1];
    for (var i = size - 2; i >= 0; i--) {
        parents[i] = Poseidon(2);
        parents[i].inputs[0] <== nodes[2 * i + 1];
        parents[i].inputs[1] <== nodes[2 * i + 2];
        nodes[i] <== parents[i].out;
    }
    root <== nodes[0];

    // Ties the SHA-256 root into the constraint system so a proof holds for this value only.
    signal boundHi <== shaHi * shaHi;
    signal boundLo <== shaLo * shaLo;
}

// Public signals, in order: root, shaHi, shaLo, count. Depth 10 takes 1024 leaves.
component main {public [shaHi, shaLo, count]} = PeriodRoot(10);
