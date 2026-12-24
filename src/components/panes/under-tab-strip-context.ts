import {createContext} from "react";

/**
 * Whether the pane renders as a tab of the side panel, under its tab strip. Provided by the side panel around its shown
 * tab; a pane in its own tile is not under a strip.
 */
export const UnderTabStripContext = createContext(false);
