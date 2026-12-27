import {isSessionActiveInStore} from "./active-session-store";
import {ACTIVE_SESSION_WINDOW_MS} from "./active-session-window";
import {getRegistrySessionState, sessionRegistryRead} from "./session-registry-store";

/**
 * Whether the session has a Claude open, for the session page's data: hooks saw it start or the CLI registry lists it.
 * Undefined while that can't be told: the registry is unread, or the transcript's last record (`lastRecordAt`,
 * undefined when it is not indexed) is too recent to call a session neither of them knows ended.
 */
export async function servedSessionLiveness(
	sessionId: string,
	lastRecordAt: number | undefined,
): Promise<boolean | undefined>
{
	const registryRead = await sessionRegistryRead();
	if (isSessionActiveInStore(sessionId) || getRegistrySessionState(sessionId) !== null) return true;
	if (!registryRead || lastRecordAt === undefined || Date.now() - lastRecordAt < ACTIVE_SESSION_WINDOW_MS)
		return undefined;
	return false;
}
