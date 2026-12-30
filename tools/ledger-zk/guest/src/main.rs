//! SP1 guest: the RFC 6962 Merkle root of an hour's event hashes, as `packages/ledger/src/merkle.ts` computes it.
//!
//! Private input: `count * 32` leaf bytes. Public values: `root[32] || count u64 LE`.
#![no_main]
sp1_zkvm::entrypoint!(main);

use sha2::{Digest, Sha256};

pub fn main() {
	let leaves = sp1_zkvm::io::read_vec();
	assert!(!leaves.is_empty() && leaves.len() % 32 == 0, "input must be one or more 32-byte leaves");
	sp1_zkvm::io::commit_slice(&tree_hash(&leaves));
	sp1_zkvm::io::commit_slice(&((leaves.len() / 32) as u64).to_le_bytes());
}

/// RFC 6962 MTH over concatenated 32-byte leaves: `0x00` prefixes a leaf, `0x01` a node,
/// and a node splits at the largest power of two below its leaf count.
fn tree_hash(leaves: &[u8]) -> [u8; 32] {
	let count = leaves.len() / 32;
	let mut hasher = Sha256::new();
	if count == 1 {
		hasher.update([0x00]);
		hasher.update(leaves);
	} else {
		let (left, right) = leaves.split_at((count.next_power_of_two() / 2) * 32);
		hasher.update([0x01]);
		hasher.update(tree_hash(left));
		hasher.update(tree_hash(right));
	}
	hasher.finalize().into()
}
