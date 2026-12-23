//! Offline proof that a Substrate ledger root is the RFC 6962 Merkle tree hash of an hour's event hashes: the tree
//! `packages/ledger/src/merkle.ts` builds and the Solana anchor memo commits to. Expander GKR over M31x16.
//!
//! Public: the root and the leaf count. Witness: the leaf hashes. Succinct with the Orion commitment; not
//! zero-knowledge.
//!
//!   ledger-root-proof compile <count> <circuit-dir>                    needs no SIMD, unlike prove and verify
//!   ledger-root-proof prove  <hour.json> <out-dir> <orion|raw> <circuit-dir>   hour.json: {"count", "root", "leaves": [hex]}
//!   ledger-root-proof verify <out-dir> <root-hex> <count> <orion|raw> <circuit-dir>
//!
//! The verifier compiles its own circuit: nothing from the prover is trusted except the proof.

use std::{fs, io::{BufReader, BufWriter}, path::Path, process::ExitCode, time::Instant};

use arith::{Field, SimdField};
use circuit_std_rs::sha256::m31::sha256_var_bytes;
use expander_binary::executor;
use expander_compiler::circuit::layered::{Circuit, NormalInputType};
use expander_compiler::frontend::*;
use gkr::{M31x16ConfigSha2OrionVanilla, M31x16ConfigSha2RawVanilla};
use gkr_engine::MPIConfig;
use serde::Deserialize;
use serdes::ExpSerde;
use sha2::{Digest, Sha256};

type Base = CircuitField<M31Config>;
type Simd = SIMDField<M31Config>;

declare_circuit!(LedgerRoot {
    leaves: [[Variable; 32]],
    root: [PublicVariable; 32],
});

fn hash_bytes<C: Config, B: RootAPI<C>>(api: &mut B, input: &Vec<Variable>) -> Vec<Variable> {
    sha256_var_bytes(api, input)
}

// RFC 6962: leaf = SHA256(0x00 || leaf), node = SHA256(0x01 || left || right), split at the largest power of two
// below n. The prefixes keep a leaf from hashing like a node.
fn tree_hash<C: Config, B: RootAPI<C>>(api: &mut B, leaves: &[[Variable; 32]]) -> Vec<Variable> {
    let mut data;
    if leaves.len() == 1 {
        data = vec![api.constant(0)];
        data.extend_from_slice(&leaves[0]);
    } else {
        let mut k = 1;
        while k * 2 < leaves.len() {
            k *= 2;
        }
        let left = tree_hash(api, &leaves[..k]);
        let right = tree_hash(api, &leaves[k..]);
        data = vec![api.constant(1)];
        data.extend(left);
        data.extend(right);
    }
    api.memorized_simple_call(hash_bytes, &data)
}

impl Define<M31Config> for LedgerRoot<Variable> {
    fn define<Builder: RootAPI<M31Config>>(&self, api: &mut Builder) {
        let computed = tree_hash(api, &self.leaves);
        for (byte, expected) in computed.iter().zip(self.root.iter()) {
            api.assert_is_equal(byte, expected);
        }
    }
}

fn native_tree_hash(leaves: &[[u8; 32]]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    if leaves.len() == 1 {
        hasher.update([0u8]);
        hasher.update(leaves[0]);
    } else {
        let mut k = 1;
        while k * 2 < leaves.len() {
            k *= 2;
        }
        hasher.update([1u8]);
        hasher.update(native_tree_hash(&leaves[..k]));
        hasher.update(native_tree_hash(&leaves[k..]));
    }
    hasher.finalize().into()
}

fn hash32(text: &str) -> Result<[u8; 32], String> {
    let bytes = hex::decode(text).map_err(|e| format!("not hex: {e}"))?;
    bytes.try_into().map_err(|_| format!("not 32 bytes: {text}"))
}

fn compile_for(count: usize) -> Result<CompileResult<M31Config>, String> {
    if count == 0 {
        return Err("an empty hour is never anchored".into());
    }
    let shape = LedgerRoot { leaves: vec![[Variable::default(); 32]; count], root: [Variable::default(); 32] };
    compile(&shape, CompileOptions::default()).map_err(|e| format!("compile: {e:?}"))
}

fn circuit_files(dir: &str, count: usize) -> (std::path::PathBuf, std::path::PathBuf) {
    (Path::new(dir).join(format!("circuit-{count}.bin")), Path::new(dir).join(format!("solver-{count}.bin")))
}

fn write_circuit(count: usize, dir: &str) -> Result<(), String> {
    let started = Instant::now();
    let compiled = compile_for(count)?;
    fs::create_dir_all(dir).map_err(|e| format!("{dir}: {e}"))?;
    let (circuit, solver) = circuit_files(dir, count);
    let open = |path: &Path| fs::File::create(path).map(BufWriter::new).map_err(|e| format!("{}: {e}", path.display()));
    compiled.layered_circuit.serialize_into(open(&circuit)?).map_err(|e| format!("circuit: {e:?}"))?;
    compiled.witness_solver.serialize_into(open(&solver)?).map_err(|e| format!("solver: {e:?}"))?;
    println!("{{\"leaves\":{count},\"compile_s\":{:.3}}}", started.elapsed().as_secs_f64());
    Ok(())
}

type Layered = Circuit<M31Config, NormalInputType>;

fn read<T: ExpSerde>(path: &Path) -> Result<T, String> {
    let file = fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    T::deserialize_from(BufReader::new(file)).map_err(|e| format!("{}: {e:?}", path.display()))
}

macro_rules! with_commitment {
    ($name:expr, $cfg:ident => $body:block) => {
        match $name {
            "orion" => {
                type $cfg = M31x16ConfigSha2OrionVanilla<'static>;
                $body
            }
            "raw" => {
                type $cfg = M31x16ConfigSha2RawVanilla<'static>;
                $body
            }
            other => return Err(format!("unknown commitment scheme: {other}")),
        }
    };
}

#[derive(Deserialize)]
struct Hour {
    count: usize,
    root: String,
    leaves: Vec<String>,
}

fn prove(hour_file: &str, out: &str, pcs: &str, circuits: &str) -> Result<(), String> {
    let hour: Hour = serde_json::from_slice(&fs::read(hour_file).map_err(|e| format!("{hour_file}: {e}"))?)
        .map_err(|e| format!("{hour_file}: {e}"))?;
    let leaves = hour.leaves.iter().map(|leaf| hash32(leaf)).collect::<Result<Vec<_>, _>>()?;
    let root = hash32(&hour.root)?;
    if leaves.is_empty() {
        return Err("an empty hour is never anchored".into());
    }
    if leaves.len() != hour.count || native_tree_hash(&leaves) != root {
        return Err("the leaves do not reproduce the root and count".into());
    }

    let started = Instant::now();
    let (circuit_file, solver_file) = circuit_files(circuits, hour.count);
    let layered: Layered = read(&circuit_file)?;
    let solver: WitnessSolver<M31Config> = read(&solver_file)?;
    let load_s = started.elapsed().as_secs_f64();

    let started = Instant::now();
    let to_field = |bytes: &[u8; 32]| bytes.map(|b| Base::from(u32::from(b)));
    let assignment = LedgerRoot { leaves: leaves.iter().map(to_field).collect(), root: to_field(&root) };
    // One SIMD lane per witness copy.
    let assignments = vec![assignment; Simd::PACK_SIZE];
    let witness = solver
        .solve_witnesses_with_hints(&assignments, &mut EmptyHintCaller)
        .map_err(|e| format!("witness: {e:?}"))?;
    if !layered.run(&witness).iter().all(|ok| *ok) {
        return Err("the witness does not satisfy the circuit".into());
    }
    let mut circuit = layered.export_to_expander_flatten();
    let (input, public_input) = witness.to_simd();
    circuit.layers[0].input_vals = input;
    circuit.public_input = public_input;
    circuit.evaluate();
    let witness_s = started.elapsed().as_secs_f64();

    let mpi = MPIConfig::prover_new(None, None);
    let started = Instant::now();
    let proof = with_commitment!(pcs, Cfg => {
        let (claimed_v, proof) = executor::prove::<Cfg>(&mut circuit, mpi.clone());
        executor::dump_proof_and_claimed_v(&proof, &claimed_v).map_err(|e| format!("proof: {e:?}"))?
    });
    let prove_s = started.elapsed().as_secs_f64();

    fs::create_dir_all(out).map_err(|e| format!("{out}: {e}"))?;
    fs::write(Path::new(out).join("proof.bin"), &proof).map_err(|e| format!("{out}: {e}"))?;
    println!(
        "{{\"pcs\":\"{pcs}\",\"leaves\":{},\"load_s\":{load_s:.3},\"witness_s\":{witness_s:.3},\"prove_s\":{prove_s:.3},\"proof_bytes\":{}}}",
        hour.count,
        proof.len()
    );
    Ok(())
}

fn verify(out: &str, root_hex: &str, count: usize, pcs: &str, circuits: &str) -> Result<(), String> {
    let root = hash32(root_hex)?;
    let bytes = fs::read(Path::new(out).join("proof.bin")).map_err(|e| format!("{out}: {e}"))?;
    let started = Instant::now();
    let layered: Layered = read(&circuit_files(circuits, count).0)?;
    let load_s = started.elapsed().as_secs_f64();
    let mut circuit = layered.export_to_expander_flatten();
    // Built from the statement the verifier holds, never from the prover's files.
    circuit.public_input = root.iter().map(|b| Simd::from(u32::from(*b))).collect();
    let mpi = MPIConfig::prover_new(None, None);
    let started = Instant::now();
    let accepted = with_commitment!(pcs, Cfg => {
        let (proof, claimed_v) = executor::load_proof_and_claimed_v(&bytes).map_err(|e| format!("proof: {e:?}"))?;
        // Every constraint is folded into an output that must be zero; verify() checks the claim, not that it is zero.
        Field::is_zero(&claimed_v) && executor::verify::<Cfg>(&mut circuit, mpi.clone(), &proof, &claimed_v)
    });
    let verify_s = started.elapsed().as_secs_f64();
    if !accepted {
        return Err("REJECTED".into());
    }
    println!("{{\"pcs\":\"{pcs}\",\"accepted\":true,\"leaves\":{count},\"load_s\":{load_s:.3},\"verify_s\":{verify_s:.3}}}");
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        ["compile", count, dir] => count.parse().map_err(|e| format!("count: {e}")).and_then(|n| write_circuit(n, dir)),
        ["prove", hour, out, pcs, circuits] => prove(hour, out, pcs, circuits),
        ["verify", out, root, count, pcs, circuits] => count.parse().map_err(|e| format!("count: {e}")).and_then(|n| verify(out, root, n, pcs, circuits)),
        _ => Err("usage: compile <count> <circuit-dir> | prove <hour.json> <out-dir> <orion|raw> <circuit-dir> | verify <out-dir> <root-hex> <count> <orion|raw> <circuit-dir>".into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}
