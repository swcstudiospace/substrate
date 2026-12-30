/**
 * work-item.machine.ts — the lifecycle of one work item an agent publishes through presence.
 *
 * pending -> in_progress -> (drifting -> steered -> in_progress) -> completed | blocked.
 * PUBLISH is the owner's report and wins from any state; completed and blocked are not final, an item can be reopened.
 * TICK is the clock: an in_progress item left unchanged drifts, and a steered one drifts again once another redirect is due.
 * STEERED records that the drifting item was redirected. An unchanged in_progress report moves nothing.
 *
 * The transition is pure (no actor): hosts keep the state name and call advanceWorkItem, so XState stays inside this package.
 */
import { setup, transition } from 'xstate';

export const WORK_ITEM_MACHINE_VERSION = '1.0.0';

export type WorkItemStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

export type WorkItemState = WorkItemStatus | 'drifting' | 'steered';

export type WorkItemEvent =
  /** `changed`: the item's text or status differs from the previous report. */
  | { type: 'PUBLISH'; status: WorkItemStatus; changed: boolean }
  | { type: 'TICK'; stalled: boolean; redirectDue: boolean }
  | { type: 'STEERED' };

export const workItemMachine = setup({
  types: { events: {} as WorkItemEvent },
}).createMachine({
  id: 'continuum-work-item',
  initial: 'pending',
  on: {
    PUBLISH: [
      { guard: ({ event }) => event.status === 'completed', target: '.completed' },
      { guard: ({ event }) => event.status === 'blocked', target: '.blocked' },
      { guard: ({ event }) => event.status === 'pending', target: '.pending' },
      { guard: ({ event }) => event.changed, target: '.in_progress' },
    ],
  },
  states: {
    pending: {},
    in_progress: { on: { TICK: { guard: ({ event }) => event.stalled, target: 'drifting' } } },
    drifting: { on: { STEERED: 'steered' } },
    steered: { on: { TICK: { guard: ({ event }) => event.stalled && event.redirectDue, target: 'drifting' } } },
    completed: {},
    blocked: {},
  },
});

/** The state after `event`; an event the state does not accept leaves it as it was. */
export function advanceWorkItem(state: WorkItemState, event: WorkItemEvent): WorkItemState {
  const [next] = transition(workItemMachine, workItemMachine.resolveState({ value: state }), event);
  return next.value as WorkItemState;
}
