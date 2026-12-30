/**
 * The closed-vocabulary lock (Phase 17, FOUND-02).
 *
 * `EVENT_KINDS` is the closed set of 12, in order; `SURFACES` is the 12 original
 * surfaces (incl. `zcode` after `rivet-agentos`) plus the 30 swarm surfaces (42),
 * then `duet`, then the reviewed `corpus` system surface for the corpus
 * pipeline (owner ruling 2026-12-25), exactly one reviewed system surface,
 * `substrate`, for host jobs (operator decision 2026-10-08), then `muse-agent`,
 * Muse's dedicated F2 agent surface (owner commission 2026-12-29), then
 * `anonymous`, the untokened live-steering surface (ADR 0036, owner
 * instruction 2026-12-29), then the 16 guest seats — 63 in order.
 * A later PR that widens either enum has to edit these literals in the same
 * diff, alongside `docs/event-vocabulary.md` and the plan 17-03 baseline
 * check. Runs in plain `bun test`, so every phase's normal verification
 * already catches a change.
 */
import { describe, expect, test } from "bun:test";
import { EVENT_KINDS, SURFACES } from "./types.ts";

describe("the closed event vocabulary", () => {
	test("EVENT_KINDS is the v1.2 literal of 12, in order", () => {
		expect([...EVENT_KINDS]).toEqual([
			"session.start",
			"prompt",
			"claim",
			"tool.call",
			"file.edit",
			"shell",
			"commit",
			"pr",
			"handoff",
			"session.end",
			"note",
			"warning",
		]);
	});

	test("SURFACES is the closed literal list, guest seats last, in order", () => {
		expect([...SURFACES]).toEqual([
			"claude-code",
			"cursor",
			"hermes",
			"omp",
			"muse",
			"grok-build",
			"grok-bot",
			"codex",
			"opencode",
			"pi",
			"rivet-agentos",
			"zcode",
			"swarm-a01-orch",
			"swarm-a02-req",
			"swarm-a03-arch",
			"swarm-a04-uxd",
			"swarm-a05-be",
			"swarm-a06-fe",
			"swarm-a07-data",
			"swarm-a08-qa",
			"swarm-a09-rev",
			"swarm-a10-sec",
			"swarm-a11-devops",
			"swarm-a12-rel",
			"swarm-a13-obs",
			"swarm-a14-maint",
			"swarm-a15-doc",
			"swarm-a16-cloud",
			"swarm-a17-plat",
			"swarm-a18-supply",
			"swarm-a19-event",
			"swarm-a20-finops",
			"swarm-a21-k8s",
			"swarm-a22-gitops",
			"swarm-a23-mesh",
			"swarm-a24-ksec",
			"swarm-a25-resil",
			"swarm-a26-sol",
			"swarm-a27-audit",
			"swarm-a28-chain",
			"swarm-a29-dapp",
			"swarm-a30-custody",
			"duet",
			"corpus",
			"delta",
			"substrate",
			"muse-agent",
			"anonymous",
			"guest-01",
			"guest-02",
			"guest-03",
			"guest-04",
			"guest-05",
			"guest-06",
			"guest-07",
			"guest-08",
			"guest-09",
			"guest-10",
			"guest-11",
			"guest-12",
			"guest-13",
			"guest-14",
			"guest-15",
			"guest-16",
		]);
	});
});
