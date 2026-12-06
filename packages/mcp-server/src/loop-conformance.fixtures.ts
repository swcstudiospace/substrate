/**
 * The UT-3 conformance artefacts (FSM Program SB-3, SPE-45219), fetched
 * from claude-ultrathink `origin/main` (`contracts/loop-contract/`) on
 * 2026-12-07 and verified at fetch time under the publisher's digest
 * rule (sha256 of the compact JSON of the artefact minus its `digest`
 * field, keys in published order — see `publisherDigest` in
 * `loop-contract-registry.ts`). The digests below are the pins; the
 * conformance tests recompute them from these bytes before trusting
 * any evaluation, and the corpus registration refuses a body whose
 * recomputed digest differs. The contract and guard pins moved once
 * already (the sibling program kept shipping) — that is what the
 * registry's versioning is for; these are the pins as verified at
 * SB-3's fetch.
 */

/** claude-ultrathink `contracts/loop-contract/conformance-corpus.json` @ origin/main, 2026-12-07. */
export const UT_CONFORMANCE_CORPUS_DIGEST = "28ed209b310e1440936258862f7edbf4682e42d8807403cd9e24817cc7554aeb";
/** claude-ultrathink `contracts/loop-contract/loop-contract.json` @ origin/main, 2026-12-07. */
export const UT_LOOP_CONTRACT_DIGEST = "105f9871b50b2d228e9926a20b650eadd8fd8f68a022655b9d45162b8fd55a6e";
/** claude-ultrathink `contracts/loop-contract/guard-catalogue.json` @ origin/main, 2026-12-07. */
export const UT_GUARD_CATALOGUE_DIGEST = "b0604fbfb1a04eef20b569250a29f470ce0515733a7d81deddfb74733cf61db0";

/** The shared transition fixture corpus: 130 walks (22 legal / 108 illegal) over the loop FSM. */
export const UT_CONFORMANCE_CORPUS: Record<string, unknown> = {
	"contract": "loop-contract",
	"artefact": "conformance-corpus",
	"version": 1,
	"fsmSchemaVersion": 3,
	"walks": [
		{
			"id": "scenario-golden-path",
			"kind": "legal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Discuss)",
					"to": "discussing"
				},
				{
					"event": "attempt(Plan)",
					"to": "planning"
				},
				{
					"event": "attempt(Execute)",
					"to": "executing"
				},
				{
					"event": "attempt(Verify)",
					"to": "verifying"
				},
				{
					"event": "confirmShip",
					"to": "completed"
				},
				{
					"event": "cleanup",
					"to": "cleaned-up"
				}
			],
			"expect": {
				"finalState": "cleaned-up"
			}
		},
		{
			"id": "scenario-verify-loop-back",
			"kind": "legal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Discuss)",
					"to": "discussing"
				},
				{
					"event": "attempt(Plan)",
					"to": "planning"
				},
				{
					"event": "attempt(Execute)",
					"to": "executing"
				},
				{
					"event": "attempt(Verify)",
					"to": "verifying"
				},
				{
					"event": "attempt(Execute)",
					"to": "executing"
				},
				{
					"event": "attempt(Verify)",
					"to": "verifying"
				},
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "scenario-htil-round-trip",
			"kind": "legal",
			"initial": "verifying",
			"steps": [
				{
					"event": "open(HTIL)",
					"to": "awaiting-decision"
				},
				{
					"event": "resolve(HTIL)",
					"to": "verifying",
					"answerId": "answer-1"
				},
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "scenario-htil-escalation",
			"kind": "legal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "escalate(HTIL)",
					"to": "awaiting-decision"
				},
				{
					"event": "resolve(HTIL)",
					"to": "blocked",
					"answerId": "answer-1"
				},
				{
					"event": "recordAudit",
					"to": "blocked"
				},
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "scenario-blocked-close",
			"kind": "legal",
			"initial": "blocked",
			"steps": [
				{
					"event": "recordAudit",
					"to": "blocked"
				},
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "scenario-pause-restore",
			"kind": "legal",
			"initial": "paused",
			"steps": [
				{
					"event": "restore",
					"to": "executing"
				},
				{
					"event": "attempt(Verify)",
					"to": "verifying"
				},
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "discipline-unrecorded-step-never-moves",
			"kind": "legal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Discuss)",
					"recorded": false
				}
			],
			"expect": {
				"finalState": "ready"
			}
		},
		{
			"id": "cell-ready-attempt-discuss",
			"kind": "legal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Discuss)",
					"to": "discussing"
				}
			],
			"expect": {
				"finalState": "discussing"
			}
		},
		{
			"id": "cell-discussing-attempt-plan",
			"kind": "legal",
			"initial": "discussing",
			"steps": [
				{
					"event": "attempt(Plan)",
					"to": "planning"
				}
			],
			"expect": {
				"finalState": "planning"
			}
		},
		{
			"id": "cell-planning-attempt-execute",
			"kind": "legal",
			"initial": "planning",
			"steps": [
				{
					"event": "attempt(Execute)",
					"to": "executing"
				}
			],
			"expect": {
				"finalState": "executing"
			}
		},
		{
			"id": "cell-executing-attempt-verify",
			"kind": "legal",
			"initial": "executing",
			"steps": [
				{
					"event": "attempt(Verify)",
					"to": "verifying"
				}
			],
			"expect": {
				"finalState": "verifying"
			}
		},
		{
			"id": "cell-verifying-attempt-execute",
			"kind": "legal",
			"initial": "verifying",
			"steps": [
				{
					"event": "attempt(Execute)",
					"to": "executing"
				}
			],
			"expect": {
				"finalState": "executing"
			}
		},
		{
			"id": "cell-verifying-confirmship",
			"kind": "legal",
			"initial": "verifying",
			"steps": [
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "cell-verifying-recordaudit",
			"kind": "legal",
			"initial": "verifying",
			"steps": [
				{
					"event": "recordAudit",
					"to": "verifying"
				}
			],
			"expect": {
				"finalState": "verifying"
			}
		},
		{
			"id": "cell-verifying-open-htil",
			"kind": "legal",
			"initial": "verifying",
			"steps": [
				{
					"event": "open(HTIL)",
					"to": "awaiting-decision"
				}
			],
			"expect": {
				"finalState": "awaiting-decision"
			}
		},
		{
			"id": "cell-awaiting-decision-resolve-htil",
			"kind": "legal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "resolve(HTIL)",
					"to": "ready",
					"answerId": "answer-1"
				}
			],
			"expect": {
				"finalState": "ready"
			}
		},
		{
			"id": "cell-awaiting-decision-escalate-htil",
			"kind": "legal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "escalate(HTIL)",
					"to": "awaiting-decision"
				}
			],
			"expect": {
				"finalState": "awaiting-decision"
			}
		},
		{
			"id": "cell-blocked-confirmship",
			"kind": "legal",
			"initial": "blocked",
			"steps": [
				{
					"event": "confirmShip",
					"to": "completed"
				}
			],
			"expect": {
				"finalState": "completed"
			}
		},
		{
			"id": "cell-blocked-recordaudit",
			"kind": "legal",
			"initial": "blocked",
			"steps": [
				{
					"event": "recordAudit",
					"to": "blocked"
				}
			],
			"expect": {
				"finalState": "blocked"
			}
		},
		{
			"id": "cell-blocked-open-htil",
			"kind": "legal",
			"initial": "blocked",
			"steps": [
				{
					"event": "open(HTIL)",
					"to": "awaiting-decision"
				}
			],
			"expect": {
				"finalState": "awaiting-decision"
			}
		},
		{
			"id": "cell-paused-restore",
			"kind": "legal",
			"initial": "paused",
			"steps": [
				{
					"event": "restore",
					"to": "ready"
				}
			],
			"expect": {
				"finalState": "ready"
			}
		},
		{
			"id": "cell-completed-cleanup",
			"kind": "legal",
			"initial": "completed",
			"steps": [
				{
					"event": "cleanup",
					"to": "cleaned-up"
				}
			],
			"expect": {
				"finalState": "cleaned-up"
			}
		},
		{
			"id": "illegal-ready-attempt-plan",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-attempt-execute",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-attempt-verify",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-confirmship",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-recordaudit",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-open-htil",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-resolve-htil",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-escalate-htil",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-restore",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-ready-cleanup",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-attempt-discuss",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-attempt-execute",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-attempt-verify",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-confirmship",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-recordaudit",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-open-htil",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-resolve-htil",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-escalate-htil",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-restore",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-discussing-cleanup",
			"kind": "illegal",
			"initial": "discussing",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-attempt-discuss",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-attempt-plan",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-attempt-verify",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-confirmship",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-recordaudit",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-open-htil",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-resolve-htil",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-escalate-htil",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-restore",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-planning-cleanup",
			"kind": "illegal",
			"initial": "planning",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-attempt-discuss",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-attempt-plan",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-attempt-execute",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-confirmship",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-recordaudit",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-open-htil",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-resolve-htil",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-escalate-htil",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-restore",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-executing-cleanup",
			"kind": "illegal",
			"initial": "executing",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-attempt-discuss",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-attempt-plan",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-attempt-verify",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-resolve-htil",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-escalate-htil",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-restore",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-verifying-cleanup",
			"kind": "illegal",
			"initial": "verifying",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-attempt-discuss",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-attempt-plan",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-attempt-execute",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-attempt-verify",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-confirmship",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-recordaudit",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-open-htil",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-restore",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-awaiting-decision-cleanup",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-attempt-discuss",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-attempt-plan",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-attempt-execute",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-attempt-verify",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-resolve-htil",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-escalate-htil",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-restore",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-blocked-cleanup",
			"kind": "illegal",
			"initial": "blocked",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-attempt-discuss",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-attempt-plan",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-attempt-execute",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-attempt-verify",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-confirmship",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-recordaudit",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-open-htil",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-resolve-htil",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-escalate-htil",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-paused-cleanup",
			"kind": "illegal",
			"initial": "paused",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-attempt-discuss",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-attempt-plan",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-attempt-execute",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-attempt-verify",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-confirmship",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-recordaudit",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-open-htil",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-resolve-htil",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-escalate-htil",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-restore",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-failed-cleanup",
			"kind": "illegal",
			"initial": "failed",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-attempt-discuss",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-attempt-plan",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-attempt-execute",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-attempt-verify",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-confirmship",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-recordaudit",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-open-htil",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-resolve-htil",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-escalate-htil",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-completed-restore",
			"kind": "illegal",
			"initial": "completed",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-attempt-discuss",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "attempt(Discuss)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-attempt-plan",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "attempt(Plan)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-attempt-execute",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "attempt(Execute)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-attempt-verify",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "attempt(Verify)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-confirmship",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "confirmShip"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-recordaudit",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "recordAudit"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-open-htil",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "open(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-resolve-htil",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-escalate-htil",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "escalate(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-restore",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "restore"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-cleaned-up-cleanup",
			"kind": "illegal",
			"initial": "cleaned-up",
			"steps": [
				{
					"event": "cleanup"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-resolve-htil-without-answer-id",
			"kind": "illegal",
			"initial": "awaiting-decision",
			"steps": [
				{
					"event": "resolve(HTIL)"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		},
		{
			"id": "illegal-claimed-destination",
			"kind": "illegal",
			"initial": "ready",
			"steps": [
				{
					"event": "attempt(Discuss)",
					"to": "planning"
				}
			],
			"expect": {
				"rejectionAtStep": 0
			}
		}
	],
	"digest": "28ed209b310e1440936258862f7edbf4682e42d8807403cd9e24817cc7554aeb"
};

/** The reference FSM table the corpus was generated against (Ultrathink's phase-loop, FSM schema v3). */
export const UT_LOOP_CONTRACT: Record<string, unknown> = {
	"contract": "loop-contract",
	"artefact": "loop-contract",
	"version": 1,
	"fsmSchemaVersion": 3,
	"phases": [
		{
			"name": "Discuss",
			"lifecycle": "discussing"
		},
		{
			"name": "Plan",
			"lifecycle": "planning"
		},
		{
			"name": "Execute",
			"lifecycle": "executing"
		},
		{
			"name": "Verify",
			"lifecycle": "verifying"
		},
		{
			"name": "Ship",
			"lifecycle": "completed"
		}
	],
	"lifecycles": [
		"ready",
		"discussing",
		"planning",
		"executing",
		"verifying",
		"awaiting-decision",
		"blocked",
		"paused",
		"failed",
		"completed",
		"cleaned-up"
	],
	"transitions": [
		{
			"from": "ready",
			"event": "attempt(Discuss)",
			"to": [
				"discussing"
			],
			"recorded": true
		},
		{
			"from": "discussing",
			"event": "attempt(Plan)",
			"to": [
				"planning"
			],
			"recorded": true
		},
		{
			"from": "planning",
			"event": "attempt(Execute)",
			"to": [
				"executing"
			],
			"recorded": true
		},
		{
			"from": "executing",
			"event": "attempt(Verify)",
			"to": [
				"verifying"
			],
			"recorded": true
		},
		{
			"from": "verifying",
			"event": "attempt(Execute)",
			"to": [
				"executing"
			],
			"recorded": true
		},
		{
			"from": "verifying",
			"event": "confirmShip",
			"to": [
				"completed"
			],
			"recorded": true
		},
		{
			"from": "verifying",
			"event": "recordAudit",
			"to": [
				"verifying"
			],
			"recorded": true
		},
		{
			"from": "verifying",
			"event": "open(HTIL)",
			"to": [
				"awaiting-decision"
			],
			"recorded": true
		},
		{
			"from": "awaiting-decision",
			"event": "resolve(HTIL)",
			"to": [
				"ready",
				"discussing",
				"planning",
				"executing",
				"verifying",
				"blocked"
			],
			"requiresAnswerId": true,
			"recorded": true
		},
		{
			"from": "awaiting-decision",
			"event": "escalate(HTIL)",
			"to": [
				"awaiting-decision"
			],
			"recorded": true
		},
		{
			"from": "blocked",
			"event": "confirmShip",
			"to": [
				"completed"
			],
			"recorded": true
		},
		{
			"from": "blocked",
			"event": "recordAudit",
			"to": [
				"blocked"
			],
			"recorded": true
		},
		{
			"from": "blocked",
			"event": "open(HTIL)",
			"to": [
				"awaiting-decision"
			],
			"recorded": true
		},
		{
			"from": "paused",
			"event": "restore",
			"to": [
				"ready",
				"discussing",
				"planning",
				"executing",
				"verifying",
				"awaiting-decision",
				"blocked"
			],
			"recorded": true
		},
		{
			"from": "completed",
			"event": "cleanup",
			"to": [
				"cleaned-up"
			],
			"recorded": true
		}
	],
	"envelope": {
		"fields": [
			{
				"name": "at",
				"type": "string (ISO 8601)",
				"required": true,
				"note": "Caller-supplied timestamp of the attempt; the decision stays clock-free."
			},
			{
				"name": "from",
				"type": "PhaseLifecycle",
				"required": true,
				"note": "Lifecycle state the attempt was made from."
			},
			{
				"name": "event",
				"type": "string",
				"required": true,
				"note": "The matrix event name, for example attempt(Verify) or confirmShip."
			},
			{
				"name": "to",
				"type": "PhaseLifecycle",
				"required": true,
				"note": "Lifecycle state the attempt is recorded as moving to."
			},
			{
				"name": "accepted",
				"type": "boolean",
				"required": true,
				"note": "Whether the transition was accepted."
			},
			{
				"name": "refusals",
				"type": "string[]",
				"required": true,
				"note": "Refusal prose from the guard catalogue; empty on accepted records."
			},
			{
				"name": "seq",
				"type": "number",
				"required": false,
				"note": "Monotonic sequence within the loop, assigned on append; absent on legacy records."
			},
			{
				"name": "source",
				"type": "\"omp\" | \"ship\" | \"direct\"",
				"required": false,
				"note": "Origin of the call, when the caller supplied it."
			},
			{
				"name": "traceId",
				"type": "string",
				"required": false,
				"note": "Caller-supplied correlation id; the F4 trace joins on it."
			},
			{
				"name": "refusalCodes",
				"type": "string[]",
				"required": false,
				"note": "Refusal reasons as codes, on refused records recorded with recordRefusals."
			},
			{
				"name": "graphPtr",
				"type": "GraphStatePtr",
				"required": false,
				"note": "Snapshot pointer; present only on accepted transitions whose joint loop and graph-store commit succeeded."
			}
		],
		"pointerFields": [
			{
				"name": "graphId",
				"type": "string",
				"required": true,
				"note": "Stable graph id the transition ran against."
			},
			{
				"name": "loopSeq",
				"type": "number",
				"required": true,
				"note": "The loop sequence the transition was recorded under."
			},
			{
				"name": "at",
				"type": "string (ISO 8601)",
				"required": true,
				"note": "Caller-supplied timestamp of that transition."
			},
			{
				"name": "graphDigest",
				"type": "string",
				"required": false,
				"note": "Pinned graph digest; absent when the caller pinned none, and then no staleness check applies."
			}
		]
	},
	"guardCatalogue": {
		"artefact": "guard-catalogue",
		"digest": "b0604fbfb1a04eef20b569250a29f470ce0515733a7d81deddfb74733cf61db0",
		"guards": [
			"plan-gate",
			"ship-confirmation",
			"htil-sla",
			"quorum",
			"workbook-complete",
			"budget-gate"
		]
	},
	"digest": "105f9871b50b2d228e9926a20b650eadd8fd8f68a022655b9d45162b8fd55a6e"
};

/** The shared guard catalogue artefact (pinned here; evaluated by the SB-1 registry's guard surface, not SB-3). */
export const UT_GUARD_CATALOGUE: Record<string, unknown> = {
	"contract": "loop-contract",
	"artefact": "guard-catalogue",
	"version": 1,
	"fsmSchemaVersion": 3,
	"guards": [
		{
			"name": "plan-gate",
			"inputSource": "plan",
			"scope": "attemptPhase: every phase attempt",
			"checks": [
				{
					"check": "gate",
					"refusals": [
						"runtime is not connected",
						"Ship starts only through confirmShip",
						"{phase} is not the next phase"
					],
					"passable": true
				}
			]
		},
		{
			"name": "ship-confirmation",
			"inputSource": "ship",
			"scope": "confirmShip: the Ship close",
			"checks": [
				{
					"check": "after-verify",
					"refusals": [
						"confirmation is not after Verify"
					],
					"passable": true
				},
				{
					"check": "verify-last",
					"refusals": [
						"Verify is not the last recorded phase"
					],
					"passable": true
				},
				{
					"check": "runtime-connected",
					"refusals": [
						"runtime is not connected"
					],
					"passable": true
				},
				{
					"check": "close-record",
					"refusals": [
						"no passing audit or override"
					],
					"passable": true
				},
				{
					"check": "open-htil",
					"refusals": [
						"open HTIL entry {htilId}"
					],
					"passable": false
				}
			]
		},
		{
			"name": "htil-sla",
			"inputSource": "htil",
			"scope": "open: recording an HTIL entry",
			"checks": [
				{
					"check": "closed-loop",
					"refusals": [
						"loop is closed by Ship; HTIL entry {id} is not recorded"
					],
					"passable": true
				},
				{
					"check": "needs-id",
					"refusals": [
						"HTIL entry needs an id"
					],
					"passable": true
				},
				{
					"check": "needs-owner",
					"refusals": [
						"HTIL entry {id} needs an owner"
					],
					"passable": true
				},
				{
					"check": "duplicate",
					"refusals": [
						"HTIL entry {id} already exists"
					],
					"passable": true
				},
				{
					"check": "step",
					"refusals": [
						"step {stepId} is not in workbook {workbookDigest}",
						"step {stepId} in workbook {workbookDigest} is not a manual check"
					],
					"passable": true
				}
			]
		},
		{
			"name": "quorum",
			"inputSource": "override",
			"scope": "confirmShip: the override decisions a close cites",
			"checks": [
				{
					"check": "gate",
					"refusals": [
						"override {decisionId} requires a clock to check expiry",
						"override {decisionId} needs {required} approvals for quorum ({have} recorded)"
					],
					"passable": true
				}
			]
		},
		{
			"name": "workbook-complete",
			"inputSource": "workbook",
			"scope": "attemptPhase: loop-back attempts carrying a declared workbook",
			"checks": [
				{
					"check": "gate",
					"refusals": [
						"workbook {workbookDigest} is incomplete: steps {stepIds} are not check-passed with evidence attached"
					],
					"passable": true
				}
			]
		},
		{
			"name": "budget-gate",
			"inputSource": "budget",
			"scope": "attemptPhase: Execute attempts, per node",
			"checks": [
				{
					"check": "blocked",
					"refusals": [
						"budget block: Execute attempt for node {nodeId} is blocked by open HTIL entry {entryId} (budget block100 for node {nodeId}); resolve {entryId} to unblock Execute"
					],
					"passable": true
				},
				{
					"check": "scope-cut",
					"refusals": [
						"budget scope-cut: Execute attempt for node {nodeId} is refused; node {nodeId} was cut from scope by budget decision {decisionId}; a cut node does not re-enter this loop"
					],
					"passable": false
				}
			]
		}
	],
	"digest": "b0604fbfb1a04eef20b569250a29f470ce0515733a7d81deddfb74733cf61db0"
};
