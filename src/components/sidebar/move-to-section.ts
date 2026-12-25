import {unpin} from "../../lib/pin-store";
import {assign, readSessionGroupState} from "../../lib/session-group-store";
import {requestRevealRow} from "./reveal-row-store";

/** Upstream `kq` → `pD`: a session moved to another manual section from a menu is brought into view there. */
export function moveToSection(sessionId: string, groupId: string): void
{
	const moved = readSessionGroupState().assignments[sessionId] !== groupId;
	assign(sessionId, groupId);
	if (moved) requestRevealRow(sessionId);
}

/**
 * Upstream `bv`: an unpinned session goes back to its own section and is brought into view there, or a toast
 * names that section when it is hidden.
 */
export function unpinToSection(sessionId: string): void
{
	unpin(sessionId);
	requestRevealRow(sessionId);
}
