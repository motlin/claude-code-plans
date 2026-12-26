/** Upstream's chat-panel width the rail docks at with no pane open: chat 320 + flat band 320. */
const ALONE_WIDTH = 640;
/** Upstream's chat-panel width the rail docks at beside an open pane. */
const BESIDE_PANE_WIDTH = 800;

export type RailFit = "beside-pane" | "alone" | "none";

export function railFit(width: number): RailFit
{
	if (width >= BESIDE_PANE_WIDTH) return "beside-pane";
	return width >= ALONE_WIDTH ? "alone" : "none";
}

export function railFits(fit: RailFit, hasPanes: boolean): boolean
{
	return hasPanes ? fit === "beside-pane" : fit !== "none";
}
