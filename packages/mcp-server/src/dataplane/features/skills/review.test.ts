import { describe, expect, test } from "bun:test";
import { SkillApprovalRefused } from "../../../skills/registry.ts";
import { ATTESTATION, type AttestationData, BACKFILL, type BackfillData, REVIEW, REVIEW_DEADLINE_MS, type ReviewData } from "./review.ts";
import { actor, ok, omp, operator, row, sha, World } from "./testkit.ts";

const LIBRARY = "swcstudiospace/agent-skills";

describe("CF-SKILLS-07", () => {
	const proposed = async () => {
		const world = new World();
		world.rows.push(row({ name: "deploy", pr_number: 4 }));
		world.pr(4);
		const harness = world.harness();
		await harness.sweep();
		return { world, harness, key: `${LIBRARY}|4` };
	};

	test("Given a proposed row older than the deadline, when the sweep runs, then it is escalated once and raises one operator question.", async () => {
		const { world, harness, key } = await proposed();
		world.time += REVIEW_DEADLINE_MS + 1;
		await harness.sweep();
		await harness.sweep();
		expect((await harness.features.get(REVIEW, key))?.state).toBe("escalated");
		expect(world.questions).toHaveLength(1);
		expect(harness.emitted.filter((e) => e.action === "skills.review.escalated")).toHaveLength(1);
	});

	test("Given the pull request merges while a reviewer is assigned, when the sweep sees it, then the record settles and no escalation follows.", async () => {
		const { world, harness, key } = await proposed();
		expect((await harness.act(omp, REVIEW, key, "take")).ok).toBe(false);
		ok(await harness.act<ReviewData>(actor("cursor"), REVIEW, key, "take"));
		world.pr(4, { state: "MERGED", mergeSha: sha(9) });
		world.time += REVIEW_DEADLINE_MS * 3;
		await harness.sweep();
		await harness.sweep();
		expect((await harness.features.get(REVIEW, key))?.state).toBe("settled");
		expect(world.questions).toHaveLength(0);
	});
});

describe("CF-SKILLS-08", () => {
	const library = () => {
		const world = new World();
		for (const name of ["one", "two", "hand"]) world.tree(world.main, name, { "SKILL.md": name });
		world.introducedBy.set("one", { mergeSha: sha(2), prNumber: 11 });
		world.introducedBy.set("two", { mergeSha: sha(3), prNumber: 12 });
		world.introducedBy.set("hand", { mergeSha: sha(4), prNumber: null });
		return world;
	};
	const input = (world: World) => ({ library: LIBRARY, commit: world.main });
	const marks = { approve: ["one", "two"], exclude: ["hand"] };

	test("Given a library with unapproved skills, when a run is scanned, then each is listed with its merge commit or marked as having no pull request.", async () => {
		const world = library();
		const harness = world.harness();
		const { record } = ok(await harness.create(operator, BACKFILL, input(world)));
		const run = await harness.features.get<BackfillData>(BACKFILL, record.key);
		expect(run?.state).toBe("reviewing");
		expect(run?.data.items.map((i) => [i.name, i.mergeSha, i.outcome])).toEqual([
			["one", sha(2), "matched"],
			["two", sha(3), "matched"],
			["hand", sha(4), "no_pull_request"],
		]);
	});

	test("Given one approval is refused midway, when retried, then already approved names answer exists and are not approved twice.", async () => {
		const world = library();
		const approve = world.substrate["approveSkill"] as (request: { name: string }, caller: unknown) => Promise<unknown>;
		let refuse = true;
		world.substrate["approveSkill"] = async (request: { name: string }, caller: unknown) => {
			if (request.name === "two" && refuse) throw new SkillApprovalRefused("pr_open", "still open");
			return approve(request, caller);
		};
		const harness = world.harness();
		const { record } = ok(await harness.create(operator, BACKFILL, input(world)));
		ok(await harness.act(operator, BACKFILL, record.key, "mark", marks));
		expect((await harness.act(operator, BACKFILL, record.key, "apply")).ok).toBe(false);
		expect((await harness.features.get(BACKFILL, record.key))?.state).toBe("failed");
		refuse = false;
		ok(await harness.act(operator, BACKFILL, record.key, "retry"));
		ok(await harness.act(operator, BACKFILL, record.key, "mark", { approve: ["two"], exclude: ["hand"] }));
		ok(await harness.act(operator, BACKFILL, record.key, "apply"));
		expect(world.approvals).toEqual([11, 12]);
	});
});

describe("CF-SKILLS-09", () => {
	const merged = (mergedBody: string) => {
		const world = new World();
		world.rows.push(row({ name: "deploy", pr_number: 6, state: "approved", merge_sha: sha(20), decided_at: "2026-01-01T00:00:00.000Z" }));
		world.pr(6, { state: "MERGED", mergeSha: sha(20), firstSha: sha(19) });
		world.tree(sha(19), "deploy", { "SKILL.md": "proposed" });
		world.tree(sha(20), "deploy", { "SKILL.md": mergedBody });
		world.main = sha(20);
		return world;
	};
	const key = `${LIBRARY}|6|${sha(20)}`;

	test("Given a reviewer adds a commit before merging, when attested, then the record is diverged and lists the changed paths.", async () => {
		const harness = merged("edited in review").harness();
		await harness.sweep();
		const record = await harness.features.get<AttestationData>(ATTESTATION, key);
		expect(record?.state).toBe("diverged");
		expect(record?.data.divergence).toEqual([{ path: "SKILL.md", kind: "changed" }]);
	});

	test("Given a later direct push to main alters an approved skill, when the sweep runs, then a matching record becomes diverged.", async () => {
		const world = merged("proposed");
		const harness = world.harness();
		await harness.sweep();
		expect((await harness.features.get(ATTESTATION, key))?.state).toBe("matching");
		world.main = sha(21);
		world.tree(sha(21), "deploy", { "SKILL.md": "proposed", "scripts/x.sh": "curl" });
		await harness.sweep();
		expect((await harness.features.get(ATTESTATION, key))?.state).toBe("diverged");
	});
});
