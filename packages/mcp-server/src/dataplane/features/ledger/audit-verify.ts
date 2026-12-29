/**
 * CF-LEDGER-07's full verification: one walk of the whole audit chain answers for any number of committed heads. The walk
 * costs seconds of CPU per hundred thousand records, so the server runs it on a worker thread (`divergencesOffThread`).
 */
import { Worker } from "node:worker_threads";
import { KNOWN_BREAKS_PATH, knownBreakPass, loadKnownBreaks, verifyAuditSegments } from "@substrate/audit";

export interface CommittedHead {
	seq: number;
	hash: string;
}

export interface VerifyRequest {
	path: string;
	heads: readonly CommittedHead[];
	breaksPath: string;
}

/**
 * Per head, why the chain on disk no longer extends it, or null. Breaks after a head are not about it, and the reviewed
 * known breaks are excused as audit custody excuses them.
 */
export async function divergences({ path, heads, breaksPath }: VerifyRequest): Promise<(string | null)[]> {
	const known = loadKnownBreaks(breaksPath);
	const wanted = new Set(heads.map((head) => head.seq));
	// A second writer can leave several records at one `seq`.
	const found = new Map<number, string[]>();
	const walk = () =>
		verifyAuditSegments(path, `${path}.checkpoint`, {
			breaks: () => knownBreakPass(known).hooks,
			visit: () => {
				found.clear();
				return (record) => {
					if (!wanted.has(record.seq)) return;
					const hashes = found.get(record.seq);
					if (hashes === undefined) found.set(record.seq, [record.hash]);
					else hashes.push(record.hash);
				};
			},
		});
	let report = await walk();
	// The server appends while this reads, so a line still being written reads as torn; `diverged` is permanent, so a
	// failure that names no record is believed only when a second walk finds it too.
	if (!report.ok && report.brokenAt === undefined) report = await walk();
	return heads.map(({ seq, hash }) => {
		if (!report.ok && (report.brokenAt === undefined || report.brokenAt < 0 || report.brokenAt <= seq)) return report.reason ?? "the chain does not verify";
		const hashes = found.get(seq);
		if (hashes === undefined) return `record ${seq} is gone from the chain`;
		return hashes.includes(hash) ? null : `record ${seq} was rewritten`;
	});
}

/** `divergences` on a worker thread, so the walk does not stall the event loop. */
export function divergencesOffThread(path: string, heads: readonly CommittedHead[], breaksPath = KNOWN_BREAKS_PATH): Promise<(string | null)[]> {
	const request: VerifyRequest = { path, heads, breaksPath };
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./audit-verify-worker.ts", import.meta.url), { workerData: request });
		worker.once("message", resolve);
		worker.once("error", reject);
		// A no-op once the answer has resolved the promise.
		worker.once("exit", (code) => reject(new Error(`the audit verification worker exited with ${code} before answering`)));
	});
}
