import {PINNED_PROMPT_PAD} from "./pinned-prompt";

/** One item of the live turn, in transcript order (upstream c0b85942d `ca`). */
export interface AnswerItem
{
	key: string;
	kind: "work" | "words" | "other";
}

/** A boundary the view kept following past, with the answer's text at that time if the view was pinned. */
export interface HeldBoundary
{
	key: string;
	text?: string;
}

/** Upstream `ga`: the index of the answer's first words, or -1 unless the turn's work comes right before them. */
export function answerBoundary(items: readonly AnswerItem[]): number
{
	const boundary = items.findLastIndex((item) => item.kind !== "words") + 1;
	return boundary < items.length && items[boundary - 1]?.kind === "work" ? boundary : -1;
}

/**
 * Upstream `ga`'s `m`: whether the answer just started. Its words are new, and the work before them was the last thing
 * shown, or the work shown after that is gone. A held boundary counts again while its text is unchanged; upstream
 * passes `held` only once the turn has stopped responding.
 */
export function isNewBoundary({
	previous,
	next,
	boundary,
	held,
	currentText,
}: {
	previous: readonly AnswerItem[];
	next: readonly AnswerItem[];
	boundary: number;
	held?: HeldBoundary | undefined;
	currentText?: string | undefined;
}): boolean
{
	const words = next[boundary];
	const work = next[boundary - 1];
	if (words === undefined || work === undefined) return false;
	if (held?.key === words.key && (held.text === undefined || held.text === currentText)) return true;

	const hasKey = (items: readonly AnswerItem[], key: string) => items.some((item) => item.key === key);
	const workIndex = previous.findLastIndex((item) => item.key === work.key);
	const tail = previous.at(-1);
	const tailWorkGone = tail?.kind === "work" && !hasKey(next, tail.key);
	return (
		previous[workIndex]?.kind === "work" &&
		(tailWorkGone || previous[workIndex + 1]?.kind !== "words") &&
		!hasKey(previous, words.key)
	);
}

/** Upstream `ga`: whether the answer's first line stays below the pinned prompt copy once scrolled to the end. */
export function answerFits({
	elementTop,
	usableTop,
	distanceToEnd,
	room,
}: {
	elementTop: number;
	usableTop: number;
	distanceToEnd: number;
	room: number;
}): boolean
{
	return elementTop - usableTop - distanceToEnd >= PINNED_PROMPT_PAD + room - 1;
}

/**
 * Upstream `ga`: keep following and hold the boundary for later, rest at the answer's first line, or go back to
 * following the end.
 */
export function restDecision({fits, responding}: {fits: boolean; responding: boolean}): "hold" | "rest" | "follow"
{
	if (!fits) return "rest";
	return responding ? "hold" : "follow";
}

/**
 * Upstream shared-903 `LR`: the scroll offset from the row's top that parks the answer's first line under the pinned
 * copy, or right below the prompt's own bubble when that is nearer.
 */
export function restOffset({
	elementTopInRow,
	room,
	promptDistance = Infinity,
}: {
	elementTopInRow: number;
	room: number;
	promptDistance?: number | undefined;
}): number
{
	return elementTopInRow - (PINNED_PROMPT_PAD + Math.min(room, promptDistance));
}
