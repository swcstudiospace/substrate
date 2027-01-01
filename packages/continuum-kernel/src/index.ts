/**
 * @continuum/kernel — the Graph Phase Continuum kernel: shared XState
 * machines for continuum nodes. Promoted from Delta Forge's
 * @continuum/xstate-machines 0.1.0 into the estate kernel
 * (Graph Phase Continuum upgrade, Wave 2). Kernel spec: ../SPEC.md.
 *
 * phaseStateMachine 1.1.0 — guard contract: holds record their origin
 * state; blocked is a held state, never terminal; LAND is
 * evidence-guarded. dispatchMachine 1.0.0 — unchanged from Delta.
 */
export {
  phaseStateMachine,
  PHASE_MACHINE_VERSION,
  type PhaseContext,
  type PhaseEvent,
  type PhaseTransitionRecord,
} from './phase-state.machine.ts';
export {
  dispatchMachine,
  DISPATCH_MACHINE_VERSION,
  type DispatchContext,
  type DispatchEvent,
} from './dispatch.machine.ts';
export {
  workItemMachine,
  advanceWorkItem,
  WORK_ITEM_MACHINE_VERSION,
  type WorkItemEvent,
  type WorkItemState,
  type WorkItemStatus,
} from './work-item.machine.ts';

export const KERNEL_VERSION = '1.0.0';
export { createPhaseNode, type PhaseNode, type PhaseState } from './driver.ts';
