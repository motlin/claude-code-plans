import type {FitAddon, Terminal} from "ghostty-web";

/** xterm's scrollbar lane, `overviewRuler?.width || 14`, which its fit keeps clear of the grid. */
export const TERMINAL_SCROLLBAR_LANE_PX = 14;

const MINIMUM_COLUMNS = 2;
/** `getMetrics().width` is whole device pixels over the pixel ratio, so an exact fit can land just under a column. */
const COLUMN_TOLERANCE = 1e-6;

/**
 * Fits columns as xterm does: 14px stays free for the scrollbar lane, or nothing when the terminal keeps no
 * scrollback. ghostty-web always reserves 15px and has no option for it. Every fit goes through
 * `proposeDimensions`, ghostty's own refit after a font change included.
 */
export function installTerminalFit(terminal: Terminal, fitAddon: FitAddon): void
{
	const proposeDimensions = fitAddon.proposeDimensions.bind(fitAddon);
	fitAddon.proposeDimensions = () =>
	{
		const proposed = proposeDimensions();
		const {element, renderer} = terminal;
		if (!proposed || !element || !renderer) return undefined;
		const {paddingLeft, paddingRight} = getComputedStyle(element);
		const padding = (Number.parseFloat(paddingLeft) || 0) + (Number.parseFloat(paddingRight) || 0);
		const lane = terminal.options.scrollback === 0 ? 0 : TERMINAL_SCROLLBAR_LANE_PX;
		const columns = (element.clientWidth - padding - lane) / renderer.getMetrics().width;
		return {
			cols: Math.max(MINIMUM_COLUMNS, Math.floor(columns + COLUMN_TOLERANCE)),
			rows: proposed.rows,
		};
	};
}
