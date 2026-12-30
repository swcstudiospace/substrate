//! The real binary running the real guest. Needs what the build needs: docker for the guest.

use std::path::PathBuf;
use std::process::{Command, Output};

/// `merkleRootHex` (packages/ledger/src/merkle.ts) over `count` leaves, leaf `i` being `i` as 64 hex digits.
const GOLDEN: [(usize, &str); 6] = [
	(1, "7f9c9e31ac8256ca2f258583df262dbc7d6f68f2a03043d5c99a4ae5a7396ce9"),
	(2, "fc1cb46daa84d0e650f2e714a970936d1de022735e136e275eb27fa010402a6f"),
	(3, "66b8d1a5f040f71eafdff2e177d32003ea0ee51178ca3a9219c33c3dec04cda7"),
	(5, "37711ec04165b198c08e06c9e970964a142747de607efd657d85759c5eed5e3c"),
	(66, "cba0b6ab4cbf2c2c7f6ec6d6e4b4e7b735d60a4706b7cbfed9df3987f7b98643"),
	(1025, "b92bf916ae4de15240d05bea0c3cc680f5e6eb0b8d1b83709e6f2ea069756d1b"),
];

fn scratch(name: &str) -> PathBuf {
	PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name)
}

fn write_hour(name: &str, count: usize, root: &str) -> PathBuf {
	let leaves: Vec<String> = (0..count).map(|i| format!("{i:064x}")).collect();
	let path = scratch(name);
	let hour = serde_json::json!({ "hour": "2026-01-01T00:00:00Z", "count": count, "root": root, "leaves": leaves });
	std::fs::write(&path, hour.to_string()).expect("write hour.json");
	path
}

fn run(args: &[&std::ffi::OsStr]) -> Output {
	Command::new(env!("CARGO_BIN_EXE_ledger-root-zk")).args(args).output().expect("run ledger-root-zk")
}

#[test]
fn the_guest_computes_the_ledgers_root() {
	for (count, root) in GOLDEN {
		let hour = write_hour(&format!("golden-{count}.json"), count, root);
		let output = run(&["execute".as_ref(), hour.as_os_str()]);
		assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
		let report: serde_json::Value = serde_json::from_slice(&output.stdout).expect("execute prints JSON");
		assert_eq!(report["root"], root, "count {count}");
		assert_eq!(report["count"], count, "count {count}");
	}
}

#[test]
fn prove_refuses_leaves_that_do_not_reproduce_the_root() {
	let hour = write_hour("wrong-root.json", 3, GOLDEN[1].1);
	let out = scratch("wrong-root-proof.json");
	let output = run(&["prove".as_ref(), hour.as_os_str(), out.as_os_str()]);
	assert!(!output.status.success());
	assert!(String::from_utf8_lossy(&output.stderr).contains("do not reproduce"));
	assert!(!out.exists(), "no proof file for a refused hour");
}
