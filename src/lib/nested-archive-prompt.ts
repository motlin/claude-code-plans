import {useSyncExternalStore} from "react";

import type {NestedArchiveFacts} from "./nested-archive-copy";

/** Archive the whole family, only its head, or (null) nothing. */
export type NestedArchiveChoice = "all" | "only" | null;

export interface NestedArchivePrompt
{
	facts: NestedArchiveFacts;
	/** False once answered; the facts stay so the closing dialog keeps its copy. */
	open: boolean;
	answer: (choice: NestedArchiveChoice) => void;
}

let current: NestedArchivePrompt | null = null;
const listeners = new Set<() => void>();

function show(prompt: NestedArchivePrompt): void
{
	current = prompt;
	for (const listener of listeners) listener();
}

/** Opens the prompt and resolves with the answer. One prompt per window: a new one cancels the one before it. */
export async function askNestedArchive(facts: NestedArchiveFacts): Promise<NestedArchiveChoice>
{
	if (current?.open === true) current.answer(null);
	return new Promise((resolve) =>
	{
		const prompt: NestedArchivePrompt =
		{
			facts,
			open: true,
			answer: (choice) =>
			{
				if (current !== prompt) return;
				show(
					{
						...prompt,
						open: false,
					},
				);
				resolve(choice);
			},
		};
		show(prompt);
	});
}

function subscribe(listener: () => void): () => void
{
	listeners.add(listener);
	return () =>
	{
		listeners.delete(listener);
	};
}

export function useNestedArchivePrompt(): NestedArchivePrompt | null
{
	return useSyncExternalStore(
		subscribe,
		() => current,
		() => null,
	);
}
