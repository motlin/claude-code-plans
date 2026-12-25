import {assistantHeading, userHeading} from "../lib/transcript-action-targets";

/**
 * Upstream claude.ai/code opens every turn wrapper with a visually hidden
 * heading quoting the turn ("You said: ..." / "Claude responded: ..."), giving
 * screen readers a heading list to navigate the transcript turn by turn. It is
 * hidden from sight and from text selection, so copying a turn never picks it up.
 * Code's config sets `turnHeadingLevel: 3`; the marker keeps it out of in-app Find and
 * the roving announcement. Both speakers share one shape: upstream puts `data-transcript-words`
 * on the roving region, never the heading.
 */
export function TurnHeading({speaker, text}: {speaker: "user" | "assistant"; text: string})
{
	const heading = speaker === "user" ? userHeading(text) : assistantHeading(text);
	if (heading === null) return null;
	return (
		<h3 data-find-omitted="" className="sr-only select-none">
			{heading}
		</h3>
	);
}
