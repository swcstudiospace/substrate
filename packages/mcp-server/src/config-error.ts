/**
 * A surface-token configuration that contradicts itself, reported at boot.
 *
 * The message names variables only, never values: it goes to stderr, and a
 * refused credential in a log is still a credential in a log.
 */
export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigError";
	}
}
