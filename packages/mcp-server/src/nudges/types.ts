/**
 * The phase 169 tool nudges (NG-169-01): what the engine reads and what it proposes. A nudge is advice; it never grants
 * permission and never runs a tool.
 */
import { PlaneConfigError } from "../planes/plane-kit.ts";

export const NUDGE_MODES = ["off", "shadow", "on"] as const;
/** off: nothing is computed. shadow: nudges are recorded and none returned. on: nudges are returned. */
export type NudgeMode = (typeof NUDGE_MODES)[number];

/** `SUBSTRATE_NUDGES`: unset or blank is off; any other unknown value refuses boot, naming the variable only. */
export function parseNudgeMode(raw: string | undefined): NudgeMode {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "") return "off";
	const mode = NUDGE_MODES.find((candidate) => candidate === value);
	if (mode === undefined) throw new PlaneConfigError("SUBSTRATE_NUDGES must be off, shadow or on");
	return mode;
}

/** Another live session on the same repo; `files` are the paths it shares with the caller, empty when none. */
export interface NudgePeer {
	readonly surface: string;
	readonly session_id: string;
	readonly files: readonly string[];
}

export interface NudgeSignals {
	/** The session's live-steering `ls_` handle, when known; `steering_list` needs it, not the host session id. */
	readonly steeringSessionId?: string | undefined;
	readonly repo?: string | undefined;
	readonly unreadNotices: number;
	readonly openHandoffs: readonly { readonly graph_id: string }[];
	readonly peers: readonly NudgePeer[];
	/** This process serves CF-SWARM-20, so a file claim can be proposed. */
	readonly regionClaims: boolean;
	readonly hasWorkBoard: boolean;
	readonly recalledRecently: boolean;
	readonly driftingItem?: { readonly id: string; readonly text: string } | undefined;
	/** `due` is an ISO instant or date. */
	readonly andaCommitments: readonly { readonly title: string; readonly due?: string | undefined }[];
	readonly andaEntities: readonly string[];
	readonly sessionGoal?: string | undefined;
}

export type NudgeTool = "steering_list" | "presence_who" | "context_peek" | "coord_handoff_list" | "memory_recall" | "memory_brief" | "dataplane_act";

export interface Nudge {
	readonly id: string;
	readonly tool: NudgeTool;
	/** The arguments the signals can fill; secrets such as `session_binding` stay the caller's to supply. */
	readonly args: Readonly<Record<string, string>>;
	readonly why: string;
	/** Higher ranks first. */
	readonly priority: number;
}
