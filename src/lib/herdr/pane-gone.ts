import {hmrPersist} from "../hmr-persist";
import {splitHerdrId} from "./herdr-id";
import {herdrSocketPathForServer} from "./servers";

/** Ask herdr for a fresh snapshot; true when it no longer lists the pane, which the pane table then drops. */
export type PaneGoneCheck = (paneId: string) => Promise<boolean>;

const paneGoneChecks = hmrPersist<Map<string, PaneGoneCheck>>("herdrPaneGoneChecks", () => new Map());

/** Each event bridge registers the check for its own herdr server; returns the unregister. */
export function registerPaneGoneCheck(socketPath: string, check: PaneGoneCheck): () => void
{
	paneGoneChecks.set(socketPath, check);
	return () =>
	{
		if (paneGoneChecks.get(socketPath) === check) paneGoneChecks.delete(socketPath);
	};
}

/** False when no bridge tracks the pane's server, since nothing would announce the pane coming back. */
export async function isHerdrPaneGone(paneId: string): Promise<boolean>
{
	const check = paneGoneChecks.get(herdrSocketPathForServer(splitHerdrId(paneId).session));
	return check === undefined ? false : check(paneId);
}
