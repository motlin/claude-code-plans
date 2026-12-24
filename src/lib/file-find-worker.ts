import {useMemo, useState, useSyncExternalStore} from "react";

import type {RegExpAnswer, RegExpSearch} from "./file-find-regexp";
import
{
	FILE_MATCH_LIMIT,
	fileFindMatcher,
	type FindMatcher,
	findPattern,
	type FindOptions,
	skipsLine,
} from "./find-in-file";

/** How long the worker may go without answering before its pattern is refused. */
const REFUSE_AFTER_MS = 2000;

type StartWorker = () => Worker;

interface MatcherStore
{
	get: () => FindMatcher | null;
	subscribe: (listener: () => void) => () => void;
}

function startRegExpWorker(): Worker
{
	return new Worker(
		new URL("./file-find-regexp.worker.ts", import.meta.url),
		{
			type: "module",
			name: "file-find-regexp",
		},
	);
}

function refusedMatcher(): FindMatcher
{
	return Object.assign(
		(): [number, number][] => [],
		{
			isRegExp: true,
			isRefused: true,
			isUnanswered: false,
			awaits: () => false,
		},
	);
}

/**
 * A matcher that answers from the regexp worker (upstream c5cf26fff `Ne`), so a
 * pattern that backtracks forever cannot hang the page. Matching a line without an
 * answer asks the worker for it, and the store changes as answers arrive.
 */
function workerMatcherStore(pattern: RegExp, mainThreadMatcher: FindMatcher, startWorker: StartWorker): MatcherStore
{
	const answers = new Map<string, [number, number][]>();
	const wanted = new Set<string>();
	const listeners = new Set<() => void>();
	let current = answeredMatcher(true);
	let settled = false;
	let stopSearch: (() => void) | null = null;

	function answeredMatcher(isUnanswered: boolean): FindMatcher
	{
		const awaits = (line: string) => !answers.has(line) && !skipsLine(true, line);
		return Object.assign(
			(line: string): [number, number][] =>
			{
				if (awaits(line))
				{
					wanted.add(line);
					searchWanted();
				}
				return answers.get(line)?.slice() ?? [];
			},
			{
				isRegExp: true,
				isRefused: false,
				isUnanswered,
				awaits,
			},
		);
	}

	function show(matcher: FindMatcher): void
	{
		current = matcher;
		for (const listener of [...listeners]) listener();
	}

	function stop(): void
	{
		stopSearch?.();
		stopSearch = null;
	}

	/** Give up on the worker: `matcher` answers from now on. */
	function settle(matcher: FindMatcher): void
	{
		settled = true;
		stop();
		show(matcher);
	}

	function matchOnMainThread(error: unknown): void
	{
		console.error("[file-find-worker]", error);
		settle(mainThreadMatcher);
	}

	function searchWanted(): void
	{
		if (listeners.size === 0 || settled || stopSearch !== null || wanted.size === 0) return;
		let stopped = false;
		stopSearch = () =>
		{
			stopped = true;
		};
		// A scan asks for one line at a time, so wait for it to finish and send them all together.
		queueMicrotask(() =>
		{
			if (!stopped) search();
		});
	}

	function search(): void
	{
		let worker: Worker;
		try
		{
			worker = startWorker();
		}
		catch (error)
		{
			matchOnMainThread(error);
			return;
		}
		const lines = [...wanted];
		let answered = 0;
		let refusal: ReturnType<typeof setTimeout> | undefined;
		let stopped = false;
		stopSearch = () =>
		{
			stopped = true;
			clearTimeout(refusal);
			worker.terminate();
		};
		worker.addEventListener("error", () =>
		{
			if (stopped) return;
			if (refusal === undefined) matchOnMainThread(new Error("File find worker did not start"));
			else settle(refusedMatcher());
		});
		worker.addEventListener("message", ({data}: MessageEvent<RegExpAnswer>) =>
		{
			if (stopped) return;
			clearTimeout(refusal);
			const newlyAnswered = lines.slice(answered, data.answered);
			answered = data.answered;
			for (const line of newlyAnswered)
			{
				answers.set(line, []);
				wanted.delete(line);
			}
			for (let match = 0; match < data.matches.length; match += 3)
			{
				const [index = 0, start = 0, end = 0] = data.matches.subarray(match, match + 3);
				answers.get(lines[index] ?? "")?.push([start, end]);
			}
			if (answered === lines.length) stop();
			else refusal = setTimeout(settle, REFUSE_AFTER_MS, refusedMatcher());
			if (newlyAnswered.length > 0) show(answeredMatcher(false));
			searchWanted();
		});
		const request: RegExpSearch =
		{
			source: pattern.source,
			flags: pattern.flags,
			lines,
			maxMatches: FILE_MATCH_LIMIT,
		};
		worker.postMessage(request);
	}

	return {
		get: () => current,
		subscribe: (listener) =>
		{
			listeners.add(listener);
			searchWanted();
			return () =>
			{
				listeners.delete(listener);
				if (listeners.size === 0) stop();
			};
		},
	};
}

/** Regexps run in the worker, if there is one; every other query matches on the main thread (upstream `Fe`). */
function matcherStore(query: string, options: FindOptions, startWorker: StartWorker | null): MatcherStore
{
	const matcher = fileFindMatcher(query, options);
	const pattern = matcher?.isRegExp === true ? findPattern(query, options) : null;
	if (matcher !== null && pattern !== null && startWorker !== null)
	{
		return workerMatcherStore(pattern, matcher, startWorker);
	}
	return {
		get: () => matcher,
		subscribe: () => () => undefined,
	};
}

/** Shows the `previous` pattern's matches while asking `next` for the same lines (upstream `Pe`). */
function heldMatcher(previous: FindMatcher, next: FindMatcher): FindMatcher
{
	return Object.assign(
		(line: string) =>
		{
			next(line);
			return previous(line);
		},
		{
			isRegExp: true,
			isRefused: previous.isRefused,
			isUnanswered: true,
			awaits: () => false,
		},
	);
}

/**
 * The matcher for a find query, or `null` when the query cannot match (upstream
 * `Ie`). It is a new function whenever more of its answers are in, so a scan keyed on
 * it reruns. `options` must keep its identity while it is unchanged.
 */
export function useLineMatcher(
	query: string,
	options: FindOptions,
	startWorker: StartWorker | null = typeof Worker === "undefined" ? null : startRegExpWorker,
): FindMatcher | null
{
	const store = useMemo(() => matcherStore(query, options, startWorker), [query, options, startWorker]);
	const matcher = useSyncExternalStore(store.subscribe, store.get, store.get);
	const [answered, setAnswered] = useState<FindMatcher | null>(null);
	const isUnanswered = matcher?.isUnanswered === true;
	const latest = matcher?.isRegExp === true ? matcher : null;
	if (!isUnanswered && latest !== answered) setAnswered(() => latest);
	return useMemo(
		() => (matcher?.isUnanswered === true && answered !== null ? heldMatcher(answered, matcher) : matcher),
		[matcher, answered],
	);
}
