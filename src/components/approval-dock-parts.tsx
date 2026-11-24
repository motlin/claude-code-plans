import {StatusPulse} from "./status-dot";

/**
 * Upstream's docked card backdrop (c2d1aeb56 `y()`): `bg-surface-panel shadow-panel-sm` behind the card's content,
 * here as the local surface-2 and the approval card shadow.
 */
export function ApprovalDockBackdrop()
{
	return (
		<div
			aria-hidden="true"
			data-surface="sidebar"
			className="absolute inset-0 -z-[1] rounded-[inherit] pointer-events-none bg-surface-2 shadow-[var(--approval-card-shadow)]"
		/>
	);
}

const TERMINAL_FOOTNOTE = "Answer in the terminal running this session.";

/**
 * Stands where upstream docks the pending question card, directly above the composer,
 * when no hook reported the question: the awaiting dot and a plain line, with
 * no options to pick, since the question itself is not on disk yet. A pending
 * MCP form or url elicitation names its server in `title` and adds its `message`.
 */
export function WaitingForInputNotice({
	title = "Waiting for your input",
	message,
}:
{
	title?: string;
	message?: string;
} = {})
{
	return (
		<div
			role="status"
			aria-label={title}
			data-waiting-input-notice
			className="flex items-start gap-2 rounded-r7 bg-surface-2 p-3 text-body text-primary shadow-[var(--approval-card-shadow)]"
		>
			<span aria-hidden="true" className="flex h-[19px] shrink-0 items-center">
				<StatusPulse kind="awaiting" />
			</span>
			<span className="flex min-w-0 flex-col">
				<span className="font-[580]">{title}</span>
				{message !== undefined && (
					<span className="text-footnote text-secondary whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
						{message}
					</span>
				)}
				<span className="text-footnote text-secondary">{TERMINAL_FOOTNOTE}</span>
			</span>
		</div>
	);
}
