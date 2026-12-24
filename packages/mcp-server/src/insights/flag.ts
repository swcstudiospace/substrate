/** `SUBSTRATE_INSIGHTS`: off unless exactly `on`. Its own module so the config loader pulls in no insight code. */
export function insightsFromEnv(raw: string | undefined): boolean {
	return (raw?.trim().toLowerCase() ?? "") === "on";
}
