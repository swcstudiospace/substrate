//! `ledger-root-zk`: prove that an hour's event hashes reduce to its ledger root.
//!
//! ```text
//! ledger-root-zk vkey
//! ledger-root-zk execute <hour.json>
//! ledger-root-zk prove <hour.json> <out.json>
//! ```
//!
//! `hour.json` is what `ledger-run.ts hour-leaves` prints. Proving is always local CPU:
//! the leaves are the private input and never leave the host.

use std::time::Instant;

use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use sp1_sdk::blocking::{ProveRequest, Prover, ProverClient, SP1Stdin};
use sp1_sdk::{include_elf, Elf, HashableKey, ProvingKey};

const GUEST: Elf = include_elf!("ledger-zk-guest");
/// `tools/ledger-zk/vkey.txt` at build time.
const PINNED_VKEY: &str = env!("PINNED_VKEY");
/// SP1 Groth16 on-chain encoding: verifier key selector, exit code, vk root, nonce and the proof.
const PROOF_LEN: usize = 356;
const USAGE: &str = "usage: ledger-root-zk vkey | execute <hour.json> | prove <hour.json> <out.json>";

#[derive(Deserialize)]
struct Hour {
	count: u64,
	root: String,
	leaves: Vec<String>,
}

#[derive(Serialize)]
struct Proven {
	vkey: String,
	proof: String,
	public_values: String,
	prove_ms: u128,
}

fn main() -> Result<()> {
	let args: Vec<String> = std::env::args().skip(1).collect();
	match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
		["vkey"] => vkey(),
		["execute", hour] => execute(hour),
		["prove", hour, out] => prove(hour, out),
		_ => bail!(USAGE),
	}
}

fn vkey() -> Result<()> {
	let pk = ProverClient::builder().light().build().setup(GUEST)?;
	println!("{}", pk.verifying_key().bytes32());
	Ok(())
}

fn execute(path: &str) -> Result<()> {
	let hour = read_hour(path)?;
	let (public_values, cycles, syscalls) = run_guest(&hour)?;
	let (root, count) = public_values.split_at(32);
	println!(
		"{}",
		serde_json::json!({
			"cycles": cycles,
			"syscalls": syscalls,
			"count": u64::from_le_bytes(count.try_into()?),
			"root": hex::encode(root),
		})
	);
	Ok(())
}

fn prove(path: &str, out: &str) -> Result<()> {
	let hour = read_hour(path)?;
	// Executing costs seconds and proving costs hours: refuse a wrong input first.
	let (expected, ..) = run_guest(&hour)?;
	let (root, count) = expected.split_at(32);
	ensure!(
		hex::encode(root) == hour.root && count == hour.count.to_le_bytes(),
		"the leaves do not reproduce the hour's root and count"
	);

	sp1_sdk::utils::setup_logger();
	let client = ProverClient::builder().cpu().build();
	let pk = client.setup(GUEST)?;
	let vkey = pk.verifying_key().bytes32();
	ensure!(vkey == PINNED_VKEY, "program vkey {vkey} differs from the pinned vkey.txt ({PINNED_VKEY:?})");

	let started = Instant::now();
	let proof = client.prove(&pk, stdin(&hour)?).groth16().run()?;
	let prove_ms = started.elapsed().as_millis();

	client.verify(&proof, pk.verifying_key(), None).context("the new proof does not verify")?;
	ensure!(proof.public_values.as_slice() == expected, "the proof's public values differ from the execution");
	let bytes = proof.bytes();
	ensure!(bytes.len() == PROOF_LEN, "proof is {} bytes, expected {PROOF_LEN}", bytes.len());

	let proven = Proven { vkey, proof: hex::encode(bytes), public_values: hex::encode(expected), prove_ms };
	std::fs::write(out, serde_json::to_vec(&proven)?).with_context(|| format!("cannot write {out}"))
}

fn read_hour(path: &str) -> Result<Hour> {
	let text = std::fs::read(path).with_context(|| format!("cannot read {path}"))?;
	let hour: Hour = serde_json::from_slice(&text).with_context(|| format!("{path} is not an hour-leaves document"))?;
	ensure!(!hour.leaves.is_empty(), "the hour has no leaves");
	Ok(hour)
}

fn stdin(hour: &Hour) -> Result<SP1Stdin> {
	let mut bytes = vec![0; hour.leaves.len() * 32];
	for (i, (leaf, slot)) in hour.leaves.iter().zip(bytes.chunks_exact_mut(32)).enumerate() {
		hex::decode_to_slice(leaf, slot).with_context(|| format!("leaf {i} is not 64 hex characters"))?;
	}
	let mut stdin = SP1Stdin::new();
	stdin.write_vec(bytes);
	Ok(stdin)
}

/// The guest's 40 public bytes, with its cycle and syscall counts.
fn run_guest(hour: &Hour) -> Result<(Vec<u8>, u64, u64)> {
	let (public_values, report) = ProverClient::builder().light().build().execute(GUEST, stdin(hour)?).run()?;
	ensure!(report.exit_code == 0, "the guest exited with code {}", report.exit_code);
	let public_values = public_values.as_slice().to_vec();
	ensure!(public_values.len() == 40, "the guest committed {} bytes, expected 40", public_values.len());
	Ok((public_values, report.total_instruction_count(), report.total_syscall_count()))
}
