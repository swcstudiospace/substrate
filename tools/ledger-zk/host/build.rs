use sp1_build::{build_program_with_args, BuildArgs};

fn main() {
	// The pinned verification key. Empty until `ledger-root-zk vkey` has written it, and `prove` then refuses.
	let pinned = std::fs::read_to_string("../vkey.txt").unwrap_or_default();
	println!("cargo:rustc-env=PINNED_VKEY={}", pinned.trim());
	println!("cargo:rerun-if-changed=../vkey.txt");

	// Built in the SP1 docker image so the same sources give the same verification key on any host.
	build_program_with_args(
		"../guest",
		BuildArgs { docker: true, tag: "v6.10.0".to_string(), locked: true, ..Default::default() },
	);
}
