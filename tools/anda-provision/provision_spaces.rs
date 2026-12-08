//! Host-side Space provisioning for a substrate Nexus database.
//!
//! Spaces on the pinned Cognitive Nexus are never created by a KIP request:
//! a named Space must already exist in the store before the server will run
//! operations against it, and creating one is a host operation. This example
//! is substrate's provisioning tool for that operation. `provision-spaces.sh`
//! copies it into the pinned anda-db checkout's server crate examples and
//! runs it with the checkout's own dependency set, so the store it opens is
//! built by the same code as the pinned server binary.
//!
//! It takes the database writer lock exactly like the server does, so it
//! refuses to run while a server holds the database — stop the server first.
//! For each `--space <id>`: create the Space (idempotent — an existing Space
//! is kept as-is) owned by the system principal, and install + activate the
//! bundled cognitive-memory schema profile, the same profile the server
//! activates for the default Space.

use std::{fs::File, path::PathBuf, sync::Arc};

use anda_cognitive_nexus::{profiles, CognitiveNexus, SpaceDraft};
use anda_db::{database::{AndaDB, DBConfig}, storage::StorageConfig};
use anda_object_store::MetaStoreBuilder;
use object_store::local::LocalFileSystem;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
	let mut db: Option<PathBuf> = None;
	let mut spaces: Vec<String> = Vec::new();
	let mut args = std::env::args().skip(1);
	while let Some(arg) = args.next() {
		match arg.as_str() {
			"--db" => db = Some(PathBuf::from(args.next().expect("--db needs a path"))),
			"--space" => spaces.push(args.next().expect("--space needs an id")),
			other => panic!("unknown argument: {other}"),
		}
	}
	let db_path = db.expect("--db is required");
	assert!(!spaces.is_empty(), "at least one --space is required");

	std::fs::create_dir_all(&db_path)?;
	let path = std::fs::canonicalize(&db_path)?;
	let lock = File::options()
		.read(true)
		.write(true)
		.create(true)
		.truncate(false)
		.open(path.join(".anda-nexus-writer.lock"))?;
	lock.try_lock().map_err(|err| {
		std::io::Error::other(format!(
			"cannot acquire the database writer lock for {} (is the Nexus server still running?): {err}",
			path.display()
		))
	})?;

	let local = LocalFileSystem::new_with_prefix(path)?.with_fsync(true);
	let store = MetaStoreBuilder::new(local, 100_000).build();
	let anda = AndaDB::connect(
		Arc::new(store),
		DBConfig {
			name: "anda_db".to_string(),
			description: "Anda DB".to_string(),
			storage: StorageConfig {
				cache_max_bytes: Some(512 * 1024 * 1024),
				compress_level: 3,
				object_chunk_size: 256 * 1024,
				bucket_overload_size: 1024 * 1024,
				max_small_object_size: 1024 * 1024 * 10,
				..Default::default()
			},
			lock: None,
		},
	)
	.await?;
	let nexus = CognitiveNexus::connect(Arc::new(anda)).await?;
	for space_id in &spaces {
		nexus
			.store
			.open_or_create_space(SpaceDraft {
				space_id: space_id.clone(),
				name: format!("Substrate memory space {space_id}"),
				description: "Provisioned by substrate tools/anda-provision.".to_string(),
				owner_principal: "kip:principal:system".to_string(),
				..Default::default()
			})
			.await?;
		nexus
			.install_and_activate(&[("bundled", profiles::COGNITIVE_MEMORY)], space_id)
			.await?;
		println!("provisioned {space_id}");
	}
	nexus.close().await?;
	Ok(())
}
