import {useState} from "react";

import type {AwayRecap} from "../lib/away-recap";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";

export interface AwayRecapCardProps extends AwayRecap
{
	sessionId: string;
}

/** Upstream `a4`: each session's dismissed `recapAt`. */
const DISMISSED_KEY_PREFIX = "epitaxy.awayRecapDismissed:";

function readDismissedAt(sessionId: string): number | undefined
{
	try
	{
		const raw = localStorage.getItem(DISMISSED_KEY_PREFIX + sessionId);
		return raw === null ? undefined : Number(raw);
	}
	catch
	{
		// Unreadable storage: nothing was dismissed.
		return undefined;
	}
}

function writeDismissedAt(sessionId: string, recapAt: number): void
{
	try
	{
		localStorage.setItem(DISMISSED_KEY_PREFIX + sessionId, String(recapAt));
	}
	catch
	{
		// Storage unavailable: the card stays hidden until it remounts.
	}
}

/**
 * Upstream `Mve` in its `s4` shell: the CLI's away recap as a card after the last row. Dismissing hides this `recapAt`
 * for good; a newer recap shows again. Storage is read once on mount, so key the card by session.
 */
export function AwayRecapCard({sessionId, recap, recapAt}: AwayRecapCardProps)
{
	const [dismissedAt, setDismissedAt] = useState(() => readDismissedAt(sessionId));
	if (dismissedAt === recapAt) return null;
	return (
		<section
			role="status"
			className="overflow-clip rounded-r7 border bg-surface-1 shadow-[0_1px_2px_color-mix(in_srgb,var(--cds-black)_3%,transparent)]"
		>
			<header className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
				<h3 className="text-caption font-medium text-secondary">Recap</h3>
				<CdsButton
					variant="ghost"
					iconOnly
					icon={<Icon name="X" size="auto" />}
					aria-label="Dismiss recap"
					className="-me-1.5 text-secondary hover:bg-alpha-2"
					onMouseDown={(event) =>
					{
						// The press keeps focus where it was, as upstream.
						event.preventDefault();
					}}
					onClick={() =>
					{
						setDismissedAt(recapAt);
						writeDismissedAt(sessionId, recapAt);
					}}
				/>
			</header>
			<p dir="auto" className="break-words p-3 text-footnote italic text-secondary">
				<bdi>{recap}</bdi>
			</p>
		</section>
	);
}
