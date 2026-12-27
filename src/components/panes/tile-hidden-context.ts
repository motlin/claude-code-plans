import {createContext} from "react";

/** Whether the pane's tile is mounted out of sight: behind an expanded tile, or in a side panel the toggle hid. */
export const TileHiddenContext = createContext(false);
