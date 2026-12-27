import { SenderError } from 'spacetimedb/server';
import type { Ctx } from './index.js';

/**
 * The owner claim behind bootstrap_owner. `named` is the BOOTSTRAP_OWNER value the publisher installed (hex;
 * surrounding whitespace, a 0x prefix and case are ignored). Only that identity can claim ownership, and only while
 * the operator table is empty; the owner cannot be revoked, so once it exists this can never succeed again.
 * It lives outside index.ts, every runtime export of which must be a SpacetimeDB export (index.ts also exports the
 * type-only `Ctx`, which is erased at runtime).
 */
export function claimBootstrapOwner(ctx: Pick<Ctx, 'db' | 'sender'>, named: string | undefined): void {
  if (ctx.db.cpOperator.count() > 0n) throw new SenderError('operators already exist');
  if (named?.trim().toLowerCase().replace(/^0x/, '') !== ctx.sender.toHexString()) {
    throw new SenderError('not the bootstrap owner named at publish');
  }
  ctx.db.cpOperator.insert({ identity: ctx.sender, label: 'owner', is_owner: true });
}
