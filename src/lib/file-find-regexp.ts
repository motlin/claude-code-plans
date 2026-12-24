import {patternMatches} from "./find-in-file";

/** How often a running search sends the answers it has so far. */
const ANSWER_INTERVAL_MS = 250;

/** The lines the regexp worker searches. */
export interface RegExpSearch
{
	source: string;
	flags: string;
	lines: string[];
	maxMatches: number;
}

export interface RegExpAnswer
{
	/** How many of the lines have been searched, over all the answers so far. */
	answered: number;
	/** The matches since the last answer, flattened as line index, start, end. */
	matches: Uint32Array<ArrayBuffer>;
}

/**
 * Search each line (upstream `fileFindRegExpWorker`). The first answer, before any
 * line, tells the page that the worker runs: silence after it means a slow pattern.
 */
export function searchLines(
	{source, flags, lines, maxMatches}: RegExpSearch,
	answer: (answer: RegExpAnswer) => void,
	now: () => number = () => performance.now(),
): void
{
	const pattern = new RegExp(source, flags);
	let matches: number[] = [];
	let count = 0;
	let answeredAt = now();
	answer(
		{
			answered: 0,
			matches: new Uint32Array(),
		},
	);
	for (const [index, line] of lines.entries())
	{
		if (index > 0 && now() - answeredAt >= ANSWER_INTERVAL_MS)
		{
			answer(
				{
					answered: index,
					matches: Uint32Array.from(matches),
				},
			);
			matches = [];
			answeredAt = now();
		}
		if (count >= maxMatches) continue;
		for (const [start, end] of patternMatches(pattern, line))
		{
			matches.push(index, start, end);
			count++;
		}
	}
	answer(
		{
			answered: lines.length,
			matches: Uint32Array.from(matches),
		},
	);
}
