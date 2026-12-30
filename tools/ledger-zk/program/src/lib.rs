//! Accepts an instruction only if it carries an SP1 Groth16 proof of the pinned ledger-root program.
//!
//! Instruction data: `proof[356] || public_values[40]` (`root[32] || count u64 LE`). No accounts.
//! Every failure is `Custom(1)`; success means the root and count are proven.

use solana_program::{
	account_info::AccountInfo, entrypoint::ProgramResult, program_error::ProgramError, pubkey::Pubkey,
};

/// The guest's verification key: without it a proof of any other SP1 program would pass.
const VKEY_FILE: &str = include_str!("../../vkey.txt");
const PROOF_LEN: usize = 356;
const DATA_LEN: usize = PROOF_LEN + 40;
const REJECTED: ProgramError = ProgramError::Custom(1);

solana_program::entrypoint!(process_instruction);

pub fn process_instruction(_program_id: &Pubkey, _accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
	verify(data, VKEY_FILE.trim())
}

/// Checks `data` against the program identified by `vkey` (`0x` and 64 hex digits).
pub fn verify(data: &[u8], vkey: &str) -> ProgramResult {
	if data.len() != DATA_LEN {
		return Err(REJECTED);
	}
	let (proof, public_values) = data.split_at(PROOF_LEN);
	sp1_solana::verify_proof(proof, public_values, vkey, sp1_solana::GROTH16_VK_6_1_0_BYTES).map_err(|_| REJECTED)
}
