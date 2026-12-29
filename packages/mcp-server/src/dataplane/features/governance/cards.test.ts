import { expect, test } from "bun:test";
import type { ReviewedCard } from "./cards.ts";
import { sha256 } from "./common.ts";
import { codex, omp, stateOf, world } from "./testkit.ts";

const C = "CF-GOVERNANCE-16";

function fixture() {
	const w = world({ config: { handoffKeys: new Map([["k1", "test-signing-key"]]), handoffKeyId: "k1" } });
	const teach = async (slug: string) => {
		const entry = w.write({ scope: "agent:omp", writer: "omp", subject: `teachable:${slug}`, text: `lesson ${slug}` });
		w.teachables.push(entry);
		const digest = sha256(entry.text);
		await w.harness.create(omp, C, { surface: "omp", memoryId: entry.id, contentDigest: digest });
		return { entry, digest, key: `omp|${entry.id}|${digest}` };
	};
	const card = async () => {
		const reply = await w.harness.query(codex, C, "card", { surface: "omp" });
		return reply.ok ? (reply.result as ReviewedCard) : undefined;
	};
	return { w, teach, card };
}

test("Given an unreviewed teachable under enforcement, when the card is fetched, then it is not listed as endorsed.", async () => {
	const { teach, card } = fixture();
	await teach("one");
	expect((await card())?.skills).toEqual([]);
});

test("Given the author endorses its own teachable, then it is refused.", async () => {
	const { w, teach } = fixture();
	const { key, digest } = await teach("one");
	expect((await w.harness.act(omp, C, key, "endorse", { contentDigest: digest })).ok).toBe(false);
	expect(await stateOf(w, C, key)).toBe("proposed");
});

test("Given a teachable is forgotten while a revision is being signed, then the next revision omits it and the number only increases.", async () => {
	const { w, teach, card } = fixture();
	const first = await teach("one");
	const second = await teach("two");
	await w.harness.act(codex, C, first.key, "endorse", { contentDigest: first.digest });
	const before = (await card())?.revision;
	expect(before?.skillIds).toEqual([first.entry.id]);
	first.entry.superseded_by = "forgotten";
	await w.harness.act(codex, C, second.key, "endorse", { contentDigest: second.digest });
	await w.harness.sweep();
	const next = (await card())?.revision;
	expect(next?.skillIds).toEqual([second.entry.id]);
	expect(next?.revision).toBeGreaterThan(before?.revision ?? 0);
});
