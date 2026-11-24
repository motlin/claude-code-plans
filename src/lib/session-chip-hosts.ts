import {SESSION_CHIP_ATTR} from "./client-markdown";

/**
 * Marks a chip host already taken over by a React island. It lives on the element under a registry symbol, not in
 * module state, so a hot-reloaded copy of this module re-running over the same DOM still finds it.
 */
const TAKEN_OVER_KEY = Symbol.for("claude-code-browser.sessionChipTakenOver");

type ChipHost = HTMLElement &
{
	[TAKEN_OVER_KEY]?: true;
};

/**
 * The session chip hosts under `root`, each emptied of its server-rendered chip for a React island to draw into
 * through a portal. Idempotent: a host already taken over keeps the chip React drew in it.
 */
export function takeOverSessionChipHosts(root: ParentNode): HTMLElement[]
{
	return [...root.querySelectorAll<ChipHost>(`[${SESSION_CHIP_ATTR}]`)].map((host) =>
	{
		if (host[TAKEN_OVER_KEY] !== true)
		{
			host[TAKEN_OVER_KEY] = true;
			host.replaceChildren();
		}
		return host;
	});
}
