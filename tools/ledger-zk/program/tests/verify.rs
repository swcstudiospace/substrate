//! The verifier against a real proof: `tests/fixtures/proof.json` is the output of
//! `ledger-root-zk prove` for a small hour, produced with the guest `vkey.txt` pins (see README).

use ledger_zk_verifier::{process_instruction, verify};
use solana_program::{program_error::ProgramError, pubkey::Pubkey};

const PROOF_LEN: usize = 356;

/// The fixture as instruction data. It is proven for the guest `vkey.txt` pins.
fn fixture() -> Vec<u8> {
	let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/proof.json");
	let text = std::fs::read(path).expect("tests/fixtures/proof.json is missing: produce it with `ledger-root-zk prove`");
	let proven: serde_json::Value = serde_json::from_slice(&text).expect("fixture is JSON");
	let bytes = |field: &str| hex::decode(proven[field].as_str().expect("fixture field")).expect("fixture hex");
	let mut data = bytes("proof");
	data.extend(bytes("public_values"));
	data
}

fn run(data: &[u8]) -> Result<(), ProgramError> {
	process_instruction(&Pubkey::default(), &[], data)
}

#[test]
fn accepts_the_real_proof() {
	assert_eq!(run(&fixture()), Ok(()));
}

#[test]
fn rejects_any_altered_statement_or_proof() {
	let data = fixture();
	// A root byte, the count, and a byte of the Groth16 proof itself.
	for index in [PROOF_LEN, PROOF_LEN + 32, 200] {
		let mut altered = data.clone();
		altered[index] ^= 1;
		assert_eq!(run(&altered), Err(ProgramError::Custom(1)), "byte {index}");
	}
	assert_eq!(run(&data[..data.len() - 1]), Err(ProgramError::Custom(1)), "short data");
}

#[test]
fn rejects_the_proof_under_another_programs_vkey() {
	let mut vkey = include_str!("../../vkey.txt").trim().to_string();
	let last = vkey.pop().expect("vkey is not empty");
	vkey.push(if last == '0' { '1' } else { '0' });
	assert_eq!(verify(&fixture(), &vkey), Err(ProgramError::Custom(1)));
}
