/** CF-THREADS-15: the SpacetimeDB connector bindings against the server's durable thread registry. */
import { z } from "zod";
import { SPACETIME_DEADLINE_MS, SPACETIME_URL, type SpacetimeFetch } from "../../../../planes/spacetime.ts";
import type { BindingDivergence, ThreadBinding } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureDeps, type FeatureModule, feature, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { digest, nothing, sha256 } from "./shared.ts";

export const DIVERGENCE = "CF-THREADS-15";

interface ConnectorBinding {
	readonly bindingId: string;
	readonly source: string;
	readonly externalId: string;
	readonly threadId: string;
	readonly state: string;
	/** Changes when the binding is bound again after an unbind. */
	readonly boundAt: string;
}

type DivergenceData = BindingDivergence & { source: string; externalId: string; boundAt: string; closedBecause: "gained" | "rebound" | null };

const sqlReply = z
	.array(z.object({ schema: z.object({ elements: z.array(z.object({ name: z.object({ some: z.string() }) })) }), rows: z.array(z.array(z.unknown())) }))
	.min(1);
const row = z.object({ binding_id: z.string(), source: z.string(), external_id: z.string(), thread_id: z.string(), state: z.unknown(), bound_at: z.unknown() });

/** `cp_connector_binding` over SpacetimeDB's SQL endpoint, with the mirror's own database and token. */
async function readBindings(deps: FeatureDeps, send: SpacetimeFetch): Promise<ConnectorBinding[]> {
	const settings = deps.config.spacetime;
	if (settings === null || settings === undefined) throw new Error("SpacetimeDB is not configured");
	const response = await send(`${SPACETIME_URL}/v1/database/${settings.database}/sql`, {
		method: "POST",
		headers: { authorization: `Bearer ${settings.token}`, "content-type": "text/plain" },
		body: "SELECT * FROM cp_connector_binding",
		redirect: "error",
		signal: AbortSignal.timeout(SPACETIME_DEADLINE_MS),
	});
	if (!response.ok) throw new Error(`spacetime ${response.status}`);
	const [table] = sqlReply.parse(await response.json());
	if (table === undefined) return [];
	const names = table.schema.elements.map((element) => element.name.some);
	return table.rows.map((values) => {
		const parsed = row.parse(Object.fromEntries(names.map((name, at) => [name, values[at]])));
		return { bindingId: parsed.binding_id, source: parsed.source, externalId: parsed.external_id, threadId: parsed.thread_id, state: String(parsed.state), boundAt: JSON.stringify(parsed.bound_at) };
	});
}

const boundKey = (source: string, externalId: string): string => `${source}\n${externalId}`;

async function registry(context: Pick<ServerContext, "features" | "deps">): Promise<Map<string, ThreadBinding>> {
	const bound = new Map<string, ThreadBinding>();
	for await (const record of walkRecords<ThreadBinding>(context, "CF-THREADS-01", { state: "bound" })) bound.set(boundKey(record.data.source, record.data.externalId), record.data);
	return bound;
}

/** A room binding has no inbox id, so an empty connector id agrees with nothing. */
const agrees = (binding: ConnectorBinding, known: ThreadBinding): boolean => binding.threadId !== "" && (binding.threadId === known.inbox || binding.threadId === known.room);

const keyOf = (bindingId: string, connectorThreadId: string, registryThreadId: string): string => digest(`${bindingId}\n${connectorThreadId}\n${registryThreadId}`);

export function reconcileModules(send: SpacetimeFetch = fetch): readonly FeatureModule[] {
	/** When the bindings were last read in full. */
	let lastSweep: string | null = null;
	const current = async (deps: FeatureDeps, bindingId: string): Promise<ConnectorBinding | undefined> => (await readBindings(deps, send)).find((entry) => entry.bindingId === bindingId);

	/** Why an open finding is over, or null while the divergence stands. */
	const closure = (data: DivergenceData, binding: ConnectorBinding): DivergenceData["closedBecause"] => {
		if (binding.boundAt !== data.boundAt) return "rebound";
		return binding.threadId === data.registryThreadId ? "gained" : null;
	};

	const sweep = async (context: ServerContext): Promise<void> => {
		let bindings: ConnectorBinding[];
		try {
			bindings = await readBindings(context.deps, send);
		} catch {
			return;
		}
		lastSweep = context.deps.now().toISOString();
		const known = await registry(context);
		const byId = new Map(bindings.map((binding) => [binding.bindingId, binding]));
		for await (const record of walkRecords<DivergenceData>(context, DIVERGENCE, { state: ["detected", "acknowledged"] })) {
			const binding = byId.get(record.data.bindingId);
			if (binding !== undefined && closure(record.data, binding) !== null) await context.features.act(DIVERGENCE, record.key, "repair");
		}
		for (const binding of bindings) {
			if (binding.state !== "bound") continue;
			const entry = known.get(boundKey(binding.source, binding.externalId));
			if (entry === undefined || agrees(binding, entry)) continue;
			await context.features.create(DIVERGENCE, { binding_id: binding.bindingId, connector_thread_id: binding.threadId, registry_thread_id: entry.inbox || entry.room, bound_at_sha256: digest(binding.boundAt) });
		}
	};

	return [
		feature<DivergenceData>({
			id: DIVERGENCE,
			create: creation({
				role: "server",
				input: z.object({ binding_id: z.string().min(1).max(200), connector_thread_id: z.string().max(200), registry_thread_id: z.string().min(1).max(200), bound_at_sha256: sha256 }).strict(),
				key: (input) => keyOf(input.binding_id, input.connector_thread_id, input.registry_thread_id),
				guard: async (context) => {
					const { input, deps } = context;
					let binding: ConnectorBinding | undefined;
					try {
						binding = await current(deps, input.binding_id);
					} catch {
						return "SpacetimeDB did not answer";
					}
					if (binding === undefined || binding.state !== "bound") return "the binding is not bound";
					if (binding.threadId !== input.connector_thread_id || digest(binding.boundAt) !== input.bound_at_sha256) return "the binding changed since it was read";
					const entry = (await registry(context)).get(boundKey(binding.source, binding.externalId));
					return entry !== undefined && !agrees(binding, entry) ? null : "the binding agrees with the registry";
				},
				data: async ({ input, deps }) => {
					const binding = await current(deps, input.binding_id);
					if (binding === undefined) throw new Error("the binding vanished");
					return { bindingId: binding.bindingId, connectorThreadId: binding.threadId, registryThreadId: input.registry_thread_id, kind: binding.threadId === "" ? "missing" : "mismatch", source: binding.source, externalId: binding.externalId, boundAt: binding.boundAt, closedBecause: null };
				},
				event: "room.binding.diverged",
			}),
			actions: {
				acknowledge: action<DivergenceData, unknown>({ from: ["detected"], to: "acknowledged", role: "operator", input: nothing }),
				repair: action<DivergenceData, unknown>({
					from: ["detected", "acknowledged"],
					to: "repaired",
					role: "operator",
					input: nothing,
					guard: async ({ record, deps }) => {
						try {
							const binding = await current(deps, record.data.bindingId);
							if (binding === undefined || binding.state !== "bound") return "the binding is not bound; rebind it first";
							return closure(record.data, binding) === null ? "the connector still names the other thread" : null;
						} catch {
							return "SpacetimeDB did not answer";
						}
					},
					data: async ({ record, deps }) => {
						const binding = await current(deps, record.data.bindingId);
						return { ...record.data, closedBecause: binding === undefined ? null : closure(record.data, binding) };
					},
				}),
			},
			queries: {
				status: query({
					role: "operator",
					input: nothing,
					run: async ({ deps }) => ({ last_sweep_at: lastSweep, age_seconds: lastSweep === null ? null : Math.floor((deps.now().getTime() - Date.parse(lastSweep)) / 1000) }),
				}),
			},
			sweep: { everySeconds: 300, run: sweep },
		}),
	];
}
