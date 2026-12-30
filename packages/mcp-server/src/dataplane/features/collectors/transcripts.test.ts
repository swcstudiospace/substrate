/** Acceptance of CF-COLLECTORS-09 and 10. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { uploadTranscript } from "../../../../../collectors/src/plane.ts";
import { loadConfig } from "../../../config.ts";
import { cursor, operator, planeOf, setup, type Setup } from "./testkit.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function custody(): Setup {
	const dir = mkdtempSync(join(tmpdir(), "collectors-transcripts-"));
	dirs.push(dir);
	return setup({ config: { artefacts: { ...loadConfig({}).artefacts, enabled: true, dir } } });
}

const sha = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");
const upload = (s: Setup, text: string) => uploadTranscript(planeOf(s, cursor), { conversationId: "conv-12345678", host: "h1", text }, Date.now() + 10_000);
const read = async (s: Setup, key: string) => {
	const answer = await s.harness.query(operator, "CF-COLLECTORS-09", "content", { key });
	return answer.ok ? (answer.result as { text?: string; sha256?: string }) : {};
};
const offer = async (s: Setup) => {
	const made = await s.harness.create(cursor, "CF-COLLECTORS-09", { conversationId: "conv-12345678", host: "h1", sha256: sha("onetwo"), bytes: 6, chunks: 2 });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
};

test("Given a held transcript, when a permitted surface on another host asks by its reference, then it receives the redacted bytes matching the sha256.", async () => {
	const s = custody();
	const key = await upload(s, "line one\nline two\n");
	expect(key).not.toBeNull();
	const found = await read(s, key ?? "");
	expect(found.text).toBe("line one\nline two\n");
	expect(sha(found.text ?? "")).toBe(found.sha256 ?? "");
});

test("Given a chunk arrives twice and one never arrives, when the deadline passes, then nothing is reported held.", async () => {
	const s = custody();
	const key = await offer(s);
	for (let times = 0; times < 2; times += 1) expect((await s.harness.act(cursor, "CF-COLLECTORS-09", key, "upload", { index: 0, text: "one" })).ok).toBe(false);
	s.time.advance(3601);
	await s.harness.sweep();
	expect((await s.harness.features.get("CF-COLLECTORS-09", key))?.state).toBe("expired");
});

test("Given erasure, when a late chunk arrives, then it is refused.", async () => {
	const s = custody();
	const key = await offer(s);
	await s.harness.act(cursor, "CF-COLLECTORS-09", key, "erase", { reason: "asked" });
	const late = await s.harness.act(cursor, "CF-COLLECTORS-09", key, "upload", { index: 0, text: "one" });
	expect(late.ok ? "" : late.code).toBe("dataplane.wrong-state");
});

const revision = (s: Setup, text: string) => s.harness.features.get<{ divergedAtByte: number | null }>("CF-COLLECTORS-10", `conv-12345678|${sha(text)}`);

test("Given a transcript that grew, when the next stop uploads it, then the revision extends and earlier bytes remain readable.", async () => {
	const s = custody();
	const first = await upload(s, "a\nb\n");
	await upload(s, "a\nb\nc\n");
	expect((await revision(s, "a\nb\nc\n"))?.state).toBe("extends");
	expect((await read(s, first ?? "")).text).toBe("a\nb\n");
});

test("Given history edited in place, when uploaded, then it is diverged with the first differing byte and both revisions are kept.", async () => {
	const s = custody();
	const first = await upload(s, "a\nb\n");
	const second = await upload(s, "a\nX\nc\n");
	const found = await revision(s, "a\nX\nc\n");
	expect(found?.state).toBe("diverged");
	expect(found?.data.divergedAtByte).toBe(2);
	expect((await read(s, first ?? "")).text).toBe("a\nb\n");
	expect((await read(s, second ?? "")).text).toBe("a\nX\nc\n");
});

test("with the artefact store off, erasure is refused rather than recorded while the bytes remain", async () => {
	const dir = mkdtempSync(join(tmpdir(), "collectors-transcripts-"));
	dirs.push(dir);
	const artefacts = { ...loadConfig({}).artefacts, enabled: true, dir };
	const s = setup({ config: { artefacts } });
	const key = await offer(s);
	artefacts.enabled = false;
	expect((await s.harness.act(cursor, "CF-COLLECTORS-09", key, "erase", { reason: "asked" })).ok).toBe(false);
});
