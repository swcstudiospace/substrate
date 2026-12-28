/**
 * Docs formation (v1.17 phase 114, MF14): document references become Nexus observations (Anda F6), each applied once
 * through the idempotent consumer kit (`fabric-consumer.ts`, MF3).
 *
 * A doc-refresh event (`DocRefreshEvent`, `planes/doc-refresh.ts`) names one doc at one Greptime cursor. The caller passes that
 * doc's references to {@link DocFormation.form}; {@link docObserveInputs} (F6) forms one observation per distinct reference.
 * Each observation is applied under the consumer name {@link DOC_FORMATION_CONSUMER} with the dedupe key
 * `<event key>|<reference key>`, so a redelivered event claims nothing new and observes nothing.
 *
 * A refused observe throws inside the handler: the claim rolls back, the consumer retries, and the final failure is one
 * dead letter. The observation itself is an external write, so the handler is idempotent on its own key too
 * (`doc:<joinKey>`): a retry after a lost acknowledgement replays the nexus receipt rather than forming twice.
 *
 * Documented debt: the consumer kit runs the handler inside the store transaction that holds the claim, so the Nexus
 * observe runs inside a database transaction. Moving it outside would separate the claim from the observation, so this
 * phase keeps the kit as it is. Replay safety rests on the observe key, not on exactly-once delivery.
 *
 * The doc-refresh poll is scheduled by the MF14 producer (`anda-docs-producer.ts`): the service registers it under
 * SUBSTRATE_ANDA_DOCS when an ingest is injected, and due docs are refreshed through the corpus pipeline. The producer
 * does not call {@link DocFormation.form} — no references reader exists yet, so formation still runs only through the
 * service's `formDocEvent` seam, for a caller that carries a doc's references. With SUBSTRATE_ANDA_DOCS off the service
 * builds no formation and registers no producer.
 */
import { docObserveInputs, type DocReference } from "./anda/graph-cognition.ts";
import type { NexusPort } from "./anda/port.ts";
import { FabricConsumer, type ConsumeResult, type FabricConsumerOptions } from "./fabric-consumer.ts";
import type { FabricStore } from "./fabric-outbox.ts";
import type { DocRefreshEvent } from "./planes/doc-refresh.ts";

/** The subject a failed observation's dead letter is kept under. */
export const DOC_FORMATION_SUBJECT = "fabric.anda.docs.observe";

/** The consumer name this feature registers under the idempotent consumer kit. */
export const DOC_FORMATION_CONSUMER = "anda-docs";

export interface DocFormationDeps {
	store: FabricStore;
	port: NexusPort;
	/** The substrate surface whose space receives the observations. */
	surface: string;
	consumerOptions?: FabricConsumerOptions;
}

export interface DocFormationResult {
	/** The consumer dedupe key the reference was applied under. */
	key: string;
	outcome: ConsumeResult["outcome"];
}

export interface DocFormation {
	/**
	 * Forms every distinct reference of `event` once. Resolves one result per distinct reference, in reference order. A
	 * reference list the caller could not read is the caller's to skip: this forms nothing for an empty list.
	 */
	form(event: DocRefreshEvent, references: readonly DocReference[]): Promise<DocFormationResult[]>;
}

/** The event key a doc refresh is consumed under: the doc and the Greptime cursor it was refreshed at. */
export function docEventKey(event: DocRefreshEvent): string {
	return `doc-refresh:${event.docKey}:${event.cursor}`;
}

/** The registration for one substrate: null when the feature is off, so nothing is registered. */
export function createDocFormation(enabled: boolean, deps: DocFormationDeps): DocFormation | null {
	if (!enabled) return null;
	const consumer = new FabricConsumer(deps.store, deps.consumerOptions);
	return {
		async form(event: DocRefreshEvent, references: readonly DocReference[]): Promise<DocFormationResult[]> {
			const eventKey = docEventKey(event);
			const results: DocFormationResult[] = [];
			for (const input of docObserveInputs(references, deps.surface)) {
				const key = `${eventKey}|${input.idempotencyKey}`;
				const result = await consumer.consume(
					DOC_FORMATION_CONSUMER,
					key,
					async () => {
						const receipt = await deps.port.observe(input);
						if (!receipt.ok) throw new Error(`nexus observe refused: ${receipt.reason}`);
					},
					{ subject: DOC_FORMATION_SUBJECT, payload: { event, input } },
				);
				results.push({ key, outcome: result.outcome });
			}
			return results;
		},
	};
}
