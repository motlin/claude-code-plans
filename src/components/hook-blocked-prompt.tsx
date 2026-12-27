import {useState} from "react";

import {HOOK_GAVE_NO_REASON} from "../lib/hook-notice-copy";
import {capDetails, splitHookWords} from "../lib/hook-prompt-block";
import {MARKER_LABEL_ROW_CLASS, MARKER_ROOT_CLASS, MarkerWarningIcon} from "./api-error-card";
import {ApprovalActionButton} from "./approval-action-button";
import {ErrorCardShell} from "./error-card-shell";
import {ErrorDetails, type ErrorDetailsContent} from "./error-details";

const BLOCKED_BY_HOOK = "Prompt blocked by a hook";

/**
 * Entries whose Edit prompt already filled the composer (upstream's module Set
 * `BX`): the button stays hidden across remounts until a reload.
 */
const editedEntries = new Set<string>();

/**
 * Upstream's "A hook blocked your prompt" card (c39f31ec0 `tP`), drawn when the
 * blocked prompt is the transcript's last entry. The hint is the hook's own words;
 * View details shows the original prompt, then the rest of the reason under "Hook".
 * Edit prompt hands a typed prompt to the composer and hides once that worked
 * (`onEditPrompt` returns false when the composer refused it).
 */
export function HookBlockedPromptCard({
	entryKey,
	reason,
	hookWords,
	originalPrompt,
	promptNotTyped = false,
	onEditPrompt,
}: {
	/** Identifies the entry for the once-per-entry edited memory. */
	entryKey: string;
	reason: string;
	hookWords?: string | undefined;
	originalPrompt?: string | undefined;
	/** The user didn't type the blocked prompt, so the headline doesn't call it theirs and it can't be edited. */
	promptNotTyped?: boolean | undefined;
	onEditPrompt?: ((text: string) => boolean) | undefined;
})
{
	const [edited, setEdited] = useState(() => editedEntries.has(entryKey));
	const {hint, detail} = splitHookWords(reason, hookWords);
	const details: ErrorDetailsContent = {};
	if (originalPrompt !== undefined)
	{
		details.body = capDetails(originalPrompt);
		details.raw = details.body;
	}
	if (detail !== "")
	{
		details.section =
		{
			label: "Hook",
			text: detail,
		};
	}
	const hasDetails = originalPrompt !== undefined || detail !== "";
	const action =
		originalPrompt !== undefined && !promptNotTyped && onEditPrompt !== undefined && !edited ? (
			<ApprovalActionButton
				variant="primary"
				onClick={() =>
				{
					if (!onEditPrompt(originalPrompt)) return;
					editedEntries.add(entryKey);
					setEdited(true);
				}}
			>
				Edit prompt
			</ApprovalActionButton>
		) : undefined;
	return (
		<ErrorCardShell
			data={
			{
				"data-hook-blocked-card": "",
			}}
			headline={promptNotTyped ? BLOCKED_BY_HOOK : "A hook blocked your prompt"}
			hint={hint || HOOK_GAVE_NO_REASON}
			icon="warning"
		>
			{(hasDetails || action !== undefined) && (
				<ErrorDetails details={hasDetails ? details : undefined} inCard actions={action} />
			)}
		</ErrorCardShell>
	);
}

/**
 * Upstream's "Prompt blocked by a hook" marker (c39f31ec0 `XN`), drawn once
 * anything follows the blocked prompt. View details shows the hook's own words, then the rest of its reason.
 */
export function HookBlockedPromptMarker({reason, hookWords}: {reason: string; hookWords?: string | undefined})
{
	const {hint, detail} = splitHookWords(reason, hookWords);
	const text = `${hint}\n\n${detail}`.trim();
	return (
		<div data-hook-blocked-marker="" className={MARKER_ROOT_CLASS}>
			<div className={MARKER_LABEL_ROW_CLASS}>
				<MarkerWarningIcon />
				<span className="min-w-0 text-body text-secondary break-words">{BLOCKED_BY_HOOK}</span>
			</div>
			{text !== "" && (
				<ErrorDetails
					details={
					{
						body: text,
						raw: text,
					}}
					inCard={false}
				/>
			)}
		</div>
	);
}
