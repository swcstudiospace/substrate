//! CF-LEDGER-11: accepts a transaction only when its one instruction carries a valid Groth16 proof of the period-root
//! circuit. Instruction data: -A (64), B (128), C (64), then the four public signals (32 each), big-endian.

use groth16_solana::groth16::Groth16Verifier;
use solana_program::{account_info::AccountInfo, entrypoint, entrypoint::ProgramResult, program_error::ProgramError, pubkey::Pubkey};

mod verifying_key {
    include!(concat!(env!("OUT_DIR"), "/verifying_key.rs"));
}

const PUBLIC_SIGNALS: usize = 4;

entrypoint!(process);

fn process(_program_id: &Pubkey, _accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let invalid = ProgramError::InvalidInstructionData;
    let (proof_a, rest) = data.split_first_chunk::<64>().ok_or(invalid.clone())?;
    let (proof_b, rest) = rest.split_first_chunk::<128>().ok_or(invalid.clone())?;
    let (proof_c, rest) = rest.split_first_chunk::<64>().ok_or(invalid.clone())?;
    if rest.len() != PUBLIC_SIGNALS * 32 {
        return Err(invalid);
    }
    let mut public = [[0u8; 32]; PUBLIC_SIGNALS];
    for (word, chunk) in public.iter_mut().zip(rest.chunks_exact(32)) {
        word.copy_from_slice(chunk);
    }
    // Custom(1) is the server's "the proof was rejected"; every other failure means it could not be judged.
    let refused = |_| ProgramError::Custom(1);
    Groth16Verifier::new(proof_a, proof_b, proof_c, &public, &verifying_key::VERIFYINGKEY)
        .map_err(refused)?
        .verify()
        .map_err(refused)
}
