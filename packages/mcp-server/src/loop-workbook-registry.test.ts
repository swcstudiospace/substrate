/**
 * `loop-workbook-registry`: digest-addressed workbook store over the
 * in-memory driver.
 *
 * Proved here: `put_workbook`/`get_workbook` round trip returns the exact
 * bytes under their SHA-256 digest; a tampered read (stored bytes that no
 * longer match the digest) is refused typed `WorkbookError("corrupt")`
 * instead of serving wrong bytes, and a wrong digest offered on put is
 * refused typed `digest_mismatch` with nothing stored; a redaction-seeded
 * workbook is refused typed `redaction_refused` naming the firing rule,
 * before anything is stored; a duplicate put of the same digest is
 * idempotent; `list_workbooks` returns digests ascending.
 */
import { describe, expect, test } from "bun:test";
import {
	InMemoryWorkbookDriver,
	WorkbookError,
	WorkbookRegistry,
	workbookDigest,
	type WorkbookDriver,
} from "./loop-workbook-registry.ts";

const encoder = new TextEncoder();
const bytes = (text: string): Uint8Array => encoder.encode(text);

/** A driver that stores cleanly until `tamper` is set, then serves mutated bytes. */
class TamperableDriver implements WorkbookDriver {
	readonly inner = new InMemoryWorkbookDriver();
	tamper = false;

	async putIfAbsent(digest: string, data: Uint8Array): Promise<boolean> {
		return this.inner.putIfAbsent(digest, data);
	}

	async read(digest: string): Promise<Uint8Array | null> {
		const stored = await this.inner.read(digest);
		if (stored === null || !this.tamper || stored.length === 0) return stored;
		const mutated = new Uint8Array(stored);
		mutated[0] = (mutated[0] ?? 0) ^ 0xff;
		return mutated;
	}

	async listDigests(): Promise<string[]> {
		return this.inner.listDigests();
	}
}

async function catchWorkbook(run: () => Promise<unknown>): Promise<WorkbookError> {
	let caught: unknown;
	try {
		await run();
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(WorkbookError);
	return caught as WorkbookError;
}

describe("WorkbookRegistry put/get", () => {
	test("round trip verifies by digest", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const content = bytes("alpha workbook v1");
		const digest = workbookDigest(content);

		await expect(registry.put_workbook(digest, content)).resolves.toBe(digest);

		const readBack = await registry.get_workbook(digest);
		expect(readBack).toEqual(content);
		expect(workbookDigest(readBack)).toBe(digest);
	});

	test("read bytes are a copy: mutating them does not change the stored workbook", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const content = bytes("copy isolation check");
		const digest = workbookDigest(content);
		await registry.put_workbook(digest, content);

		const first = await registry.get_workbook(digest);
		first[0] = (first[0] ?? 0) ^ 0xff;

		const second = await registry.get_workbook(digest);
		expect(second).toEqual(content);
	});
});

describe("WorkbookRegistry digest mismatches", () => {
	test("a tampered read is refused typed and serves no bytes", async () => {
		const driver = new TamperableDriver();
		const registry = new WorkbookRegistry(driver);
		const content = bytes("tamper target workbook");
		const digest = workbookDigest(content);
		await registry.put_workbook(digest, content);

		driver.tamper = true;
		const error = await catchWorkbook(() => registry.get_workbook(digest));
		expect(error.rule).toBe("corrupt");
		expect(error.message).toContain(digest);
	});

	test("a wrong digest offered on put is refused typed and nothing is stored", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const content = bytes("real workbook bytes");
		const wrongDigest = workbookDigest(bytes("some other workbook"));

		const error = await catchWorkbook(() => registry.put_workbook(wrongDigest, content));
		expect(error.rule).toBe("digest_mismatch");
		expect(error.message).toContain(wrongDigest);
		expect(await registry.list_workbooks()).toEqual([]);
	});

	test("unknown and malformed digests are refused typed", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const absent = workbookDigest(bytes("never stored"));

		const notFound = await catchWorkbook(() => registry.get_workbook(absent));
		expect(notFound.rule).toBe("not_found");

		const malformed = await catchWorkbook(() => registry.get_workbook("not-a-digest"));
		expect(malformed.rule).toBe("bad_digest");
	});
});

describe("WorkbookRegistry redaction scan", () => {
	test("a redaction-seeded put is refused typed with the rule name, and nothing is stored", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const content = bytes("password: hunter2value");
		const digest = workbookDigest(content);

		const error = await catchWorkbook(() => registry.put_workbook(digest, content));
		expect(error.rule).toBe("redaction_refused");
		expect(error.message).toContain("password");
		// The refusal names the rule, never the seeded value.
		expect(error.message).not.toContain("hunter2value");
		expect(await registry.list_workbooks()).toEqual([]);
	});
});

describe("WorkbookRegistry idempotency and listing", () => {
	test("a duplicate put of the same digest is idempotent", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const content = bytes("duplicate put target");
		const digest = workbookDigest(content);

		await expect(registry.put_workbook(digest, content)).resolves.toBe(digest);
		await expect(registry.put_workbook(digest, content)).resolves.toBe(digest);

		expect(await registry.list_workbooks()).toEqual([digest]);
		expect(await registry.get_workbook(digest)).toEqual(content);
	});

	test("list_workbooks returns the registered digests ascending", async () => {
		const registry = new WorkbookRegistry(new InMemoryWorkbookDriver());
		const contents = ["gamma workbook", "alpha workbook", "beta workbook"].map(bytes);
		const digests = contents.map((content) => workbookDigest(content));

		// Put in non-digest order; the listing must still come back ascending.
		for (const content of contents) {
			await registry.put_workbook(workbookDigest(content), content);
		}

		expect(await registry.list_workbooks()).toEqual([...digests].sort());
	});
});
