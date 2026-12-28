//! Compiles the circuit's verification key, from `GROTH16_VK_DIR`, into the program.

use std::{env, path::PathBuf};

use groth16_solana::vk::{
    circom::generate_vk_file,
    setup::{ProvingKeySource, SetupKind},
};

fn main() {
    println!("cargo:rerun-if-env-changed=GROTH16_VK_DIR");
    let dir = PathBuf::from(env::var("GROTH16_VK_DIR").expect("GROTH16_VK_DIR: the built circuit version's directory"));
    let json = dir.join("verification_key.json");
    println!("cargo:rerun-if-changed={}", json.display());
    generate_vk_file(
        &json,
        env::var("OUT_DIR").expect("OUT_DIR"),
        "verifying_key.rs",
        SetupKind::Production,
        ProvingKeySource::File(&dir.join("final.zkey")),
    )
    .expect("verification key");
}
