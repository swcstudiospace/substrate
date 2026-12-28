import { envFlag } from "../env-flag.ts";

/** `SUBSTRATE_INSIGHTS`: off unless `1`, `true`, `yes` or `on`. Its own module so the config loader pulls in no insight code. */
export function insightsFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}
