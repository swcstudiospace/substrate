//! The Anda Brain / Cognitive Nexus wire contract, mirrored in Rust (SPE-45769, SPE-45813).
//!
//! These types are the single source for the TypeScript declarations in
//! `packages/mcp-server/src/planes/anda-types.generated.ts`, generated with
//! ts-rs by the `export_bindings` test below. Field names stay snake_case:
//! that is the JSON shape on the wire (JSON-RPC envelope keys as-is), and the
//! generated declarations are wire types, not domain types — the fabric maps
//! them at its boundary.
//!
//! Upstream pins the shapes were taken from:
//! ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79,
//! ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f.
//!
//! The KIP shapes were re-verified against the pinned Nexus server itself on
//! 2026-12-08, by live probes of a hermetic instance of the pinned binary:
//! `params` is the KIP 2.0 request envelope (operations, not a lone command),
//! and the response body is the bare KIP response — the server does not wrap
//! it in a JSON-RPC `result` object. The first version of this contract
//! recorded an assumed `{command}` dialect the pinned server rejects at
//! decode; `docs/anda-brain.md` carries the corrected wire summary. The
//! envelope admits more than is modelled here (read bindings, ingest,
//! preconditions, requires, extensions); only what the fabric sends or reads
//! is part of this contract.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

/// A `POST /kip` JSON-RPC request. `jsonrpc` is `"2.0"` and `method` is `"execute_kip"`;
/// `params` is the KIP 2.0 request envelope itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipExecuteRequest {
	pub jsonrpc: String,
	pub id: u32,
	pub method: String,
	pub params: KipRequestEnvelope,
}

/// The KIP 2.0 request envelope: the protocol profile (`kip: "2.0"`), the Space the
/// operations run against, how they relate, and the operations themselves. A named
/// Space must already exist on the Nexus — spaces are host-provisioned, never
/// created by a request.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipRequestEnvelope {
	pub kip: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub request_id: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub space: Option<KipSpaceSelector>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub execution: Option<KipExecution>,
	pub operations: Vec<KipOperation>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub context: Option<KipRequestContext>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub options: Option<KipRequestOptions>,
}

/// Which MemorySpace a request runs against: by `id`, by `uri`, or both (they must
/// resolve to the same Space). The `id` is the store key verbatim — the default
/// Space is `kip:space:default`; substrate Spaces are `sub-<surface>`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipSpaceSelector {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub id: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub uri: Option<String>,
}

/// How a request's operations relate. `idempotency_key` is one logical mutation
/// intent: a resend under the same key replays the recorded outcome instead of
/// running again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipExecution {
	pub mode: KipExecutionMode,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub on_error: Option<KipOnError>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub idempotency_key: Option<String>,
}

/// The execution modes. A batch is not a transaction unless the mode says `atomic`
/// (the pinned server refuses `atomic` rather than downgrading it).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(rename_all = "lowercase")]
pub enum KipExecutionMode {
	Independent,
	Sequence,
	Atomic,
}

/// What a `sequence` run does after a failure; `stop` when absent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(rename_all = "lowercase")]
pub enum KipOnError {
	Stop,
	Continue,
}

/// One operation in a request: the KIP command text and its declared language.
/// The language is advisory — the parsed command is authoritative — but the
/// fabric always declares it correctly.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipOperation {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub op_id: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub language: Option<KipLanguage>,
	pub command: String,
}

/// The three KIP command families: KQL reads, KML mutates, META introspects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "UPPERCASE")]
#[ts(rename_all = "UPPERCASE")]
pub enum KipLanguage {
	Kql,
	Kml,
	Meta,
}

/// Non-authoritative request context: it grants nothing, but the Nexus records
/// it in its audit log, which is where the fabric's `actor` rides on a write.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipRequestContext {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub client: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub purpose: Option<String>,
}

/// Request-level options. `dry_run` validates and rehearses without committing:
/// a mutation answers what it would have done (a `no_effect` result with the
/// would-be change described in warnings).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipRequestOptions {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub dry_run: Option<bool>,
}

/// A `POST /kip` response body: the bare KIP response, whatever the HTTP status.
/// Success is HTTP 200, a partial batch 207, a failed execution 400 and a
/// missing Space or element 404 — the body is this shape in every case.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipResponse {
	pub kip: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub request_id: Option<String>,
	pub status: KipResponseStatus,
	pub results: Vec<KipOperationResult>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub error: Option<KipErrorObject>,
}

/// The request-level outcome of a KIP response.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename_all = "snake_case")]
pub enum KipResponseStatus {
	Succeeded,
	Failed,
	Partial,
	OutcomeUnknown,
}

/// One operation's outcome: its status, the result value on success (a JSON
/// document whose shape is the command's own — SEARCH returns a hits object,
/// DESCRIBE PRIMER the primer document, a write a changes document), the error
/// on failure, and the commit receipt on a state-changing success.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipOperationResult {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub op_id: Option<String>,
	pub status: KipOperationStatus,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional, type = "unknown")]
	pub result: Option<serde_json::Value>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub error: Option<KipErrorObject>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub receipt: Option<KipReceipt>,
	#[serde(default, skip_serializing_if = "Vec::is_empty")]
	#[ts(type = "Array<KipWarning> | undefined")]
	pub warnings: Vec<KipWarning>,
}

/// What happened to one operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename_all = "snake_case")]
pub enum KipOperationStatus {
	Succeeded,
	Failed,
	Skipped,
	RolledBack,
	NoEffect,
}

/// A KIP error object: a stable registered `code` (e.g. `InvalidSyntax`,
/// `NotFoundOrNotVisible`, `SchemaSymbolNotFound`), its `category`
/// (`syntax`, `schema`, `data`, `epistemic`, …), and a human message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipErrorObject {
	pub code: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub category: Option<String>,
	pub message: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub hint: Option<String>,
}

/// A non-fatal caveat on a result: a bare message, or a coded warning.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(untagged)]
pub enum KipWarning {
	Message(String),
	Coded {
		code: String,
		#[serde(default, skip_serializing_if = "Option::is_none")]
		#[ts(optional)]
		message: Option<String>,
	},
}

/// A commit receipt: the engine-assigned transaction id (`<space>#<seq>`),
/// the Space sequence the commit produced, and the change summary. An
/// idempotent replay returns the ORIGINAL receipt, so `tx_id` is the stable
/// id of the write it receipts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipReceipt {
	pub status: KipReceiptStatus,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub tx_id: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub space_id: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional, type = "number")]
	pub space_seq: Option<u64>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[ts(optional)]
	pub change_summary: Option<KipChangeSummary>,
}

/// What a transaction changed: element counts by operation (`create`,
/// `update`, `purge`, …) and in total.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct KipChangeSummary {
	pub by_op: BTreeMap<String, u32>,
	pub elements: u32,
}

/// The receipt's own status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename_all = "snake_case")]
pub enum KipReceiptStatus {
	Committed,
	NoEffect,
	Pending,
	Unknown,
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
			KipRequestEnvelope::decl(&cfg),
			KipSpaceSelector::decl(&cfg),
			KipExecution::decl(&cfg),
			KipExecutionMode::decl(&cfg),
			KipOnError::decl(&cfg),
			KipOperation::decl(&cfg),
			KipLanguage::decl(&cfg),
			KipRequestContext::decl(&cfg),
			KipRequestOptions::decl(&cfg),
			KipResponse::decl(&cfg),
			KipResponseStatus::decl(&cfg),
			KipOperationResult::decl(&cfg),
			KipOperationStatus::decl(&cfg),
			KipErrorObject::decl(&cfg),
			KipWarning::decl(&cfg),
			KipReceipt::decl(&cfg),
			KipChangeSummary::decl(&cfg),
			KipReceiptStatus::decl(&cfg),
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
