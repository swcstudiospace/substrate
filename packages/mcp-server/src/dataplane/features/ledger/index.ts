import type { FeatureModule } from "../../engine/types.ts";
import { backlog, chainLegs } from "./anchors.ts";
import { auditHeads } from "./audit.ts";
import { bundles } from "./bundles.ts";
import { memoSender } from "./chain.ts";
import { chunkSeals } from "./chunks.ts";
import { defaultPorts, type LedgerPorts } from "./common.ts";
import { rootRegistry, snarkBatches } from "./onchain.ts";
import { blinded } from "./privacy.ts";
import { proofs, subroots } from "./proofs.ts";
import { gaps, receipts, spool } from "./receipts.ts";
import { signedReceipts } from "./signed.ts";
import { checkpoints, supplements } from "./supplements.ts";

export function ledgerModules(ports: LedgerPorts): readonly FeatureModule[] {
	const send = memoSender(ports);
	return [
		receipts,
		gaps,
		signedReceipts(),
		proofs(ports),
		subroots(send),
		chainLegs(ports),
		auditHeads(ports),
		supplements(send),
		checkpoints(ports),
		backlog,
		snarkBatches(ports),
		rootRegistry(ports),
		bundles(),
		blinded,
		spool,
		chunkSeals(ports),
	];
}

export const LEDGER_MODULES: readonly FeatureModule[] = ledgerModules(defaultPorts());
