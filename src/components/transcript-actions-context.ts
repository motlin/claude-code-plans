import {createContext} from "react";

export interface TranscriptMessageRef
{
	sessionId: string;
	uuid: string;
}

/** Per-message transcript actions; an absent action disables its toolbar button and omits its context-menu row. */
export interface TranscriptActions
{
	/** `titleText` replaces the message's own text as what the chapter is titled from. */
	pinChapter?: (message: TranscriptMessageRef, titleText?: string) => void;
	forkFrom?: (message: TranscriptMessageRef) => void;
	rewindTo?: (message: TranscriptMessageRef) => void;
	/** Why Rewind is unavailable right now (upstream: "Rewind is unavailable while Claude is working"). */
	rewindDisabledReason?: string;
	/** Rewind is not offered at all (upstream's `showRewind` false for an archived session). */
	rewindHidden?: boolean;
	/** Why Fork from here is unavailable right now, shown by its disabled-reason wrapper. */
	forkDisabledReason?: string;
	/** Opens the side chat with this text waiting as an excerpt; absent leaves the button out. */
	askInSideChat?: (text: string) => void;
}

export const TranscriptActionsContext = createContext<TranscriptActions>({});
