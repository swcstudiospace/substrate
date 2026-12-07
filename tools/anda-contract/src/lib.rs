//! The Anda Brain / Cognitive Nexus wire contract, mirrored in Rust (SPE-45769, SPE-45813).
//!
//! These types are the single source for the TypeScript declarations in
//! `packages/mcp-server/src/planes/anda-types.generated.ts`, generated with
//! ts-rs by the `export_bindings` test below. Field names stay snake_case:
//! that is the JSON shape on the wire (JSON-RPC envelope keys as-is), and the
//! generated declarations are wire types, not domain types — the fabric maps
//! them at its boundary.
//!
//! Upstream pins the shapes were taken from (verified 2026-12-07):
//! ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79,
//! ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A `POST /kip` JSON-RPC request. `jsonrpc` is `"2.0"` and `method` is `"execute_kip"`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipExecuteRequest {
	pub jsonrpc: String,
	pub id: u32,
	pub method: String,
	pub params: KipCommandParams,
}

/// The `params` of a KIP execute request: one KIP command
/// (`DESCRIBE PRIMER`, a KQL `FIND`, a KML `UPSERT`/`UPDATE`/`MERGE`/`DELETE`, a META `SEARCH`/`EXPORT`, …).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipCommandParams {
	pub command: String,
}

/// A `POST /kip` JSON-RPC response: exactly one of `result` / `error` is present on the wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipExecuteResponse {
	pub jsonrpc: String,
	pub id: u32,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub result: Option<KipResult>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub error: Option<KipError>,
}

/// The `result` of a KIP execute response; `output` is the command's rendered output when it produced any.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipResult {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub output: Option<String>,
}

/// The `error` of a KIP execute response (JSON-RPC error object).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipError {
	pub code: i32,
	pub message: String,
}

/// A Brain memory-interface intent. Closed: callers switch on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(rename_all = "lowercase")]
pub enum MemoryIntent {
	Observe,
	Recall,
	Revise,
	Feedback,
	Forget,
}

/// An `observe` intent: form memory from `text` in `space_id`, attributed to `actor`.
/// `idempotency_key` makes retries safe — the Nexus answers the original receipt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ObserveRequest {
	pub space_id: String,
	pub text: String,
	pub actor: String,
	pub idempotency_key: String,
}

/// The idempotent receipt an `observe` answers: whether the observation was `accepted`
/// and whether memory was `formed` from it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ObserveReceipt {
	pub receipt_id: String,
	pub accepted: bool,
	pub formed: bool,
}

/// A `recall` intent: retrieve from `space_id` for `query`, bounded by `limit` hits
/// and/or a `token_budget` for the assembled briefing when set.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct RecallRequest {
	pub space_id: String,
	pub query: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub limit: Option<u32>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub token_budget: Option<u32>,
}

/// One recalled memory: the `concept` it hangs on, its `text`, and its relevance `score`;
/// `actor` / `provenance` name who formed it and from what, when the Nexus reports them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct RecallHit {
	pub concept: String,
	pub text: String,
	pub score: f64,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub actor: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub provenance: Option<String>,
}

/// A `recall` answer: the ranked `hits`, plus a rendered `briefing` when the Nexus assembled one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct RecallResponse {
	pub hits: Vec<RecallHit>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub briefing: Option<String>,
}

/// A `revise` intent: replace the assertion `assertion_id` in `space_id` with `text`.
/// `idempotency_key` makes retries safe, as on `observe`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ReviseRequest {
	pub space_id: String,
	pub assertion_id: String,
	pub text: String,
	pub idempotency_key: String,
}

/// A `forget` intent: remove the assertion `assertion_id` from `space_id`;
/// `dry_run` reports what would be removed without removing it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ForgetRequest {
	pub space_id: String,
	pub assertion_id: String,
	pub dry_run: bool,
}

/// The Nexus health answer: a `status` word, the server `version` and the memory
/// `spaces` it serves, when it reports them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct NexusHealth {
	pub status: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub version: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub spaces: Option<Vec<String>>,
}

/// A sleep (settlement) scope: `daydream` settles after 21 formations, `quick` after 42,
/// `full` after 168 formations or 24h. Closed: callers switch on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(rename_all = "lowercase")]
pub enum SleepScope {
	Daydream,
	Quick,
	Full,
}

/// What one sleep settlement did, for one `scope`: formations settled, corrections applied,
/// commitments that fell due, and memories archived.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SettlementReport {
	pub scope: SleepScope,
	pub formed_since_last: u32,
	pub corrections: u32,
	pub commitments_due: u32,
	pub archived: u32,
}

#[cfg(test)]
mod export {
	use super::*;
	use std::{fs, path::Path};
	use ts_rs::Config;

	const HEADER: &str = "\
/**
 * GENERATED by ts-rs from `tools/anda-contract` — do not edit.
 *
 * The Anda Brain / Cognitive Nexus wire types the Memory Fabric builds against.
 * Field names are the snake_case JSON shape on the wire (JSON-RPC envelope keys as-is).
 *
 * Regenerate (byte-identical) with:
 *   cargo test --manifest-path tools/anda-contract/Cargo.toml export_bindings
 *
 * Upstream pins: ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79,
 * ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f.
 */

";

	/// Writes every declaration, in the fixed order below, to the one generated
	/// file. Declaration order is part of the contract: it keeps regeneration
	/// byte-identical and diffs reviewable.
	#[test]
	fn export_bindings() {
		let cfg = Config::new();
		let declarations = [
			KipExecuteRequest::decl(&cfg),
			KipCommandParams::decl(&cfg),
			KipExecuteResponse::decl(&cfg),
			KipResult::decl(&cfg),
			KipError::decl(&cfg),
			MemoryIntent::decl(&cfg),
			ObserveRequest::decl(&cfg),
			ObserveReceipt::decl(&cfg),
			RecallRequest::decl(&cfg),
			RecallHit::decl(&cfg),
			RecallResponse::decl(&cfg),
			ReviseRequest::decl(&cfg),
			ForgetRequest::decl(&cfg),
			NexusHealth::decl(&cfg),
			SleepScope::decl(&cfg),
			SettlementReport::decl(&cfg),
		];
		let mut out = String::from(HEADER);
		for declaration in declarations {
			// `TS::decl` omits the `export` keyword ts-rs' file export adds; every
			// type here is part of the contract surface, so restore it.
			assert!(declaration.starts_with("type "), "unexpected declaration shape: {declaration}");
			out.push_str("export ");
			out.push_str(&declaration);
			out.push_str("\n\n");
		}
		let path = Path::new(env!("CARGO_MANIFEST_DIR"))
			.join("../../packages/mcp-server/src/planes/anda-types.generated.ts");
		fs::write(&path, out).unwrap_or_else(|e| panic!("writing {}: {e}", path.display()));
	}
}
