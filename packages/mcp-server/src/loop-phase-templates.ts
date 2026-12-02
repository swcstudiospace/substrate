/**
 * Phase templates (FSM enhancements C8): the discuss/plan/execute/sync
 * presets as registry data, plus validated instantiation.
 *
 * `PHASE_TEMPLATES` is the registry: four named presets, each a plain
 * object with a `name`, a `version`, the `inputs` a caller must supply,
 * and the `steps` the phase runs. `instantiateTemplate(name, version,
 * inputs)` looks one up and folds the caller's `inputs` over it, returning
 * a fresh instance carrying exactly the required inputs and a copy of the
 * steps.
 *
 * Instance shape is the templates frozen, so an instance is data with a
 * name, a pinned version, the supplied inputs, and the step list — a
 * scheduler can hand the step list straight to the ready-set frontier.
 * Unknown names, version mismatches, and missing or unusable required
 * inputs all throw `TemplateError`; nothing else is ever thrown, and no
 * partial instance escapes.
 *
 * Pure, no I/O: the registry is built once at module load and never
 * mutated, and instantiation copies before returning so callers cannot
 * write back into it.
 */

/** One phase preset: name, version, the inputs a caller must supply, and the steps it runs. */
export interface PhaseTemplate {
	readonly name: string;
	readonly version: string;
	readonly inputs: readonly string[];
	readonly steps: readonly string[];
}

/** The four phase presets, keyed by `name` in registry order. */
export const PHASE_TEMPLATES: readonly PhaseTemplate[] = [
	{
		name: "discuss",
		version: "1",
		inputs: ["objective", "constraints"],
		steps: ["elicit", "summarize", "record-decisions"],
	},
	{
		name: "plan",
		version: "1",
		inputs: ["objective", "scope"],
		steps: ["decompose", "sequence", "estimate"],
	},
	{
		name: "execute",
		version: "1",
		inputs: ["plan", "workspace"],
		steps: ["implement", "verify", "report"],
	},
	{
		name: "sync",
		version: "1",
		inputs: ["plan", "state"],
		steps: ["diff", "reconcile", "publish"],
	},
];

/** A template bound to the caller's inputs: exactly the required inputs, and a copy of the steps. */
export interface TemplateInstance {
	readonly name: string;
	readonly version: string;
	readonly inputs: Readonly<Record<string, string>>;
	steps: string[];
}

/** Raised when a template cannot be instantiated: unknown name, version mismatch, or a missing/unusable required input. */
export class TemplateError extends Error {}

const TEMPLATES_BY_NAME: ReadonlyMap<string, PhaseTemplate> = new Map(PHASE_TEMPLATES.map((template) => [template.name, template]));

/**
 * Instantiate the template named `name`, pinned to `version`, over
 * `inputs`. Every input the template declares must be present and a
 * non-empty string; anything else throws `TemplateError`, as do an
 * unknown `name` and any `version` other than the registry's.
 */
export function instantiateTemplate(name: string, version: string, inputs: Readonly<Record<string, string>>): TemplateInstance {
	const template = TEMPLATES_BY_NAME.get(name);
	if (template === undefined) {
		throw new TemplateError(`unknown phase template: ${JSON.stringify(name)}`);
	}
	if (version !== template.version) {
		throw new TemplateError(
			`template ${JSON.stringify(name)} version mismatch: requested ${JSON.stringify(version)}, registry has ${JSON.stringify(template.version)}`,
		);
	}
	const bound: Record<string, string> = {};
	for (const input of template.inputs) {
		const value = inputs?.[input];
		if (typeof value !== "string" || value === "") {
			throw new TemplateError(`template ${JSON.stringify(name)} requires input ${JSON.stringify(input)} as a non-empty string`);
		}
		bound[input] = value;
	}
	return {
		name: template.name,
		version: template.version,
		inputs: bound,
		steps: [...template.steps],
	};
}
