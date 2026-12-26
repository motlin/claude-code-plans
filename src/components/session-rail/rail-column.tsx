import type {ReactNode} from "react";

import {useRailFirstCardStyle} from "../../lib/session-rail-store";

/**
 * Upstream `uw` (shared-20): the docked column is the flat pane band, bleeding through the tile's padding to its bottom
 * edge, with a seam border and the pane ground (`cds-pane-ground` is bg-surface-2, which the session tile collapses to
 * surface-1). The loaded rail and the loading frame both draw it, so the rail does not move when the session loads. Its
 * skeleton's first card takes the height remembered for the session.
 */
export function RailColumn({sessionId, children}: {sessionId: string | undefined; children: ReactNode})
{
	return (
		<div
			data-epitaxy-rail-column=""
			data-session-rail-flat=""
			style={useRailFirstCardStyle(sessionId)}
			className="absolute top-0 -bottom-[var(--tiles-padding,0px)] md:-bottom-[calc(var(--tiles-padding,0px)-var(--spacing)*0.75)] flex w-[var(--session-rail-w,17.5rem)] flex-col end-[var(--session-rail-end)] border-s border-seam bg-surface-2 [&>*]:w-full"
		>
			{children}
		</div>
	);
}
