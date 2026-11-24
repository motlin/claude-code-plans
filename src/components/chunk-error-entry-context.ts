import {createContext} from "react";

/**
 * Upstream `fI`: the lazy entry whose host the view fills. A view given the same `entry` drops its own side
 * padding, since the host already insets it.
 */
export const ChunkErrorEntryContext = createContext<unknown>(null);
