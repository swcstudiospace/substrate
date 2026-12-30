/**
 * CF-STEERING-05 outbox: steering changes made here leave as `steering.export` rows of cp_seam_request, claimed by the
 * exporter rather than the drain procedure. A claim is fenced by the attempt count, and a row is never deleted: after
 * the last attempt it stays `failed` until an operator replays it.
 */
import { SenderError } from 'spacetimedb/server';
import type { Ctx } from './index.js';

export const EXPORT_KIND = 'steering.export';
export const EXPORT_MAX_ATTEMPTS = 5;
export const EXPORT_LEASE_MICROS = 5n * 60n * 1_000_000n;

type ExportCtx = Pick<Ctx, 'db' | 'timestamp'>;

function mustExport(ctx: ExportCtx, requestId: bigint) {
  const row = ctx.db.cpSeamRequest.request_id.find(requestId);
  if (!row || row.kind !== EXPORT_KIND) throw new SenderError(`unknown export request: ${requestId}`);
  return row;
}

/** `attemptsSeen` is what the caller read; a row another exporter has claimed since is refused. */
export function claimExport(ctx: ExportCtx, requestId: bigint, attemptsSeen: number): void {
  const row = mustExport(ctx, requestId);
  const expired =
    row.state === 'dispatched' &&
    ctx.timestamp.microsSinceUnixEpoch - row.updated_at.microsSinceUnixEpoch >= EXPORT_LEASE_MICROS;
  if (row.attempts !== attemptsSeen || (row.state !== 'pending' && !expired)) {
    throw new SenderError(`export ${requestId} cannot be claimed (${row.state}, attempt ${row.attempts})`);
  }
  if (row.attempts >= EXPORT_MAX_ATTEMPTS) {
    ctx.db.cpSeamRequest.request_id.update({
      ...row,
      state: 'failed',
      last_error: row.last_error === '' ? 'abandoned' : row.last_error,
      updated_at: ctx.timestamp,
    });
    return;
  }
  ctx.db.cpSeamRequest.request_id.update({ ...row, state: 'dispatched', attempts: row.attempts + 1, updated_at: ctx.timestamp });
}

/** The durable store committed the row. Repeating it, or reporting it after a lapsed claim, is harmless. */
export function completeExport(ctx: ExportCtx, requestId: bigint): void {
  const row = mustExport(ctx, requestId);
  if (row.state === 'done') return;
  ctx.db.cpSeamRequest.request_id.update({ ...row, state: 'done', last_error: '', updated_at: ctx.timestamp });
}

export function failExport(ctx: ExportCtx, requestId: bigint, attempt: number, error: string): void {
  const row = mustExport(ctx, requestId);
  // A failure from a claim since taken over says nothing about the newer attempt.
  if (row.state !== 'dispatched' || row.attempts !== attempt) return;
  ctx.db.cpSeamRequest.request_id.update({
    ...row,
    state: attempt >= EXPORT_MAX_ATTEMPTS ? 'failed' : 'pending',
    last_error: error.slice(0, 500),
    updated_at: ctx.timestamp,
  });
}

export function replayExport(ctx: ExportCtx, requestId: bigint): void {
  const row = mustExport(ctx, requestId);
  if (row.state !== 'failed') throw new SenderError(`export ${requestId} is ${row.state}, not failed`);
  ctx.db.cpSeamRequest.request_id.update({ ...row, state: 'pending', attempts: 0, updated_at: ctx.timestamp });
}
