import
{
	defaultKeymap,
	history,
	historyField,
	historyKeymap,
	isolateHistory,
	redo,
	redoDepth,
	selectAll,
	undo,
	undoDepth,
} from "@codemirror/commands";
import {bracketMatching, foldKeymap} from "@codemirror/language";
import {Annotation, Compartment, EditorState, type Extension, Prec, Transaction} from "@codemirror/state";
import
{
	crosshairCursor,
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightWhitespace,
	keymap,
	lineNumbers,
	rectangularSelection,
	scrollPastEnd,
} from "@codemirror/view";
import type {ThemedToken} from "@shikijs/core";
import
{
	Fragment,
	type HTMLAttributes,
	type MouseEvent,
	type ReactNode,
	type Ref,
	type SyntheticEvent,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import {createPortal} from "react-dom";

import {type HashLineRange, useLineHash} from "../../hooks/use-line-hash";
import type {CodeLinkOpener} from "../../lib/code-links";
import type {LineSelection} from "../../lib/find-in-file";
import {lineBreakOf, sameExceptLineBreaks, splitByteOrderMark, withLineBreak} from "../../lib/line-endings";
import {isEditableTarget, isUnderModal} from "../../lib/shortcuts/match";
import {rememberSourceEditor, takeSourceEditorMemory} from "../../lib/source-editor-memory";
import {type AutoSave, createAutoSave, type SaveReason} from "../../lib/source-save";
import {AddCommentButton} from "../add-comment-button";
import
{
	bracketPairColors,
	codeLinks,
	colorChips as colorChipsExtension,
	type CommentCard,
	commentCards,
	commentRangeExtension,
	type CommentSlot,
	findExtension,
	type FindHighlight,
	findRanges,
	foldingExtension,
	hangingIndent,
	type HoveredLine,
	hoveredLineAt,
	indentGuides as indentGuidesExtension,
	jumpRangeExtension,
	type LineRange,
	setCommentRange,
	setCommentSlots,
	setFindHighlight,
	setJumpRange,
	shikiExtension,
	shikiPaletteTheme,
	shikiUpdate,
	sourceEditorTheme,
} from "./source-editor-extensions";

export type {FindHighlight} from "./source-editor-extensions";

/** Whole lines, one-based, with their text joined with LF. */
export interface LineSpan
{
	start: number;
	end: number;
	text: string;
}

/** How many steps Undo and Redo can take. */
export interface HistoryDepths
{
	undo: number;
	redo: number;
}

export interface SourceEditorHandle
{
	/** Replace the document with `text` (the disk contents) and report it clean. Undo brings the old text back. */
	reset(text: string): void;
	/** A write of this editor's text began: the document counts as dirty until {@link saveEnd}, whatever it holds. */
	saveStart(): void;
	/** The write settled; `saved` is the text now on disk, or null when it failed. The document is left alone. */
	saveEnd(saved: string | null): void;
	/** The document as it would be saved, with the file's byte order mark. */
	getValue(): string | undefined;
	focus(): void;
	hasFocus(): boolean;
	/** Move the caret to `line` (and 1-based `column`), centre it and focus the editor. */
	goTo(line: number, column?: number): void;
	selectAll(): void;
	/** Undo the last edit and focus the editor. */
	undo(): void;
	/** Redo the last undone edit and focus the editor. */
	redo(): void;
	historyDepths(): HistoryDepths;
	/** The main selection's text; empty when it is a caret. */
	selectedText(): string;
	/** The main selection when it stays within one line, or null for a caret. */
	selectionInLine(): LineSelection | null;
	/** The whole lines the main selection touches, joined with LF, or null for a caret. */
	selectedLines(): LineSpan | null;
	/** The lines {@link addComment} comments on: the selected lines, or the caret's. */
	commentLines(): LineSpan | null;
	/** Comment on {@link commentLines} through `onAddComment`, and collapse the selection. */
	addComment(): void;
}

export interface SourceEditorProps
{
	/** The disk contents; the editor is dirty while its document differs from this by more than line breaks. */
	value: string;
	/** Names the file whose selection and undo history come back when it reopens with the same text; see `sourceEditorMemoryKey`. */
	memoryKey?: string | undefined;
	readOnly?: boolean;
	ariaLabel?: string;
	/** Save after 1s idle, on blur, when the tab is hidden and on unmount (upstream `autoSave`). */
	autoSave?: boolean;
	/** Escape in manual mode keeps the draft instead of discarding it. */
	escapeKeepsDraft?: boolean;
	/** Called with the dirty flag on every document change, and `false` on reset and unmount. */
	onChange?: (dirty: boolean) => void;
	onSave?: (text: string, reason: SaveReason) => void;
	onDiscard?: () => void;
	/** Return true when handled; otherwise Escape bubbles. */
	onEscape?: () => boolean;
	ref?: Ref<SourceEditorHandle>;
	/** Files settings "Word wrap"; upstream defaults it on. */
	wordWrap?: boolean;
	/** Files settings "Tab size"; upstream defaults it to 4. */
	tabSize?: number;
	/** Files settings "Show whitespace"; upstream defaults it off. */
	showWhitespace?: boolean;
	/** Files settings "Scroll past end"; upstream defaults it off. */
	scrollPastEnd?: boolean;
	/** Files settings "Indent guides"; the editor defaults it off like upstream's `EpitaxyCodeMirrorFile`. */
	indentGuides?: boolean;
	/** Draw a swatch before each CSS color literal; only for CSS-family files. */
	colorChips?: boolean;
	/** Marks URLs and quoted paths as links when given, and opens them on ⌘-click (Ctrl-click off the Mac). */
	linkOpener?: CodeLinkOpener | undefined;
	/** Shiki tokens for the document's lines, drawn as `cm-shikiColorN` marks. */
	tokens?: ThemedToken[][] | null | undefined;
	/** The `data-language` on `.cm-content`; "markdown" also folds by heading. */
	language?: string | null | undefined;
	/** Select and centre this line, painting `line..endLine` as the jump range, whenever they change. */
	line?: number | undefined;
	endLine?: number | undefined;
	/** A new value jumps to `line` again. */
	scrollNonce?: number | undefined;
	/** Follow `#L<n>[-L<m>]` in the page URL. */
	hashNavigation?: boolean;
	/** Ctrl-G; upstream opens the go to line bar. */
	onGoToLine?: (() => void) | undefined;
	/** The caret's one-based line and the document's line count, on mount and whenever they change. */
	onCaretChange?: ((line: number, lines: number) => void) | undefined;
	/** Find in file matches; the active one scrolls into view whenever `nonce` changes. */
	findHighlight?: FindHighlight | null | undefined;
	/** Line comments, each drawn by `renderComment` in a card under its line. */
	comments?: readonly CommentSlot[] | undefined;
	renderComment?: ((id: string) => ReactNode) | undefined;
	/** Lines to paint for the active multi-line comment. */
	commentRange?: LineRange | null | undefined;
	/** Comment on lines `startLine..endLine`, holding `text`. Enables the hovered line's gutter "+". */
	onAddComment?: ((startLine: number, endLine: number, text: string) => void) | undefined;
	className?: string;
	/** Extra attributes for the host div that CodeMirror mounts `.cm-editor` into. */
	hostProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>;
}

/**
 * Upstream's File editor read-only extension (`Ou`, chunk cbd02b8f2). It deliberately does
 * not add `EditorView.editable.of(false)`: `.cm-content` keeps `contenteditable="true"` with
 * `aria-readonly="true"`, so the caret, keyboard selection and Ctrl-G still work. (The
 * files-source-editor-autosave T3 / memory-dialog-inline-editor T4 specs cite `du`, which is
 * the held-text sheet `EpitaxyCodeMirrorText`, not this editor.)
 */
function readOnlyExtension(readOnly: boolean): Extension
{
	return readOnly
		? [
				EditorState.readOnly.of(true),
				drawSelection(
					{
						cursorBlinkRate: 0,
					},
				),
			]
		: [EditorState.readOnly.of(false), drawSelection()];
}

/** CodeMirror joins lines with LF unless told otherwise. */
function lineSeparatorExtension(lineBreak: string): Extension
{
	return lineBreak === "\r\n" ? EditorState.lineSeparator.of(lineBreak) : [];
}

/** Marks document changes made from the disk contents, which are not edits. */
const fromDisk = Annotation.define<boolean>();

/** Upstream `Ou`. */
const editorKeymap = keymap.of([
	...defaultKeymap,
	...foldKeymap,
	...historyKeymap,
	{
		key: "Mod-Shift-z",
		run: redo,
		preventDefault: true,
	},
]);

/**
 * Upstream `ku`: the browser's Edit menu sends Undo to the last edited field, even when the person has moved on to
 * another one, a modal covers the editor or its pane is hidden.
 */
const nativeUndoGuard = Prec.highest(
	EditorView.domEventHandlers(
		{
			beforeinput: ({inputType}, {contentDOM}) =>
			{
				if (inputType !== "historyUndo" && inputType !== "historyRedo") return false;
				const {activeElement} = contentDOM.ownerDocument;
				if (activeElement === contentDOM) return false;
				return (
					isEditableTarget(activeElement) ||
					isUnderModal(contentDOM) ||
					// jsdom lacks checkVisibility.
					(typeof contentDOM.checkVisibility === "function" &&
						!contentDOM.checkVisibility(
							{
								visibilityProperty: true,
							},
						))
				);
			},
		},
	),
);

/** Upstream `jp`: an edit that leaves a byte order mark first in the document, such as a paste, also deletes it. */
const dropByteOrderMark = EditorState.transactionFilter.of((transaction) =>
	transaction.docChanged &&
	transaction.annotation(fromDisk) !== true &&
	transaction.newDoc.sliceString(0, 1) === "\uFEFF"
		? [
				transaction,
				{
					changes:
					{
						from: 0,
						to: 1,
					},
					sequential: true,
				},
			]
		: transaction,
);

function wrapExtension(wordWrap: boolean): Extension
{
	return wordWrap ? [EditorView.lineWrapping, hangingIndent()] : [];
}

function contentAttributes(ariaLabel: string, language: string | null | undefined): Extension
{
	return EditorView.contentAttributes.of(
		{
			"aria-label": ariaLabel,
			...(language
				?
					{
						"data-language": language,
					}
				: {}),
		},
	);
}

function caretOf(state: EditorState): [number, number]
{
	return [state.doc.lineAt(state.selection.main.head).number, state.doc.lines];
}

/** The whole lines the main selection or caret touches. */
function mainLines({doc, selection: {main}}: EditorState): LineSpan
{
	const first = doc.lineAt(main.from);
	const last = doc.lineAt(main.to);
	return {
		start: first.number,
		end: last.number,
		text: doc.sliceString(first.from, last.to, "\n"),
	};
}

const NO_COMMENTS: readonly CommentSlot[] = [];

/** Keeps the editor's own context menu and touch handling out of the comment cards. */
function stopPropagation(event: SyntheticEvent): void
{
	event.stopPropagation();
}

/**
 * CodeMirror source view shared by the Files viewer and the editable source editors. The save
 * wiring is upstream's `EpitaxyCodeMirrorFile` (`cbd02b8f2`): every flush reason except
 * `"explicit"` saves only with autosave on and a dirty document.
 */
export function SourceEditor(props: SourceEditorProps)
{
	const
	{
		value,
		readOnly = false,
		wordWrap = true,
		tabSize = 4,
		showWhitespace = false,
		scrollPastEnd: pastEnd = false,
		indentGuides = false,
		colorChips = false,
		linkOpener,
		tokens,
		language,
		line,
		endLine,
		scrollNonce,
		hashNavigation = false,
		findHighlight,
		comments = NO_COMMENTS,
		renderComment,
		commentRange,
		onAddComment,
		ariaLabel = "File contents",
		className,
		hostProps,
		ref,
	} = props;
	const linksCode = linkOpener !== undefined;
	const hostRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);
	const [cards, setCards] = useState<readonly CommentCard[]>([]);
	const [hoveredLine, setHoveredLine] = useState<HoveredLine | null>(null);
	const compartments = useRef(
		{
			history: new Compartment(),
			lineSeparator: new Compartment(),
			readOnly: new Compartment(),
			wrap: new Compartment(),
			tabSize: new Compartment(),
			attributes: new Compartment(),
			whitespace: new Compartment(),
			pastEnd: new Compartment(),
			folding: new Compartment(),
			brackets: new Compartment(),
			palette: new Compartment(),
			indentGuides: new Compartment(),
			colorChips: new Compartment(),
			codeLinks: new Compartment(),
		},
	).current;
	// The mount effect reads the first render's props; later changes go through the effects below.
	const initial = useRef(
		{
			value,
			readOnly,
			wordWrap,
			tabSize,
			ariaLabel,
			language,
			showWhitespace,
			pastEnd,
			indentGuides,
			colorChips,
			linksCode,
		},
	).current;
	const latest = useRef(props);
	const disk = useRef(value);
	/** Upstream `Lp`: a write of this editor's text is running. */
	const saveUnsettled = useRef(false);
	const saveFailed = useRef(false);
	/** Upstream `zp`: a save was running or had failed at the last reset, and nothing has changed the document since. */
	const diskChangeUndoable = useRef(false);
	const autoRef = useRef<AutoSave | null>(null);
	useLayoutEffect(() =>
	{
		latest.current = props;
	});

	/** Upstream `qp`: the document never holds the file's byte order mark. */
	const textOf = useCallback(
		(state: EditorState) => splitByteOrderMark(disk.current).byteOrderMark + state.sliceDoc(),
		[],
	);

	/** Upstream `Kp`. */
	const isDirty = useCallback(
		(view: EditorView) => saveUnsettled.current || !sameExceptLineBreaks(textOf(view.state), disk.current),
		[textOf],
	);

	/** `"undoable"` makes the replacement one undo step of its own; `"forgetHistory"` leaves nothing to undo. */
	const replaceFromDisk = useCallback(
		(view: EditorView, text: string, historyEffect: "undoable" | "forgetHistory") =>
		{
			const {body} = splitByteOrderMark(text);
			const lineBreak = lineBreakOf(body);
			// A dispatch of its own: CodeMirror splits inserted text with the separator from before the transaction.
			if (lineBreak !== view.state.lineBreak)
			{
				view.dispatch(
					{
						effects: compartments.lineSeparator.reconfigure(lineSeparatorExtension(lineBreak)),
					},
				);
			}
			view.dispatch(
				{
					changes:
					{
						from: 0,
						to: view.state.doc.length,
						insert: withLineBreak(body, lineBreak),
					},
					annotations: [
						fromDisk.of(true),
						historyEffect === "undoable" ? isolateHistory.of("full") : Transaction.addToHistory.of(false),
					],
				},
			);
			if (historyEffect === "forgetHistory")
			{
				// Two dispatches: going straight to a new history() keeps the old one's steps.
				for (const extension of [[], history()])
				{
					view.dispatch(
						{
							effects: compartments.history.reconfigure(extension),
						},
					);
				}
			}
			latest.current.onChange?.(false);
		},
		[compartments],
	);

	useEffect(() =>
	{
		const parent = hostRef.current;
		if (!parent) return undefined;
		const auto = createAutoSave(
			{
				save: (reason) =>
				{
					const view = viewRef.current;
					if (!view) return;
					const {autoSave = false, onSave} = latest.current;
					if (reason === "explicit" || (autoSave && isDirty(view))) onSave?.(textOf(view.state), reason);
				},
			},
		);
		autoRef.current = auto;
		const {body} = splitByteOrderMark(initial.value);
		const lineBreak = lineBreakOf(body);
		const {memoryKey: openedKey} = latest.current;
		const memory = openedKey === undefined ? undefined : takeSourceEditorMemory(openedKey, initial.value);
		const view = new EditorView(
			{
				parent,
				state: EditorState.create(
					{
						doc: withLineBreak(body, lineBreak),
						...(memory === undefined
							? {}
							:
								{
									selection: memory.selection,
								}),
						extensions: [
							compartments.history.of(
								memory === undefined ? history() : [historyField.init(() => memory.history), history()],
							),
							nativeUndoGuard,
							compartments.lineSeparator.of(lineSeparatorExtension(lineBreak)),
							EditorView.clipboardInputFilter.of((text, state) => withLineBreak(text, state.lineBreak)),
							dropByteOrderMark,
							Prec.high(
								keymap.of([
									{
										key: "Mod-s",
										run: (target) =>
										{
											if (target.state.readOnly) return false;
											auto.flush("explicit");
											return true;
										},
									},
									{
										key: "Escape",
										stopPropagation: true,
										run: (target) =>
										{
											const
											{
												autoSave = false,
												escapeKeepsDraft = false,
												onDiscard,
												onEscape,
											} = latest.current;
											if (!autoSave && isDirty(target))
											{
												if (!escapeKeepsDraft) onDiscard?.();
												return true;
											}
											return onEscape?.() === true;
										},
									},
									{
										key: "Ctrl-g",
										run: () =>
										{
											const {onGoToLine} = latest.current;
											onGoToLine?.();
											return onGoToLine !== undefined;
										},
									},
								]),
							),
							lineNumbers(),
							compartments.folding.of(foldingExtension(initial.language)),
							highlightActiveLine(),
							highlightActiveLineGutter(),
							EditorState.allowMultipleSelections.of(true),
							rectangularSelection(),
							crosshairCursor(),
							bracketMatching(),
							compartments.brackets.of(bracketPairColors(initial.language)),
							editorKeymap,
							compartments.attributes.of(contentAttributes(initial.ariaLabel, initial.language)),
							sourceEditorTheme,
							// Before Shiki, so that its marks nest inside the chips like upstream's.
							compartments.colorChips.of(initial.colorChips ? colorChipsExtension() : []),
							compartments.codeLinks.of(
								initial.linksCode ? codeLinks(() => latest.current.linkOpener) : [],
							),
							shikiExtension,
							compartments.palette.of([]),
							jumpRangeExtension,
							commentRangeExtension,
							findExtension,
							commentCards((event, card) =>
							{
								setCards((current) =>
									event === "mount" ? [...current, card] : current.filter((other) => other !== card),
								);
							}),
							compartments.whitespace.of(initial.showWhitespace ? highlightWhitespace() : []),
							compartments.pastEnd.of(initial.pastEnd ? scrollPastEnd() : []),
							compartments.indentGuides.of(initial.indentGuides ? indentGuidesExtension() : []),
							compartments.readOnly.of(readOnlyExtension(initial.readOnly)),
							compartments.wrap.of(wrapExtension(initial.wordWrap)),
							compartments.tabSize.of(EditorState.tabSize.of(initial.tabSize)),
							EditorView.updateListener.of((update) =>
							{
								if (update.selectionSet || update.docChanged)
								{
									const [caretLine, lines] = caretOf(update.state);
									const [previousLine, previousLines] = caretOf(update.startState);
									if (caretLine !== previousLine || lines !== previousLines)
										latest.current.onCaretChange?.(caretLine, lines);
								}
								if (!update.docChanged || update.transactions.some((tr) => tr.annotation(fromDisk)))
									return;
								diskChangeUndoable.current = false;
								latest.current.onChange?.(isDirty(update.view));
								auto.change();
							}),
							EditorView.domEventHandlers(
								{
									blur: () =>
									{
										auto.flush("blur");
									},
								},
							),
						],
					},
				),
			},
		);
		viewRef.current = view;
		latest.current.onCaretChange?.(...caretOf(view.state));
		const doc = parent.ownerDocument;
		const win = doc.defaultView;
		const onVisibility = () =>
		{
			if (doc.visibilityState === "hidden") auto.flush("hidden");
		};
		// Upstream treats its own (iframe) window's pagehide as hidden and the top window's as unload.
		const onFramePagehide = () =>
		{
			auto.flush("hidden");
		};
		const onPagehide = () =>
		{
			auto.flush("unload");
		};
		doc.addEventListener("visibilitychange", onVisibility);
		if (win && win !== window) win.addEventListener("pagehide", onFramePagehide);
		window.addEventListener("pagehide", onPagehide);
		return () =>
		{
			doc.removeEventListener("visibilitychange", onVisibility);
			if (win && win !== window) win.removeEventListener("pagehide", onFramePagehide);
			window.removeEventListener("pagehide", onPagehide);
			auto.dispose(true);
			const {memoryKey} = latest.current;
			const {state} = view;
			if (memoryKey !== undefined && (undoDepth(state) > 0 || redoDepth(state) > 0))
			{
				rememberSourceEditor(
					memoryKey,
					{
						doc: state.doc.sliceString(0, state.doc.length, "\n"),
						selection: state.selection,
						history: state.field(historyField),
					},
				);
			}
			view.destroy();
			viewRef.current = null;
			autoRef.current = null;
			latest.current.onChange?.(false);
		};
	}, [compartments, initial, isDirty, textOf]);

	const commentOn = useCallback((view: EditorView, {start, end, text}: LineSpan) =>
	{
		const {selection} = view.state;
		latest.current.onAddComment?.(start, end, text);
		if (selection.ranges.some((range) => !range.empty))
		{
			view.dispatch(
				{
					selection:
					{
						anchor: selection.main.head,
					},
				},
			);
		}
	}, []);

	useImperativeHandle(
		ref,
		() => (
		{
			reset: (text) =>
			{
				const view = viewRef.current;
				if (!view) return;
				replaceFromDisk(view, text, "undoable");
				diskChangeUndoable.current ||= saveUnsettled.current || saveFailed.current;
				saveFailed.current = false;
			},
			saveStart: () =>
			{
				saveUnsettled.current = true;
				saveFailed.current = false;
			},
			saveEnd: (saved) =>
			{
				saveUnsettled.current = false;
				saveFailed.current = saved === null;
				if (saved !== null) disk.current = saved;
				const view = viewRef.current;
				if (!view) return;
				const dirty = isDirty(view);
				latest.current.onChange?.(dirty);
				if (dirty) autoRef.current?.resume();
			},
			getValue: () => (viewRef.current ? textOf(viewRef.current.state) : undefined),
			focus: () => viewRef.current?.focus(),
			hasFocus: () => viewRef.current?.hasFocus ?? false,
			goTo: (target, column = 1) =>
			{
				const view = viewRef.current;
				if (!view) return;
				const {doc} = view.state;
				const targetLine = doc.line(Math.min(Math.max(target, 1), doc.lines));
				const pos = Math.min(targetLine.from + Math.max(column, 1) - 1, targetLine.to);
				view.dispatch(
					{
						selection:
						{
							anchor: pos,
						},
						effects: EditorView.scrollIntoView(
							pos,
							{
								y: "center",
							},
						),
					},
				);
				view.focus();
			},
			selectAll: () =>
			{
				const view = viewRef.current;
				if (view) selectAll(view);
			},
			undo: () =>
			{
				const view = viewRef.current;
				if (!view) return;
				undo(view);
				view.focus();
			},
			redo: () =>
			{
				const view = viewRef.current;
				if (!view) return;
				redo(view);
				view.focus();
			},
			historyDepths: () =>
			{
				const state = viewRef.current?.state;
				return {
					undo: state ? undoDepth(state) : 0,
					redo: state ? redoDepth(state) : 0,
				};
			},
			selectedText: () =>
			{
				const state = viewRef.current?.state;
				if (!state) return "";
				const {from, to} = state.selection.main;
				return state.sliceDoc(from, to);
			},
			selectionInLine: () =>
			{
				const state = viewRef.current?.state;
				if (!state || state.selection.main.empty) return null;
				const {from, to} = state.selection.main;
				const line = state.doc.lineAt(from);
				if (to > line.to) return null;
				return {
					line: line.number,
					column: from - line.from,
					text: state.sliceDoc(from, to),
					lineText: line.text,
				};
			},
			selectedLines: () =>
			{
				const state = viewRef.current?.state;
				return !state || state.selection.main.empty ? null : mainLines(state);
			},
			commentLines: () => (viewRef.current ? mainLines(viewRef.current.state) : null),
			addComment: () =>
			{
				const view = viewRef.current;
				if (view) commentOn(view, mainLines(view.state));
			},
		}),
		[commentOn, isDirty, replaceFromDisk, textOf],
	);

	// Upstream `Zr`: new disk contents replace a clean document and leave a dirty draft alone. The editor's own
	// saves are on `disk` already by `saveEnd`, or arrive while the save still counts as dirty.
	useEffect(() =>
	{
		const previous = disk.current;
		disk.current = value;
		const view = viewRef.current;
		if (!view || value === previous || saveUnsettled.current) return;
		if (!sameExceptLineBreaks(view.state.sliceDoc(), splitByteOrderMark(previous).body)) return;
		replaceFromDisk(view, value, diskChangeUndoable.current ? "undoable" : "forgetHistory");
		diskChangeUndoable.current = false;
	}, [value, replaceFromDisk]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.readOnly.reconfigure(readOnlyExtension(readOnly)),
			},
		);
	}, [compartments, readOnly]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.attributes.reconfigure(contentAttributes(ariaLabel, language)),
			},
		);
	}, [compartments, ariaLabel, language]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: [
					compartments.folding.reconfigure(foldingExtension(language)),
					compartments.brackets.reconfigure(bracketPairColors(language)),
				],
			},
		);
	}, [compartments, language]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: [
					compartments.whitespace.reconfigure(showWhitespace ? highlightWhitespace() : []),
					compartments.pastEnd.reconfigure(pastEnd ? scrollPastEnd() : []),
				],
			},
		);
	}, [compartments, showWhitespace, pastEnd]);

	useEffect(() =>
	{
		const view = viewRef.current;
		if (!view) return;
		const {effect, palette} = shikiUpdate(view.state.doc, tokens);
		view.dispatch(
			{
				effects: [effect, compartments.palette.reconfigure(shikiPaletteTheme(palette))],
			},
		);
	}, [compartments, tokens, value]);

	const jumpTo = useCallback((range: HashLineRange | null) =>
	{
		const view = viewRef.current;
		if (!view) return;
		if (range === null || range.line > view.state.doc.lines)
		{
			view.dispatch(
				{
					effects: setJumpRange.of(null),
				},
			);
			return;
		}
		const pos = view.state.doc.line(range.line).from;
		view.dispatch(
			{
				selection:
				{
					anchor: pos,
				},
				effects: [
					setJumpRange.of(
						{
							line: range.line,
							endLine: Math.max(range.line, range.endLine),
						},
					),
					EditorView.scrollIntoView(
						pos,
						{
							y: "center",
						},
					),
				],
			},
		);
	}, []);

	useLineHash(hashNavigation, jumpTo);

	useEffect(() =>
	{
		if (line !== undefined)
			jumpTo(
				{
					line,
					endLine: endLine ?? line,
				},
			);
	}, [jumpTo, line, endLine, scrollNonce]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: setCommentSlots.of(comments),
			},
		);
	}, [comments]);

	const commentRangeLine = commentRange?.line;
	const commentRangeEndLine = commentRange?.endLine;
	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: setCommentRange.of(
					commentRangeLine === undefined || commentRangeEndLine === undefined
						? null
						:
							{
								line: commentRangeLine,
								endLine: commentRangeEndLine,
							},
				),
			},
		);
	}, [commentRangeLine, commentRangeEndLine]);

	const findMatcher = findHighlight?.matcher;
	const findActive = findHighlight?.active;
	const findNonce = findHighlight?.nonce;
	useEffect(() =>
	{
		const view = viewRef.current;
		if (!view) return;
		if (findMatcher === undefined || findActive === undefined || findNonce === undefined)
		{
			view.dispatch(
				{
					effects: setFindHighlight.of(null),
				},
			);
			return;
		}
		const target = findRanges(view.state.doc, findMatcher)[findActive];
		view.dispatch(
			{
				effects: [
					setFindHighlight.of(
						{
							matcher: findMatcher,
							active: findActive,
							nonce: findNonce,
						},
					),
					...(target === undefined
						? []
						: [
								EditorView.scrollIntoView(
									target.from,
									{
										y: "center",
									},
								),
							]),
				],
			},
		);
	}, [findMatcher, findActive, findNonce]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.wrap.reconfigure(wrapExtension(wordWrap)),
			},
		);
	}, [compartments, wordWrap]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.indentGuides.reconfigure(indentGuides ? indentGuidesExtension() : []),
			},
		);
	}, [compartments, indentGuides]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.colorChips.reconfigure(colorChips ? colorChipsExtension() : []),
			},
		);
	}, [compartments, colorChips]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.codeLinks.reconfigure(
					linksCode ? codeLinks(() => latest.current.linkOpener) : [],
				),
			},
		);
	}, [compartments, linksCode]);

	useEffect(() =>
	{
		viewRef.current?.dispatch(
			{
				effects: compartments.tabSize.reconfigure(EditorState.tabSize.of(tabSize)),
			},
		);
	}, [compartments, tabSize]);

	const trackHoveredLine = ({currentTarget, clientY}: MouseEvent<HTMLDivElement>) =>
	{
		const view = viewRef.current;
		if (!view) return;
		const next = hoveredLineAt(view, currentTarget.getBoundingClientRect().top, clientY);
		setHoveredLine((current) =>
			current?.line === next?.line && current?.top === next?.top && current?.rowHeight === next?.rowHeight
				? current
				: next,
		);
	};
	const clearHoveredLine = () =>
	{
		setHoveredLine(null);
	};

	const addCommentOn = (hovered: number) =>
	{
		const view = viewRef.current;
		if (!view) return;
		const {doc} = view.state;
		// The document may have shrunk under a resting pointer.
		const {number, text} = doc.line(Math.min(hovered, doc.lines));
		commentOn(
			view,
			{
				start: number,
				end: number,
				text,
			},
		);
	};

	return (
		<>
			<div
				className="relative h-full min-h-0 flex-1"
				onMouseMove={onAddComment && trackHoveredLine}
				onMouseLeave={onAddComment && clearHoveredLine}
				onScrollCapture={onAddComment && clearHoveredLine}
			>
				<div {...hostProps} ref={hostRef} className={className} />
				{onAddComment && hoveredLine !== null && (
					<div
						className="absolute left-px"
						style={
						{
							top: hoveredLine.top + (hoveredLine.rowHeight - 16) / 2,
						}}
					>
						<AddCommentButton
							aria-label={`Add comment on line ${hoveredLine.line}`}
							// Keeps the focus where it is.
							onMouseDown={(event) =>
							{
								event.preventDefault();
							}}
							onClick={() =>
							{
								addCommentOn(hoveredLine.line);
							}}
						/>
					</div>
				)}
			</div>
			{renderComment &&
				cards.map(({id, dom}) => (
					<Fragment key={id}>
						{createPortal(
							<div
								className="font-sans whitespace-normal"
								data-file-comment-card=""
								onContextMenu={stopPropagation}
								onTouchStart={stopPropagation}
							>
								{renderComment(id)}
							</div>,
							dom,
						)}
					</Fragment>
				))}
		</>
	);
}
