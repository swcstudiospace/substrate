import { describe, expect, test } from "bun:test";
import { SKILLS_FEATURES } from "../../catalogue/skills.ts";
import { SKILLS_MODULES } from "./index.ts";
import { CONTEST, type ContestData, REFERENCE, type ReferenceData, SIMILARITY, type SimilarityData } from "./proposals.ts";
import { cursor, ok, omp, operator, row, second, sha, sha64, skillMd, World } from "./testkit.ts";

test("the actions of every skills feature are exactly its catalogue transitions", () => {
	for (const spec of SKILLS_FEATURES) {
		const module = SKILLS_MODULES.find((candidate) => candidate.id === spec.id);
		const moves = Object.values(module?.actions ?? {}).flatMap((entry) => entry.from.map((from) => `${from}->${entry.to}`));
		const wanted = spec.transitions.map((line) => line.split(" ")[0] ?? "");
		expect({ id: spec.id, moves: [...new Set(moves)].sort() }).toEqual({ id: spec.id, moves: [...new Set(wanted)].sort() });
	}
});

async function contested() {
	const world = new World();
	world.rows.push(row({ name: "deploy", pr_number: 1 }), row({ name: "deploy", pr_number: 2, proposed_by: "cursor" }));
	world.pr(1, { files: ["deploy/SKILL.md", "deploy/scripts/a.sh"] });
	world.pr(2, { files: ["deploy/SKILL.md"] });
	const harness = world.harness();
	const created = ok(await harness.create<ContestData>(omp, CONTEST, { library: "swcstudiospace/agent-skills", name: "deploy" }));
	return { world, harness, key: created.record.key };
}

describe("CF-SKILLS-01", () => {
	test("Given two open proposals overlaying one skill, when the second is recorded, then the record is contested and lists the overlapping paths.", async () => {
		const { harness, key } = await contested();
		const record = await harness.features.get<ContestData>(CONTEST, key);
		expect(record?.state).toBe("contested");
		expect(record?.data.overlapping).toEqual(["deploy/SKILL.md"]);
	});

	test("Given two operators rule at once, when both rulings arrive, then one applies and the other is refused as a conflict.", async () => {
		const { world, harness, key } = await contested();
		world.pr(2, { state: "CLOSED" });
		const rulings = await Promise.all([operator, second].map((by) => harness.act(by, CONTEST, key, "resolve", { winnerPr: 1, reason: "first" })));
		expect(rulings.filter((r) => r.ok)).toHaveLength(1);
		expect(rulings.find((r) => !r.ok)).toMatchObject({ code: "dataplane.conflict" });
	});
});

describe("CF-SKILLS-02", () => {
	const BODY = "Restart the worker queue, drain pending messages, verify consumer offsets and reopen traffic gradually.";
	const world = () => {
		const made = new World();
		made.tree(made.main, "drain-queue", { "SKILL.md": skillMd("drain-queue", BODY) });
		made.rows.push(row({ name: "queue-restart", pr_number: 5 }));
		made.pr(5);
		made.tree(sha(1005), "queue-restart", { "SKILL.md": skillMd("queue-restart", `${BODY} Then watch.`) });
		return made;
	};
	const input = { name: "queue-restart", prNumber: 5, contentSha256: sha64(5) };

	test("Given a proposal that rewords an existing skill under a new name, when it is scored, then it is suspected and names that neighbour.", async () => {
		const harness = world().harness();
		ok(await harness.create(omp, SIMILARITY, input));
		const record = await harness.features.get<SimilarityData>(SIMILARITY, "queue-restart");
		expect(record?.state).toBe("suspected");
		expect(record?.data.neighbours.map((n) => n.neighbour)).toEqual(["drain-queue"]);
		expect((await harness.act(omp, SIMILARITY, "queue-restart", "rule", { neighbour: "drain-queue", verdict: "distinct" })).ok).toBe(false);
		ok(await harness.act(cursor, SIMILARITY, "queue-restart", "rule", { neighbour: "drain-queue", verdict: "duplicate" }));
	});

	test("Given TEI is unreachable, when a proposal arrives, then it is opened as before and the record remains pending rather than unique.", async () => {
		const made = world();
		made.teiDown = true;
		const harness = made.harness();
		ok(await harness.create(omp, SIMILARITY, input));
		await harness.sweep();
		expect((await harness.features.get(SIMILARITY, "queue-restart"))?.state).toBe("pending");
	});
});

describe("CF-SKILLS-03", () => {
	const check = async (files: Record<string, string>) => {
		const world = new World();
		world.rows.push(row({ name: "release", pr_number: 7 }));
		world.pr(7);
		world.tree(sha(1007), "release", files);
		const harness = world.harness();
		ok(await harness.create(omp, REFERENCE, { name: "release", prNumber: 7, contentSha256: sha64(7) }));
		return harness.features.get<ReferenceData>(REFERENCE, "release");
	};

	test("Given a SKILL.md naming scripts/run.sh that neither the proposal nor main holds, when checked, then it is broken with file, line and target.", async () => {
		const record = await check({ "SKILL.md": "# Release\n\nRun `scripts/run.sh` first.\n" });
		expect(record?.state).toBe("broken");
		expect(record?.data.broken).toEqual([{ file: "SKILL.md", line: 3, target: "scripts/run.sh", kind: "missing_file" }]);
	});

	test("Given the removal list deletes a file the unchanged SKILL.md still names, when checked, then it is broken.", async () => {
		// The proposed tree is main's, less the removed reference.
		const record = await check({ "SKILL.md": "See [the guide](references/guide.md).\n", "references/other.md": "x" });
		expect(record?.state).toBe("broken");
		expect(record?.data.broken.map((b) => b.target)).toEqual(["references/guide.md"]);
	});
});
