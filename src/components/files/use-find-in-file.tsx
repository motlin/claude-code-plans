import {type KeyboardEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState} from "react";

import {useLineMatcher} from "../../lib/file-find-worker";
import
{
	currentMatch,
	DEFAULT_FIND_OPTIONS,
	type FileFindScan,
	type FindAnchor,
	type FindOptions,
	foldCase,
	nearestMatch,
	scanFileFind,
	scanPlainFind,
	stepFileFind,
} from "../../lib/find-in-file";
import {registerFindInFile} from "../../lib/find-in-file-request";
import {sharedFindOptions, toggleFindOption} from "../../lib/find-options";
import {matchesShortcut} from "../../lib/shortcuts/match";
import {FindBar} from "./find-in-file";
import {clearFindHighlights, collectFindBlocks, paintFindHighlights} from "./find-highlights";
import type {FindHighlight, SourceEditorHandle} from "./source-editor";

const NO_MATCH: FindAnchor =
{
	kind: "index",
	index: -1,
};
const FIRST_MATCH: FindAnchor =
{
	kind: "index",
	index: 0,
};
const EMPTY_SCAN: FileFindScan =
{
	lines: [],
	longLines: false,
	waiting: [],
	resume: null,
};

/**
 * Find in file: a ⌘F bar claimed only while focus is inside the pane (upstream
 * c5cf26fff `Ke`). Source view scans the file text, since virtualized rows may not
 * be mounted; rendered markdown counts what is in the DOM.
 */
export function useFindInFile({
	path,
	viewerRef,
	editorRef,
	content,
	sourceMode,
	caretLine,
	line,
	findQuery,
}: {
	path: string;
	viewerRef: RefObject<HTMLDivElement | null>;
	editorRef: RefObject<SourceEditorHandle | null>;
	content: string | undefined;
	sourceMode: boolean;
	/** The one-based line of the source editor's caret. */
	caretLine: number;
	line: number | undefined;
	findQuery: string | undefined;
})
{
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [options, setOptions] = useState<FindOptions>(DEFAULT_FIND_OPTIONS);
	const [anchor, setAnchor] = useState<FindAnchor>(NO_MATCH);
	/** Where the caret was at the last search or step; once it moves, stepping starts from it. */
	const [steppedCaretLine, setSteppedCaretLine] = useState(caretLine);
	const [domTotal, setDomTotal] = useState(0);
	const inputRef = useRef<HTMLInputElement>(null);
	const openerRef = useRef<Element | null>(null);
	const [scrollRequest, setScrollRequest] = useState(0);
	const scrolledRef = useRef(0);
	const [focusRequest, setFocusRequest] = useState(0);

	// A content search hit opens the bar prefilled, on the match at its line.
	const [seenTarget, setSeenTarget] = useState<
	{
		findQuery: string | undefined;
		line: number | undefined;
	}>(
		{
			findQuery: undefined,
			line: undefined,
		},
	);
	if (seenTarget.findQuery !== findQuery || seenTarget.line !== line)
	{
		setSeenTarget(
			{
				findQuery,
				line,
			},
		);
		if (findQuery !== undefined && findQuery !== "")
		{
			setOpen(true);
			setOptions(DEFAULT_FIND_OPTIONS);
			setQuery(findQuery);
			setAnchor(
				line === undefined
					? FIRST_MATCH
					:
						{
							kind: "exact",
							line,
						},
			);
			setScrollRequest((request) => request + 1);
		}
	}

	const plain = !options.matchCase && !options.wholeWord && !options.regexp;
	const searched = open && sourceMode ? content : undefined;
	const matcher = useLineMatcher(open ? query : "", options);
	const folded = useMemo(() => (plain && searched !== undefined ? foldCase(searched) : undefined), [plain, searched]);
	const firstScan = useMemo((): FileFindScan | null =>
	{
		if (folded !== undefined)
		{
			return {
				...EMPTY_SCAN,
				lines: scanPlainFind(folded, query),
			};
		}
		if (searched === undefined) return null;
		return matcher === null ? EMPTY_SCAN : scanFileFind(searched, matcher);
	}, [folded, query, searched, matcher]);
	/** A paused scan that Next continued. */
	const [continued, setContinued] = useState<
	{
		from: FileFindScan;
		scan: FileFindScan;
	} | null>(null);
	const scan = continued?.from === firstScan ? continued.scan : firstScan;

	const count = scan?.lines.length ?? domTotal;
	const index =
		scan === null ? (anchor.kind === "index" ? Math.min(anchor.index, count - 1) : 0) : currentMatch(anchor, scan);
	const matchLine = scan?.lines[index];

	const inDocument = scan === null;
	useEffect(() =>
	{
		const root = viewerRef.current;
		// The source editor draws its own matches from findHighlight.
		if (!open || root === null || !inDocument) return undefined;
		const apply = () =>
		{
			const ranges = collectFindBlocks(root, matcher).flatMap((block) => block.ranges);
			const activeRange = ranges[index] ?? null;
			setDomTotal(ranges.length);
			paintFindHighlights(ranges, activeRange);
			if (scrolledRef.current !== scrollRequest && activeRange !== null)
			{
				scrolledRef.current = scrollRequest;
				activeRange.startContainer.parentElement?.scrollIntoView(
					{
						block: "center",
						inline: "nearest",
					},
				);
			}
		};
		apply();
		const observer = new MutationObserver(apply);
		observer.observe(
			root,
			{
				childList: true,
				subtree: true,
				characterData: true,
			},
		);
		return () =>
		{
			observer.disconnect();
			clearFindHighlights();
		};
	}, [viewerRef, open, matcher, index, inDocument, scrollRequest]);

	useEffect(() =>
	{
		if (focusRequest === 0) return;
		inputRef.current?.focus();
		inputRef.current?.select();
	}, [focusRequest]);

	const openBar = useCallback(() =>
	{
		if (!open)
		{
			openerRef.current = document.activeElement;
			setOptions(sharedFindOptions());
			setOpen(true);
		}
		setFocusRequest((request) => request + 1);
	}, [open]);

	useEffect(() => registerFindInFile(path, openBar), [path, openBar]);

	const close = useCallback(() =>
	{
		// Focus outside the bar, such as in the editor, stays where it is.
		const bar = inputRef.current?.closest("[role=search]");
		const opener = openerRef.current;
		openerRef.current = null;
		if (bar?.contains(document.activeElement) === true)
		{
			if (opener instanceof HTMLElement && viewerRef.current?.contains(opener) === true)
				opener.focus(
					{
						preventScroll: true,
					},
				);
			else if (editorRef.current === null)
				viewerRef.current?.focus(
					{
						preventScroll: true,
					},
				);
			else editorRef.current.focus();
		}
		setOpen(false);
		setQuery("");
		setAnchor(NO_MATCH);
	}, [viewerRef, editorRef]);

	const moveTo = (next: FindAnchor) =>
	{
		setAnchor(next);
		setSteppedCaretLine(caretLine);
		setScrollRequest((request) => request + 1);
	};

	const changeQuery = (next: string) =>
	{
		setQuery(next);
		moveTo(
			next === ""
				? NO_MATCH
				: sourceMode
					?
						{
							kind: "onOrAfter",
							line: caretLine,
						}
					: FIRST_MATCH,
		);
	};

	const toggleOption = (option: keyof FindOptions) =>
	{
		setOptions(toggleFindOption(options, option));
		// The current match stays on its line, or moves to the next one after it.
		if (inDocument) moveTo(query === "" ? NO_MATCH : FIRST_MATCH);
		else if (matchLine !== undefined)
			moveTo(
				{
					kind: "onOrAfter",
					line: matchLine,
				},
			);
	};

	const step = (direction: 1 | -1) =>
	{
		const fromCaret = scan !== null && caretLine !== steppedCaretLine && matchLine !== caretLine;
		let current = scan ?? EMPTY_SCAN;
		const isPastEnd = ({lines}: FileFindScan) =>
			fromCaret ? (lines.at(-1) ?? 0) < caretLine : index >= lines.length - 1;
		if (
			direction === 1 &&
			current.resume !== null &&
			firstScan !== null &&
			searched !== undefined &&
			matcher !== null &&
			isPastEnd(current)
		)
		{
			current = scanFileFind(
				searched,
				matcher,
				{
					previous: current,
				},
			);
			setContinued(
				{
					from: firstScan,
					scan: current,
				},
			);
			if (current.resume !== null && isPastEnd(current)) return;
		}
		moveTo(
			{
				kind: "index",
				index: fromCaret
					? nearestMatch(current.lines, caretLine, direction)
					: stepFileFind(
							{
								index,
								count: scan === null ? count : current.lines.length,
								partial: current.resume !== null,
								waiting: current.waiting.length > 0,
							},
							direction,
						).index,
			},
		);
	};

	const handlePaneKeyDown = (event: KeyboardEvent) =>
	{
		if (!matchesShortcut(event.nativeEvent, "find")) return;
		event.preventDefault();
		event.stopPropagation();
		openBar();
	};

	return {
		handlePaneKeyDown,
		findHighlight:
			scan === null || matcher === null
				? null
				: (
					{
						matcher,
						active: index,
						nonce: scrollRequest,
					} satisfies FindHighlight),
		bar: open ? (
			<FindBar
				inputRef={inputRef}
				options={options}
				status={
				{
					query,
					invalid: !plain && query !== "" && matcher === null,
					refused: matcher?.isRefused === true,
					index,
					count,
					partial: scan !== null && scan.resume !== null,
					waiting: scan === null ? matcher?.isUnanswered === true : scan.waiting.length > 0,
					longLines: scan?.longLines === true,
					leftOut: null,
				}}
				onQueryChange={changeQuery}
				onToggleOption={toggleOption}
				onStep={step}
				onClose={close}
			/>
		) : null,
	};
}
