import {createContext} from "react";

/** The denied call the reinvite tip goes under, or null while there is none. */
export const ReinviteTipCallContext = createContext<string | null>(null);

/** What the tip needs from its session. Kept apart from the call id, so only the tip redraws when it changes. */
export interface ReinviteTipSession
{
	sessionId: string;
	cwd: string;
	paneWritable: boolean;
	effectiveMode: string | undefined;
	bandSeenBeforeMount: boolean;
	sendLive: (prompt: string) => void;
}

export const ReinviteTipSessionContext = createContext<ReinviteTipSession | null>(null);
