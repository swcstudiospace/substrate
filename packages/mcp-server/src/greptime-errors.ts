/** The ledger's base error, apart from the client so that the statement guard in `sql-literal.ts` can extend it without importing `greptime.ts`. */

export class GreptimeError extends Error {
	/**
	 * The store said the table does not exist. Decided from the text the store sent, before
	 * any credential scrub, because scrubbing a configured user such as `found` replaces that
	 * word inside `Table not found` with the redaction marker and the wording is gone from `message`.
	 */
	readonly missingTable: boolean;

	constructor(message: string, options: { missingTable?: boolean } = {}) {
		super(message);
		this.missingTable = options.missingTable === true;
	}
}

/**
 * The ledger did not answer, or answered broken: unreachable, timed out, a 5xx,
 * or refused by an open breaker. Only these charge the breaker — a SQL error is
 * the statement's fault and the store is fine.
 */
