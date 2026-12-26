import {flushSync} from "react-dom";

import {getContextChips, type PrefillResult, prefillEmptyComposer, submitComposer} from "./context-attach";

/**
 * Upstream's slash-correction runner (cf6ae6197 `Sa`): puts `/command` into the session's empty composer and submits it
 * as Enter would, so the commands the composer handles itself still are. A draft, attachment or bash mode refuses it.
 */
export function runComposerCommand(sessionId: string, command: string, ignoreStrayEnter: boolean): PrefillResult
{
	if (getContextChips(sessionId).length > 0) return "has_draft";
	// The submit reads the rendered text.
	const result = flushSync(() =>
		prefillEmptyComposer(
			sessionId,
			`/${command} `,
			{
				ignoreStrayEnter,
			},
		),
	);
	if (result === "inserted") submitComposer(sessionId);
	return result;
}
