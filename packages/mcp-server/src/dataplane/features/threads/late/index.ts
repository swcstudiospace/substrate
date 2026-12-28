/** CF-THREADS-13..24: forget, commitments, reconciliation, handoffs, asks, context, digests, wakes, instructions, artefacts, retention, escalation. */
import type { FeatureModule } from "../../../engine/types.ts";
import { artefactModules } from "./artefact.ts";
import { CONTEXT_MODULES } from "./context.ts";
import { forgetModules } from "./forget.ts";
import { HANDOFF_MODULES } from "./handoff.ts";
import { reconcileModules } from "./reconcile.ts";
import { RETENTION_MODULES } from "./retention.ts";
import { WAKE_MODULES } from "./wake.ts";

export const LATE_MODULES: readonly FeatureModule[] = [...forgetModules(), ...reconcileModules(), ...HANDOFF_MODULES, ...CONTEXT_MODULES, ...WAKE_MODULES, ...artefactModules(), ...RETENTION_MODULES];
