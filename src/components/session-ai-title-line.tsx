import {useSecondaryAiTitle} from "../hooks/use-secondary-ai-title";
import {TITLE_TEXT_START_CLASS} from "./titlebar-classes";

/** A muted line below the session titlebar's divider, in line with the title, naming the CLI's AI title when a /rename title replaced it. */
export function SessionAiTitleLine({title, aiTitle}: {title: string; aiTitle: string | null | undefined})
{
	const secondary = useSecondaryAiTitle(title, aiTitle);
	if (secondary === null) return null;
	return (
		<p
			data-session-ai-title
			title="AI-generated title"
			className={`truncate bg-surface-2 py-1 text-[12px] leading-4 text-ink-muted ${TITLE_TEXT_START_CLASS}`}
		>
			{secondary}
		</p>
	);
}
