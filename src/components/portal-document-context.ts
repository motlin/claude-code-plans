import {createContext} from "react";

/**
 * The document portalled UI is drawn into, or null for the page's own. The side chat's pop-out sets it to its window's
 * document, so what a control there opens appears beside it instead of in the main window.
 */
export const PortalDocumentContext = createContext<Document | null>(null);
