import {createContext} from "react";

import type {DiffTileId} from "../../lib/pane-layout";

/** The Changes tile being drawn when it shows another repository than the cwd's (upstream passes `tileId` down). */
export const RepoTileContext = createContext<DiffTileId | undefined>(undefined);
