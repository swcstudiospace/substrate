import type { FeatureModule } from "../../../engine/types.ts";
import { attendanceModule } from "./attendance.ts";
import { audienceModule } from "./audience.ts";
import { bindingModule } from "./bindings.ts";
import { cursorModule } from "./cursors.ts";
import { orderedHuddleModule } from "./huddle-order.ts";
import { huddleTimerModule } from "./huddle-timers.ts";
import { lineageModule } from "./lineage.ts";
import { membershipModule } from "./membership.ts";
import { outboxModule } from "./outbox.ts";
import { positionModule } from "./positions.ts";
import { leaseModule, watchModule } from "./watch.ts";

export { threadsRunner } from "./runner.ts";
export { durableWatchPorts, leasedWatchPorts } from "./watch-ports.ts";

/** CF-THREADS-01 to CF-THREADS-12. */
export const EARLY_MODULES: readonly FeatureModule[] = [
	bindingModule,
	outboxModule,
	cursorModule,
	watchModule,
	leaseModule,
	huddleTimerModule,
	orderedHuddleModule,
	positionModule,
	attendanceModule,
	lineageModule,
	membershipModule,
	audienceModule,
];
