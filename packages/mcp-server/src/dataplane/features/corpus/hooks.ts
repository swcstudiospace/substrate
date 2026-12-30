/**
 * The doors the server's corpus paths call: what a plan reports, what an ingest may apply, and what it did. Each step is
 * independent, so a record that cannot be written never fails the ingest.
 */
import type { CorpusDocument, CorpusIngestResponse, SkipReason } from "@substrate/corpus";
import { findingRules } from "../../../docs-ingest.ts";
import { canonicalProjectionBody, parseProjectionHeader, projectionDriftFindings } from "../../../corpus/ingest.ts";
import type { ManifestRow } from "../../../corpus/store.ts";
import type { Surface } from "../../../types.ts";
import { walkRecords, type ServerContext } from "../../engine/types.ts";
import { HOLD, oweDelete, overThreshold, type HoldData } from "./deletes.ts";
import { DRIFT, driftBaseline, driftPrefix, type DriftData } from "./drift-extract.ts";
import { activeRow, docKey, grantedTo, groupByRepo, hostOf, type CorpusHost } from "./host.ts";
import { recordRefusal } from "./refusal-rescan.ts";
import { REGRESSION, regressionKey, type RegressionData } from "./regression-root.ts";
import { SKIP, skipKey, type SkipData } from "./skip-sync.ts";

export interface PathRef {
	readonly repo: string;
	readonly path: string;
}

export interface PlanReport {
	/** Paths the scan read and reported. */
	readonly entries: readonly PathRef[];
	/** Absent when the request carries no skip list: nothing then says a held path is gone. */
	readonly skipped?: readonly (PathRef & { readonly reason: SkipReason })[] | undefined;
	/** The tombstones the plan is about to offer. */
	readonly tombstones: readonly PathRef[];
	/** Repositories the scan read completely. */
	readonly covered: readonly string[];
}

/** Tries one bookkeeping step; a failure is left to the next ingest, plan or sweep. */
async function attempt(step: () => Promise<void>): Promise<void> {
	try {
		await step();
	} catch (cause) {
		process.stderr.write(`[substrate] corpus bookkeeping failed: ${cause instanceof Error ? cause.message.slice(0, 200) : "unknown"}\n`);
	}
}

/** Whether an unsettled bulk removal holds the path, or an operator discarded the removal of this content of it. */
async function heldByRemoval(context: ServerContext, repo: string): Promise<(path: string, sha256: string) => boolean> {
	const paths = new Set<string>();
	const discarded = new Set<string>();
	for await (const record of walkRecords<HoldData>(context, HOLD, { repo, state: ["held", "approved", "discarded"] })) {
		for (const [index, path] of record.data.paths.entries()) {
			if (record.state === "discarded") discarded.add(`${path}\n${record.data.shas[index]}`);
			else paths.add(path);
		}
	}
	return (path, sha256) => paths.has(path) || discarded.has(`${path}\n${sha256}`);
}

/**
 * Holds a repository's tombstones when they exceed the bound, and keeps paths already held or ruled to stay out of the
 * plan or ingest. Returns the document keys not to tombstone. A hold that cannot be recorded still withholds.
 *
 * `skipped` is the request's skip list, null when it carries none: a path held as skipped is let go only by a scan that
 * says what it skipped and does not name it.
 */
async function withholdRemovals(context: ServerContext, host: CorpusHost, tombstones: readonly PathRef[], skipped: ReadonlySet<string> | null, surface: Surface): Promise<Set<string>> {
	const withheld = new Set<string>();
	const byRepo = groupByRepo(tombstones);
	for (const [repo, entries] of byRepo) {
		const rows = (await host.store.rowsForRepos([repo])).filter((row) => row.state === "active");
		const active = new Map(rows.map((row) => [row.path, row]));
		let remaining: ManifestRow[] = [];
		try {
			const held = await heldByRemoval(context, repo);
			for (const { path } of entries) {
				const row = active.get(path);
				if (row === undefined) continue;
				const skip = await context.features.get<SkipData>(SKIP, skipKey(repo, path, row.sha256));
				const scannedAway = skipped !== null && !skipped.has(docKey(repo, path));
				if (held(path, row.sha256) || skip?.state === "kept" || (skip?.state === "held" && !scannedAway)) withheld.add(docKey(repo, path));
				else remaining.push(row);
			}
		} catch {
			remaining = entries.flatMap((entry) => active.get(entry.path) ?? []);
		}
		if (!overThreshold(remaining.length, rows.length)) continue;
		for (const row of remaining) withheld.add(docKey(repo, row.path));
		await attempt(async () => {
			const request = { manifestVersion: await host.store.manifestVersion(), activeBefore: rows.length, requestedBy: surface };
			const outcome = await context.features.create(HOLD, { repo, rows: remaining.map((row) => ({ path: row.path, sha256: row.sha256 })), ...request });
			// The same removal asked again after its record ended: it waits for a new ruling.
			if (outcome.ok && outcome.replayed && (outcome.record.state === "lapsed" || outcome.record.state === "applied")) await context.features.act(HOLD, outcome.record.key, "rehold", request);
		});
	}
	return withheld;
}

/** A plan request arrived. Returns the document keys whose tombstones the reply must leave out. */
export async function notePlan(context: ServerContext, report: PlanReport, surface: Surface): Promise<ReadonlySet<string>> {
	const host = hostOf(context);
	const withheld = new Set<string>();
	if (host === null) return withheld;
	const present = groupByRepo(report.entries);
	const skipped = report.skipped === undefined ? null : new Set(report.skipped.map((entry) => docKey(entry.repo, entry.path)));
	for (const entry of report.skipped ?? []) {
		if (!grantedTo(context, surface, entry.repo)) continue;
		// Withheld first: if the hold cannot be recorded, a skipped path's tombstone is still refused.
		withheld.add(docKey(entry.repo, entry.path));
		await attempt(async () => {
			const row = await activeRow(host, entry.repo, entry.path);
			if (row === null) return;
			const key = skipKey(entry.repo, entry.path, row.sha256);
			const known = await context.features.get(SKIP, key);
			if (known === null) await context.features.create(SKIP, { repo: entry.repo, path: entry.path, contentSha256: row.sha256, reason: entry.reason, reportedBy: surface });
			else await context.features.act(SKIP, key, "rehold", { reason: entry.reason, reportedBy: surface });
		});
	}
	for (const repo of report.covered) {
		if (!grantedTo(context, surface, repo)) continue;
		const paths = new Set((present.get(repo) ?? []).map((entry) => entry.path));
		await attempt(async () => {
			for await (const record of walkRecords<HoldData>(context, HOLD, { repo, state: "held" })) await context.features.act(HOLD, record.key, "lapse", { present: [...paths] });
		});
	}
	const rest = report.tombstones.filter((entry) => !withheld.has(docKey(entry.repo, entry.path)));
	for (const key of await withholdRemovals(context, host, rest, skipped, surface)) withheld.add(key);
	return withheld;
}

export interface Gate<D extends CorpusDocument> {
	readonly documents: D[];
	readonly tombstones: PathRef[];
	/** Documents and tombstones the ingest must answer `refused` with this reason. */
	readonly refused: (PathRef & { readonly reason: "version-regression" | "removal-held" })[];
	/** The active rows as they were before the ingest, by document key, for {@link afterIngest}. */
	readonly before: ReadonlyMap<string, ManifestRow>;
	readonly regressionCheck: "done" | "skipped";
}

/** Whether an offered document may replace the served one; a replaced version offered again is held. */
async function regresses(context: ServerContext, host: CorpusHost, row: ManifestRow, document: CorpusDocument, surface: Surface): Promise<boolean> {
	if ((await host.versions.seen(document.repo, document.path, document.sha256)) === null) return false;
	const input = {
		repo: document.repo,
		path: document.path,
		heldSha256: row.sha256,
		offeredSha256: document.sha256,
		offeredCommit: document.commit ?? null,
		offeredBy: surface,
	};
	const key = regressionKey(input);
	const known = await context.features.get<RegressionData>(REGRESSION, key);
	if (known === null) await context.features.create(REGRESSION, input);
	else if (known.state === "accepted") return false;
	else if (known.state === "rejected" || known.state === "lapsed") await context.features.act(REGRESSION, key, "rehold", { offeredCommit: input.offeredCommit, offeredBy: surface });
	return true;
}

export async function gateIngest<D extends CorpusDocument>(context: ServerContext, request: { documents: readonly D[]; tombstones: readonly PathRef[]; skipped?: readonly PathRef[] | undefined }, surface: Surface): Promise<Gate<D>> {
	const host = hostOf(context);
	const before = new Map<string, ManifestRow>();
	const refused: Gate<D>["refused"] = [];
	if (host === null) return { documents: [...request.documents], tombstones: [...request.tombstones], refused, before, regressionCheck: "skipped" };
	const skipped = request.skipped === undefined ? null : new Set(request.skipped.map((entry) => docKey(entry.repo, entry.path)));
	// A path the request itself lists as skipped is never removed by it.
	const withheld = await withholdRemovals(context, host, request.tombstones.filter((entry) => skipped?.has(docKey(entry.repo, entry.path)) !== true), skipped, surface);
	for (const key of skipped ?? []) withheld.add(key);
	const tombstones: PathRef[] = [];
	for (const entry of request.tombstones) {
		const key = docKey(entry.repo, entry.path);
		const row = await activeRow(host, entry.repo, entry.path);
		if (row !== null) before.set(key, row);
		if (withheld.has(key)) refused.push({ repo: entry.repo, path: entry.path, reason: "removal-held" });
		else tombstones.push(entry);
	}
	const documents: D[] = [];
	let regressionCheck: Gate<D>["regressionCheck"] = "done";
	for (const document of request.documents) {
		const row = await activeRow(host, document.repo, document.path);
		if (row !== null) before.set(docKey(document.repo, document.path), row);
		let held = false;
		if (row !== null && row.sha256 !== document.sha256) {
			try {
				held = await regresses(context, host, row, document, surface);
			} catch {
				regressionCheck = "skipped";
			}
		}
		if (held) refused.push({ repo: document.repo, path: document.path, reason: "version-regression" });
		else documents.push(document);
	}
	return { documents, tombstones, refused, before, regressionCheck };
}

/** Opens, reopens or clears the path's drift finding from the content the manifest just recorded. */
async function noteDrift(context: ServerContext, document: CorpusDocument): Promise<void> {
	const header = parseProjectionHeader(document.body);
	const baseline = await driftBaseline(context, document.repo, document.path);
	const findings = projectionDriftFindings({
		repo: document.repo,
		path: document.path,
		canonical: canonicalProjectionBody(document.body),
		claim: header.checksum,
		observedSeq: header.seq,
		priorSeq: baseline,
	});
	const [known] = await context.features.list<DriftData>(DRIFT, { keyPrefix: driftPrefix(document.repo, document.path), limit: 1 });
	if (findings.length === 0) {
		if (known?.state === "open") await context.features.act(DRIFT, known.key, "clear", {});
		return;
	}
	const input = {
		repo: document.repo,
		path: document.path,
		contentSha256: document.sha256,
		findings: findings.map(({ field, expectedPrefix, actualPrefix }) => ({ field, expectedPrefix, actualPrefix })),
		seq: baseline === null && header.seq === null ? null : Math.max(baseline ?? 0, header.seq ?? 0),
	};
	if (known === undefined) await context.features.create(DRIFT, input);
	else if (known.state !== "open") await context.features.act(DRIFT, known.key, "reopen", input);
}

/** An ingest answered: records what it replaced, refused, left drifted and still owes the plane. */
export async function afterIngest(context: ServerContext, documents: readonly CorpusDocument[], response: Pick<CorpusIngestResponse, "results">, before: ReadonlyMap<string, ManifestRow>): Promise<void> {
	const host = hostOf(context);
	if (host === null) return;
	const sent = new Map(documents.map((document) => [docKey(document.repo, document.path), document]));
	for (const result of response.results) {
		const key = docKey(result.repo, result.path);
		const document = sent.get(key);
		const prior = before.get(key);
		if (result.status === "refused" && document !== undefined) {
			const reason = result.reason ?? "refused";
			await attempt(() => recordRefusal(context, { repo: result.repo, path: result.path, contentSha256: document.sha256, reason, rules: reason === "secret-findings" ? findingRules(document.body) : [] }));
		}
		if (document !== undefined && (result.status === "ingested" || result.status === "unchanged" || result.status === "updated")) await attempt(() => noteDrift(context, document));
		if (result.status === "ingested" && document !== undefined && prior !== undefined && prior.sha256 !== document.sha256) {
			await attempt(() => host.versions.record({ repo: result.repo, path: result.path, contentSha256: prior.sha256, commit: prior.commit, replacedAt: context.deps.now().toISOString() }));
			// An accepted revert is spent once its content is written.
			await attempt(async () => {
				await context.features.act(REGRESSION, regressionKey({ repo: result.repo, path: result.path, heldSha256: prior.sha256, offeredSha256: document.sha256 }), "lapse", {});
			});
		}
		// A held skip whose tombstone was let through: a covered scan reported the path neither present nor skipped.
		if (result.status === "tombstoned" && prior !== undefined) {
			await attempt(async () => {
				const key = skipKey(result.repo, result.path, prior.sha256);
				if ((await context.features.get<SkipData>(SKIP, key))?.state === "held") await context.features.act(SKIP, key, "remove", { note: "a later covered plan no longer reports the path" });
			});
		}
		// The old plane copy of a changed, renamed or removed document is owed whenever it is still there unreferenced.
		const old = result.status === "failed" && result.reason === "delete-failed" ? result.documentId : result.status === "ingested" ? prior?.documentId : null;
		if (old === undefined || old === null || (result.status === "ingested" && old === result.documentId)) continue;
		await attempt(async () => {
			if ((await host.store.activeReferences(old)) > 0 && result.status === "ingested") return;
			if (result.status === "ingested" && (await host.plane.lookupDocument(old)) === "absent") return;
			await oweDelete(context, { documentId: old, origin: result.status === "ingested" ? "superseded" : document === undefined ? "tombstone" : "renamed", dataset: "corpus", lastReason: "delete-failed" });
		});
	}
}
