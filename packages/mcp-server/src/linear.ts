/**
 * Linear GraphQL client for the claim mirror (MIRROR-01).
 *
 * Every call is timed out and every failure is thrown as a LinearError for the
 * mirror to turn into a warning event: Linear being slow or down must never
 * block or undo a lease decision. Labels are only ever changed additively —
 * there is deliberately no way to send `labelIds` (which overwrites) through
 * this client.
 *
 * States are resolved by type through the issue's own team, ordered by
 * `position` (D23-06): first `started` is the lowest-position `started` state,
 * first `unstarted` the lowest-position `unstarted` state. In Review is the one
 * exception, resolved by name among `started` states. The substrate never
 * resolves or sends a `completed` (Done) state id — only the
 * hermes-linear-connector DoD gate moves an issue to Done.
 *
 * A leaf module: imports nothing from service.ts, index-store.ts or lease.ts.
 */

import { z } from "zod";

const DEFAULT_TIMEOUT_MS = 5000;
export const LINEAR_API_URL = "https://api.linear.app/graphql";

export class LinearError extends Error {}

export interface LinearState {
	id: string;
	name: string;
	type: string;
	position: number;
}

export interface IssueContext {
	id: string;
	identifier: string;
	team: { id: string; key: string; states: LinearState[] };
	labels: Array<{ id: string; name: string }>;
	comments: string[];
}

/** The lowest-position `started` state of the issue's own team. Never a `completed` state. */
export function firstStartedStateId(ctx: IssueContext): string {
	const candidates = ctx.team.states.filter((s) => s.type === "started").sort((a, b) => a.position - b.position);
	const state = candidates[0];
	if (!state) throw new LinearError(`team ${ctx.team.key} has no started state`);
	if (state.type === "completed") throw new LinearError(`refusing to resolve a completed state in team ${ctx.team.key}`);
	return state.id;
}

/** The lowest-position `unstarted` state of the issue's own team. Never a `completed` state. */
export function firstUnstartedStateId(ctx: IssueContext): string {
	const candidates = ctx.team.states.filter((s) => s.type === "unstarted").sort((a, b) => a.position - b.position);
	const state = candidates[0];
	if (!state) throw new LinearError(`team ${ctx.team.key} has no unstarted state`);
	if (state.type === "completed") throw new LinearError(`refusing to resolve a completed state in team ${ctx.team.key}`);
	return state.id;
}

/**
 * The `started` state named "In Review" (case-insensitive) in the issue's own
 * team. Its absence is a mirror failure, never a fallback to another state —
 * and never a `completed` state.
 */
export function inReviewStateId(ctx: IssueContext): string {
	const state = ctx.team.states.find((s) => s.type === "started" && s.name.toLowerCase() === "in review");
	if (!state) throw new LinearError(`team ${ctx.team.key} has no started state named "In Review"`);
	if (state.type === "completed") throw new LinearError(`refusing to resolve a completed state in team ${ctx.team.key}`);
	return state.id;
}

/** The GraphQL envelope; `data` is checked against the query's own schema. */
const GRAPHQL_RESPONSE = z.object({
	data: z.unknown().optional(),
	errors: z.array(z.object({ message: z.unknown().optional() })).nullish(),
});

// What each query reads of its answer. Unlisted fields are ignored.
const NODE_ID = z.object({ id: z.string() });
const NAMED_NODE = z.object({ id: z.string(), name: z.string() });
const SUCCESS = z.object({ success: z.boolean() });

const ISSUE_CONTEXT = z.object({
	issue: z
		.object({
			id: z.string(),
			identifier: z.string(),
			team: z.object({
				id: z.string(),
				key: z.string(),
				states: z.object({ nodes: z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), position: z.number() })) }),
			}),
			labels: z.object({ nodes: z.array(NAMED_NODE) }),
			comments: z.object({ nodes: z.array(z.object({ body: z.string() })) }),
		})
		.nullable(),
});
const ISSUE_STATE = z.object({ issue: z.object({ state: z.object({ name: z.string(), type: z.string() }) }).nullable() });
const ISSUE_TEXT = z.object({ issue: z.object({ identifier: z.string(), title: z.string(), description: z.string().nullable() }).nullable() });
const LABEL_CREATE = z.object({ issueLabelCreate: z.object({ success: z.boolean(), issueLabel: NODE_ID.nullish() }) });
const LABELS = z.object({ issueLabels: z.object({ nodes: z.array(z.object({ id: z.string(), name: z.string(), team: NODE_ID.nullable() })) }) });
const ISSUE_UPDATE = z.object({ issueUpdate: SUCCESS });
const COMMENT_CREATE = z.object({ commentCreate: SUCCESS });
const ISSUE_CREATE = z.object({
	issueCreate: z.object({ success: z.boolean(), issue: z.object({ id: z.string(), identifier: z.string() }).nullish() }),
});
/** One page of an issue's relations as the `IssueRelations` query reads it. */
const ISSUE_RELATIONS = z.object({
	issue: z
		.object({
			id: z.string(),
			identifier: z.string(),
			relations: z.object({
				nodes: z.array(z.object({ id: z.string(), type: z.string(), relatedIssue: NODE_ID.nullable() })),
				pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
			}),
		})
		.nullable(),
});
const RELATION_CREATE = z.object({ issueRelationCreate: SUCCESS });
const RELATION_DELETE = z.object({ issueRelationDelete: SUCCESS });

/** An issue as `issueRelations` reads it: its UUID, identifier, and every relation it is the source of. */
export interface IssueRelation {
	id: string;
	type: string;
	relatedIssueId: string;
}

export interface IssueRelations {
	id: string;
	identifier: string;
	relations: IssueRelation[];
}

export class LinearClient {
	private readonly fetchImpl: typeof fetch;
	private readonly timeoutMs: number;
	private readonly endpoint: string;
	/** `teamId:name` → label id, for the process lifetime. Labels are not renamed under us in practice. */
	private readonly labelCache = new Map<string, string>();

	constructor(
		private readonly apiKey: string,
		opts?: { fetchImpl?: typeof fetch; timeoutMs?: number; endpoint?: string },
	) {
		this.fetchImpl = opts?.fetchImpl ?? fetch;
		this.timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.endpoint = (opts?.endpoint ?? LINEAR_API_URL).replace(/\/+$/, "");
	}

	/** One GraphQL POST. Error messages carry status and response text, never the key or request headers. */
	async graphql<T>(query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
		let response: Response;
		try {
			response = await this.fetchImpl(this.endpoint, {
				method: "POST",
				// Linear personal API keys go in raw; a `Bearer ` prefix is for OAuth tokens and is rejected.
				headers: { Authorization: this.apiKey, "Content-Type": "application/json" },
				body: JSON.stringify({ query, variables }),
				signal: AbortSignal.timeout(this.timeoutMs),
			});
		} catch (cause) {
			throw new LinearError(`linear unreachable: ${cause instanceof Error ? cause.message : String(cause)}`);
		}

		const text = await response.text();
		if (!response.ok) throw new LinearError(`linear ${response.status}: ${text.slice(0, 200)}`);

		let json: unknown;
		try {
			json = JSON.parse(text);
		} catch {
			throw new LinearError(`linear returned non-JSON: ${text.slice(0, 200)}`);
		}
		const envelope = GRAPHQL_RESPONSE.safeParse(json);
		if (!envelope.success) throw new LinearError(`linear returned an unexpected body: ${text.slice(0, 200)}`);
		const body = envelope.data;
		if (body.errors?.length) {
			const messages = body.errors.map((e) => e.message ?? "unknown error").join("; ");
			throw new LinearError(`linear: ${messages.slice(0, 200)}`);
		}
		if (!body.data) throw new LinearError("linear returned no data");
		const data = schema.safeParse(body.data);
		if (!data.success) throw new LinearError(`linear returned an unexpected shape: ${text.slice(0, 200)}`);
		return data.data;
	}

	/** Everything one transition needs, in one query. `ref` may be a UUID or an identifier like SWC-12. */
	async issueContext(ref: string): Promise<IssueContext> {
		const data = await this.graphql(
			`query IssueContext($id: String!) {
				issue(id: $id) {
					id identifier
					team { id key states { nodes { id name type position } } }
					labels { nodes { id name } }
					comments(last: 20) { nodes { body } }
				}
			}`,
			{ id: ref },
			ISSUE_CONTEXT,
		);
		const issue = data.issue;
		if (!issue) throw new LinearError(`issue ${ref} not found`);
		return {
			id: issue.id,
			identifier: issue.identifier,
			team: { id: issue.team.id, key: issue.team.key, states: issue.team.states.nodes },
			labels: issue.labels.nodes,
			comments: issue.comments.nodes.map((c) => c.body),
		};
	}

	/** The issue's current workflow state. `ref` may be a UUID or an identifier like SWC-12. */
	async issueState(ref: string): Promise<{ name: string; type: string }> {
		const data = await this.graphql(
			`query IssueState($id: String!) {
				issue(id: $id) { state { name type } }
			}`,
			{ id: ref },
			ISSUE_STATE,
		);
		if (!data.issue) throw new LinearError(`issue ${ref} not found`);
		return data.issue.state;
	}

	/** The issue's identifier, title and description. `ref` may be a UUID or an identifier like SWC-12. */
	async issueText(ref: string): Promise<{ identifier: string; title: string; description: string | null }> {
		const data = await this.graphql(
			`query IssueText($id: String!) {
				issue(id: $id) { identifier title description }
			}`,
			{ id: ref },
			ISSUE_TEXT,
		);
		if (!data.issue) throw new LinearError(`issue ${ref} not found`);
		return data.issue;
	}

	/**
	 * The id of a label with this exact name usable on the team: the team's own
	 * label, else a workspace label, else a new team label.
	 */
	async ensureLabel(teamId: string, name: string): Promise<string> {
		const key = `${teamId}:${name}`;
		const cached = this.labelCache.get(key);
		if (cached) return cached;

		const found = await this.findLabel(teamId, name);
		if (found) {
			this.labelCache.set(key, found);
			return found;
		}

		let created: string | undefined;
		try {
			const data = await this.graphql(
				`mutation LabelCreate($input: IssueLabelCreateInput!) {
					issueLabelCreate(input: $input) { success issueLabel { id } }
				}`,
				{ input: { name, teamId } },
				LABEL_CREATE,
			);
			created = data.issueLabelCreate.success ? data.issueLabelCreate.issueLabel?.id : undefined;
			if (!created) throw new LinearError(`issueLabelCreate for "${name}" did not succeed`);
		} catch (cause) {
			// A concurrent claimer may have created it, or a same-named workspace label
			// may block a team label. Either way the label now exists to be found.
			const retry = await this.findLabel(teamId, name);
			if (!retry) throw cause;
			created = retry;
		}
		this.labelCache.set(key, created);
		return created;
	}

	private async findLabel(teamId: string, name: string): Promise<string | undefined> {
		const data = await this.graphql(
			`query Labels($name: String!) {
				issueLabels(filter: { name: { eq: $name } }) { nodes { id name team { id } } }
			}`,
			{ name },
			LABELS,
		);
		const exact = data.issueLabels.nodes.filter((l) => l.name === name);
		return (exact.find((l) => l.team?.id === teamId) ?? exact.find((l) => l.team === null))?.id;
	}

	/** Additive only: there is no parameter through which `labelIds` could be sent. */
	async updateIssue(
		id: string,
		input: { stateId?: string; addedLabelIds?: string[]; removedLabelIds?: string[] },
	): Promise<void> {
		const payload: Record<string, unknown> = {};
		if (input.stateId) payload.stateId = input.stateId;
		if (input.addedLabelIds?.length) payload.addedLabelIds = input.addedLabelIds;
		if (input.removedLabelIds?.length) payload.removedLabelIds = input.removedLabelIds;
		const data = await this.graphql(
			`mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) {
				issueUpdate(id: $id, input: $input) { success }
			}`,
			{ id, input: payload },
			ISSUE_UPDATE,
		);
		if (!data.issueUpdate.success) throw new LinearError(`issueUpdate on ${id} did not succeed`);
	}

	async createComment(issueId: string, body: string): Promise<void> {
		const data = await this.graphql(
			`mutation CommentCreate($input: CommentCreateInput!) {
				commentCreate(input: $input) { success }
			}`,
			{ input: { issueId, body } },
			COMMENT_CREATE,
		);
		if (!data.commentCreate.success) throw new LinearError(`commentCreate on ${issueId} did not succeed`);
	}

	/**
	 * Phase 93: file one issue on a team. The only IssueCreate in this
	 * client, added for the ingest-freshness alert; it follows the file's
	 * mutation pattern (success check, LinearError, no secrets in messages).
	 */
	async createIssue(input: { teamId: string; title: string; description?: string }): Promise<{ id: string; identifier: string }> {
		const data = await this.graphql(
			`mutation IssueCreate($input: IssueCreateInput!) {
				issueCreate(input: $input) { success issue { id identifier } }
			}`,
			{ input: { teamId: input.teamId, title: input.title, ...(input.description !== undefined ? { description: input.description } : {}) } },
			ISSUE_CREATE,
		);
		const issue = data.issueCreate.success ? data.issueCreate.issue : null;
		if (!issue) throw new LinearError(`issueCreate "${input.title.slice(0, 80)}" did not succeed`);
		return issue;
	}


	/**
	 * An issue's UUID, identifier and every relation it is the source of, read page by page until Linear reports no
	 * more. `ref` may be a UUID or an identifier like SWC-12. A `blocks` relation is stored on the blocking issue.
	 */
	async issueRelations(ref: string): Promise<IssueRelations> {
		let head: { id: string; identifier: string } | null = null;
		const relations: IssueRelation[] = [];
		const cursors = new Set<string>();
		let after: string | null = null;
		for (;;) {
			const data: z.infer<typeof ISSUE_RELATIONS> = await this.graphql(
				`query IssueRelations($id: String!, $after: String) {
					issue(id: $id) {
						id identifier
						relations(first: 100, after: $after) {
							nodes { id type relatedIssue { id } }
							pageInfo { hasNextPage endCursor }
						}
					}
				}`,
				{ id: ref, after },
				ISSUE_RELATIONS,
			);
			const page = data.issue;
			if (!page) throw new LinearError(`no issue ${ref}`);
			head ??= { id: page.id, identifier: page.identifier };
			for (const relation of page.relations.nodes) {
				if (relation.relatedIssue) {
					relations.push({ id: relation.id, type: relation.type, relatedIssueId: relation.relatedIssue.id });
				}
			}
			const { hasNextPage, endCursor } = page.relations.pageInfo;
			if (!hasNextPage) break;
			if (!endCursor || cursors.has(endCursor)) throw new LinearError(`issue ${ref} relations pagination did not advance`);
			cursors.add(endCursor);
			after = endCursor;
		}
		if (!head) throw new LinearError(`no issue ${ref}`);
		return { id: head.id, identifier: head.identifier, relations };
	}

	/** Create a relation from `issueId` to `relatedIssueId`. For `blocks`, `issueId` is the blocking issue. */
	async createIssueRelation(issueId: string, relatedIssueId: string, type: "blocks"): Promise<void> {
		const data = await this.graphql(
			`mutation IssueRelationCreate($input: IssueRelationCreateInput!) {
				issueRelationCreate(input: $input) { success }
			}`,
			{ input: { issueId, relatedIssueId, type } },
			RELATION_CREATE,
		);
		if (!data.issueRelationCreate.success) {
			throw new LinearError(`issueRelationCreate ${type} from ${issueId} to ${relatedIssueId} did not succeed`);
		}
	}

	/** Delete one relation by the id `issueRelations` read for it. */
	async deleteIssueRelation(id: string): Promise<void> {
		const data = await this.graphql(
			`mutation IssueRelationDelete($id: String!) {
				issueRelationDelete(id: $id) { success }
			}`,
			{ id },
			RELATION_DELETE,
		);
		if (!data.issueRelationDelete.success) throw new LinearError(`issueRelationDelete ${id} did not succeed`);
	}
}

/** Phase 93: what the freshness alerter judges — the structural subset of U1's reading it needs. */
export interface FreshnessAlertReading {
	lagMs: number | null;
	degraded: boolean;
}

/** Phase 93: what one alerter tick did. */
export type FreshnessAlertAction = "none" | "filed" | "resolved";

/**
 * Phase 93: the ingest-freshness alert, filed as exactly one Linear issue per
 * window and auto-resolved on healthy.
 *
 * Window keyed, never per-file: the window is `floor(nowMs / windowMs)`, so
 * one breach spanning any number of projects still files once per window, and
 * a repeat tick inside the window files nothing. A healthy tick with an open
 * issue posts a recovery comment and moves the issue back to the team's first
 * unstarted state (never a `completed` state: Done stays the DoD gate's, per
 * the module header), then forgets it. A breach in a new window while the
 * previous window's issue is still open supersedes the old one first, so at
 * most one alert issue is open at a time. In-memory only: a restart
 * re-announces after one breach, the same tradeoff `slo-notify.ts` documents.
 */
export class FreshnessAlerter {
	private open: { windowKey: number; issueId: string; identifier: string } | null = null;

	constructor(
		private readonly linear: LinearClient,
		private readonly teamId: string,
		private readonly windowMs: number,
		private readonly now: () => number = Date.now,
	) {}

	async tick(reading: FreshnessAlertReading): Promise<{ action: FreshnessAlertAction; identifier?: string }> {
		const nowMs = this.now();
		if (!reading.degraded) {
			if (!this.open) return { action: "none" };
			const done = this.open;
			this.open = null;
			await this.resolve(done.issueId, `Recovered: ingest lag is back within budget; closing ${done.identifier}.`);
			return { action: "resolved", identifier: done.identifier };
		}
		const windowKey = Math.floor(nowMs / Math.max(1, this.windowMs));
		if (this.open?.windowKey === windowKey) return { action: "none" };
		const lag = reading.lagMs === null ? "unknown" : `${Math.floor(reading.lagMs)}ms`;
		const issue = await this.linear.createIssue({
			teamId: this.teamId,
			title: `Ingest backlog stale (window ${windowKey})`,
			description: `Ingest lag ${lag} reached the staleness threshold in window ${windowKey}. One issue per window; a healthy tick resolves it.`,
		});
		if (this.open) {
			const superseded = this.open;
			await this.resolve(superseded.issueId, `Superseded by ${issue.identifier}: still breaching in window ${windowKey}.`);
		}
		this.open = { windowKey, issueId: issue.id, identifier: issue.identifier };
		return { action: "filed", identifier: issue.identifier };
	}

	/** A recovery comment plus a move back to the team's first unstarted state. Never a `completed` state. */
	private async resolve(issueId: string, body: string): Promise<void> {
		await this.linear.createComment(issueId, body);
		const ctx = await this.linear.issueContext(issueId);
		await this.linear.updateIssue(issueId, { stateId: firstUnstartedStateId(ctx) });
	}
}
