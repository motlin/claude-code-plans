import {createContext} from "react";

export interface MessageFold
{
	/** The message is taller than the fold allows. */
	overflows: boolean;
	/** The reader opened it. */
	expanded: boolean;
}

/**
 * The transcript's message folds by message uuid, so a row the virtualizer unmounts comes back as the reader left it, in
 * every transcript view. Null outside a transcript, where a fold lasts as long as its row.
 */
export const MessageFoldStoreContext = createContext<Map<string, MessageFold> | null>(null);
