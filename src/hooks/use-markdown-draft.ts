import {useCallback, useEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";

import {useUnloadGuard} from "./use-unload-guard";

/**
 * The unsaved text of a markdown edit page. `save` passes it to `write`, or does nothing when it is what the file
 * already holds. While `dirty`, reloading or closing the tab asks first; `discard` forgets the edits.
 */
export function useMarkdownDraft(
	markdown: string,
	write: (draft: string) => Promise<unknown>,
):
{
	dirty: boolean;
	discard: () => void;
	change: (draft: string) => void;
	save: () => Promise<void>;
}
{
	const draft = useRef(markdown);
	const saved = useRef(markdown);
	const [dirty, setDirty] = useState(false);
	useUnloadGuard(dirty);

	useEffect(() =>
	{
		draft.current = markdown;
		saved.current = markdown;
		setDirty(false);
	}, [markdown]);

	const change = useCallback((next: string) =>
	{
		draft.current = next;
		setDirty(next !== saved.current);
	}, []);

	const discard = useCallback(() =>
	{
		draft.current = saved.current;
		setDirty(false);
	}, []);

	const save = useCallback(async () =>
	{
		const text = draft.current;
		if (text === saved.current) return;
		await write(text);
		saved.current = text;
		// Drawn before the caller goes on, so its own navigation isn't asked about.
		flushSync(() =>
		{
			setDirty(draft.current !== text);
		});
	}, [write]);

	return {
		dirty,
		discard,
		change,
		save,
	};
}
