import { z } from "zod";
import { action, creation, feature, trustedRunner, type ActionContext } from "../../engine/types.ts";
import { activeConfinement } from "./policy-epochs.ts";
import { digestSchema, isoIn, keyOf, passed, sessionIdSchema, sweepDue, textSchema } from "./shared.ts";

export interface ArtefactData {
	readonly sessionId: string;
	readonly path: string;
	readonly digest: string;
	readonly bytes: number;
	readonly destination: string;
	readonly retainUntil: string;
	readonly scanner: string | null;
	readonly findings: readonly string[];
	readonly releasedBy: string | null;
	readonly why: string | null;
}

const scan = z.strictObject({
	/** Digest of the bytes the scanner read: the quarantined copy, never the workspace file. */
	scannedDigest: digestSchema,
	findings: z.array(z.string().min(1).max(256)).max(100),
});

/** The scan must come from the claiming scanner and be of the quarantined bytes. */
function ofThisScan({ record, input, actor }: ActionContext<ArtefactData, z.infer<typeof scan>>): string | null {
	if (actor.surface !== record.data.scanner) return "only the claiming scanner reports";
	return input.scannedDigest === record.data.digest ? null : "the scanned bytes are not the quarantined bytes";
}

export const artefacts = feature<ArtefactData>({
	id: "CF-REALM-12",
	// A scanner reads what it may claim.
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.scanner || record.state === "quarantined",
	create: creation({
		role: "surface",
		input: z.strictObject({
			sessionId: sessionIdSchema,
			path: z.string().min(1).max(4096),
			digest: digestSchema,
			bytes: z.number().int().min(0),
			destination: z.string().min(1).max(512),
			retentionSeconds: z.number().int().min(60).max(2_592_000).default(86_400),
		}),
		key: (input) => keyOf(input.sessionId, input.digest, input.destination),
		data: ({ input, deps }) => ({
			sessionId: input.sessionId,
			path: input.path,
			digest: input.digest,
			bytes: input.bytes,
			destination: input.destination,
			retainUntil: isoIn(deps.now(), input.retentionSeconds),
			scanner: null,
			findings: [],
			releasedBy: null,
			why: null,
		}),
	}),
	actions: {
		claim: action<ArtefactData, Record<string, never>>({
			from: ["quarantined"],
			to: "scanning",
			role: "surface",
			input: z.strictObject({}),
			// The claimant reports the scan, so the agent whose file is held must not be one.
			guard: ({ deps, actor }) => (trustedRunner(deps.config, actor.surface) ? null : "only an operator or a SUBSTRATE_DATAPLANE_RUNNERS scanner claims an artefact"),
			data: ({ record, actor }) => ({ ...record.data, scanner: actor.surface }),
		}),
		flag: action<ArtefactData, z.infer<typeof scan>>({
			from: ["scanning"],
			to: "flagged",
			role: "surface",
			input: scan,
			guard: (context) => ofThisScan(context) ?? (context.input.findings.length > 0 ? null : "nothing was found"),
			data: ({ record, input }) => ({ ...record.data, findings: input.findings }),
			event: "realm.artefact.flagged",
		}),
		release: action<ArtefactData, z.infer<typeof scan>>({
			from: ["scanning"],
			to: "released",
			role: "surface",
			input: scan,
			guard: async (context) => {
				const refused = ofThisScan(context);
				if (refused !== null) return refused;
				if (context.input.findings.length > 0) return "the scan is not clean";
				const allowed = (await activeConfinement(context))?.releaseDestinations ?? [];
				const { destination } = context.record.data;
				return allowed.some((root) => destination === root || destination.startsWith(`${root}/`)) && !destination.split("/").includes("..")
					? null
					: "policy does not allow this destination";
			},
			data: ({ record, actor }) => ({ ...record.data, releasedBy: actor.surface }),
			event: "realm.artefact.released",
		}),
		override: action<ArtefactData, { reason: string }>({
			from: ["flagged"],
			to: "released",
			role: "operator",
			input: z.strictObject({ reason: textSchema }),
			guard: ({ record, actor }) => (actor.surface === record.owner ? "the producing agent cannot override a flag" : null),
			data: ({ record, actor, input }) => ({ ...record.data, releasedBy: actor.surface, why: input.reason }),
			event: "realm.artefact.released",
		}),
		reject: action<ArtefactData, { reason: string }>({
			from: ["flagged"],
			to: "destroyed",
			role: "operator",
			input: z.strictObject({ reason: textSchema }),
			data: ({ record, input }) => ({ ...record.data, why: input.reason }),
		}),
		lapse: action<ArtefactData, Record<string, never>>({
			from: ["quarantined"],
			to: "destroyed",
			role: "server",
			input: z.strictObject({}),
			guard: ({ record, deps }) => (passed(record.data.retainUntil, deps.now()) ? null : "retention has not lapsed"),
			data: ({ record }) => ({ ...record.data, why: "retention lapsed" }),
		}),
	},
	sweep: {
		everySeconds: 60,
		run: (context) => sweepDue<ArtefactData>(context, "CF-REALM-12", "quarantined", "lapse", (data, now) => passed(data.retainUntil, now)),
	},
});
