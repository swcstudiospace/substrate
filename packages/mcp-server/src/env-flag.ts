/** An env on/off switch: on for `1`, `true`, `yes` or `on` (any case, surrounding whitespace ignored); anything else, unset included, is off. */
export function envFlag(raw: string | undefined): boolean {
	return /^(1|true|yes|on)$/i.test(raw?.trim() ?? "");
}
