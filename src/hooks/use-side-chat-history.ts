import {type KeyboardEvent, type RefObject, useState} from "react";
import {flushSync} from "react-dom";

import {type HistoryNavigator, historyKeyApplies, historyNavigator} from "../lib/prompt-history";
import {editQueued, setSideChatDraft, type SideChatEntry, useSideChat} from "../lib/side-chat-store";

export interface SideChatHistory
{
	/** Takes a queued question back into the input, with the caret after it and the draft it leads. */
	editQueuedQuestion: (id: string) => void;
	/** ↑ or ↓ in the input. Returns false when the key is the caret's. */
	handleArrow: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
	/** Ends an active walk and brings its draft back. Returns false when there is none. */
	restoreDraft: () => boolean;
	/** Typing or sending makes the text a draft of its own. */
	end: () => void;
}

/** Newest first, without repeats in a row. */
function askedQuestions(entries: readonly SideChatEntry[]): string[]
{
	return entries
		.map(({question}) => question)
		.filter((question, index, questions) => question !== questions[index - 1])
		.toReversed();
}

/** The side chat input's recall: ↑ in an empty box takes back the last queued question, else ↑ and ↓ walk the asked ones. */
export function useSideChatHistory(sessionId: string, inputRef: RefObject<HTMLTextAreaElement | null>): SideChatHistory
{
	const {entries, queue, draft} = useSideChat(sessionId);
	const [lastWalk, setWalk] = useState<HistoryNavigator | null>(null);
	// Anything else that changed the text, such as Edit on a queued question, ends the walk.
	const walk = lastWalk?.text === draft ? lastWalk : null;

	/** Changes the draft, then puts the caret at the start or end of the new text. */
	function show(change: () => void, caret: "start" | "end")
	{
		// The input has to hold the new text before the caret can move in it.
		flushSync(change);
		const input = inputRef.current;
		if (input === null) return;
		const at = caret === "start" ? 0 : input.value.length;
		input.setSelectionRange(at, at);
	}

	function editQueuedQuestion(id: string)
	{
		show(() =>
		{
			editQueued(sessionId, id);
		}, "end");
		inputRef.current?.focus();
	}

	function handleArrow(event: KeyboardEvent<HTMLTextAreaElement>): boolean
	{
		if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing)
			return false;
		const {selectionStart, selectionEnd} = event.currentTarget;
		if (!historyKeyApplies(event.key, draft, selectionStart, selectionEnd)) return false;
		const up = event.key === "ArrowUp";
		const lastQueued = queue.at(-1);
		if (up && draft === "" && lastQueued !== undefined)
		{
			editQueuedQuestion(lastQueued.id);
			return true;
		}
		const from = walk ?? historyNavigator(askedQuestions(entries), draft);
		const next = up ? from.up() : from.down();
		if (next === null) return false;
		show(
			() =>
			{
				setWalk(next.active ? next : null);
				setSideChatDraft(sessionId, next.text);
			},
			up ? "start" : "end",
		);
		return true;
	}

	function restoreDraft(): boolean
	{
		if (walk === null) return false;
		show(() =>
		{
			setWalk(null);
			setSideChatDraft(sessionId, walk.draft);
		}, "end");
		return true;
	}

	return {
		editQueuedQuestion,
		handleArrow,
		restoreDraft,
		end: () =>
		{
			setWalk(null);
		},
	};
}
