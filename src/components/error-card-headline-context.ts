import {createContext} from "react";

/** The error card headline's id, which names the action group that `ErrorDetails` draws inside the card. */
export const ErrorCardHeadlineIdContext = createContext<string | undefined>(undefined);
