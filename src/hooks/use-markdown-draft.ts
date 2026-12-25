import {useCallback, useEffect, useRef} from "react";

/**
 * The unsaved text of a markdown edit page. `save` passes it to `write`, or does nothing when it is what the file
 * already holds.
 */
export function useMarkdownDraft(
	markdown: string,
	write: (draft: string) => Promise<unknown>,
):
{
	change: (draft: string) => void;
	save: () => Promise<void>;
}
{
	const draft = useRef(markdown);
	const saved = useRef(markdown);

	useEffect(() =>
	{
		draft.current = markdown;
		saved.current = markdown;
	}, [markdown]);

	const change = useCallback((next: string) =>
	{
		draft.current = next;
	}, []);

	const save = useCallback(async () =>
	{
		const text = draft.current;
		if (text === saved.current) return;
		await write(text);
		saved.current = text;
	}, [write]);

	return {
		change,
		save,
	};
}
