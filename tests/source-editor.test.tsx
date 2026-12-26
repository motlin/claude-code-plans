// @vitest-environment jsdom

import {undoDepth} from "@codemirror/commands";
import {EditorSelection} from "@codemirror/state";
import {EditorView} from "@codemirror/view";
import {foldCode} from "@codemirror/language";
import type {ThemedToken} from "@shikijs/core";
import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {createRef} from "react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {DEFAULT_FIND_OPTIONS, fileFindMatcher} from "../src/lib/find-in-file";
import {SourceEditor, type SourceEditorHandle, type SourceEditorProps} from "../src/components/files/source-editor";
import {sourceEditorThemeSpec} from "../src/components/files/source-editor-extensions";
import type {SaveReason} from "../src/lib/source-save";
import {pressEditorKey} from "./helpers/editor-key";

afterEach(() =>
{
	cleanup();
});

function attributesOf(element: Element, names: string[]): Record<string, string | null>
{
	return Object.fromEntries(names.map((name) => [name, element.getAttribute(name)]));
}

describe("SourceEditor read-only", () =>
{
	it("renders a focusable read-only textbox like upstream's File editor", () =>
	{
		const {container} = render(<SourceEditor value={"a\nb\nc"} readOnly />);
		const content = container.querySelector(".cm-content");
		expect(content).not.toBeNull();
		expect(attributesOf(content!, ["contenteditable", "aria-readonly", "role", "aria-label"])).toStrictEqual(
			{
				contenteditable: "true",
				"aria-readonly": "true",
				role: "textbox",
				"aria-label": "File contents",
			},
		);
	});

	it("draws the line number gutter", () =>
	{
		const {container} = render(<SourceEditor value={"a\nb"} readOnly />);
		expect(container.querySelectorAll(".cm-gutter.cm-lineNumbers").length).toBe(1);
		// Upstream's git change-marks gutter rule pads each number cell 0 10px 0 24px.
		expect(sourceEditorThemeSpec[".cm-gutters .cm-lineNumbers .cm-gutterElement"]).toStrictEqual(
			{
				padding: "0 10px 0 24px",
				minWidth: "2rem",
				cursor: "default",
				userSelect: "none",
			},
		);
	});

	it("marks the first line active before focus", () =>
	{
		const {container} = render(<SourceEditor value={"a\nb"} readOnly />);
		const lines = [...container.querySelectorAll(".cm-line")];
		expect(lines.map((line) => line.classList.contains("cm-activeLine"))).toStrictEqual([true, false]);
		// Upstream paints the active line number and the focused caret in the editor foreground.
		expect(
			{
				activeLineGutter: sourceEditorThemeSpec[".cm-activeLineGutter"],
				cursor: sourceEditorThemeSpec["&.cm-focused .cm-cursor"],
			},
		).toStrictEqual(
			{
				activeLineGutter:
				{
					backgroundColor: "transparent",
					color: "var(--code-theme-fg, var(--color-primary))",
				},
				cursor:
				{
					borderLeftColor: "var(--code-theme-fg, var(--color-primary))",
				},
			},
		);
	});

	it("wraps lines with a hanging indent by default and drops both when wordWrap is false", () =>
	{
		const value = "a\n    b\n\tc";
		const {container, rerender} = render(<SourceEditor value={value} readOnly tabSize={4} />);
		const contentClasses = () =>
		{
			const {classList} = container.querySelector(".cm-content")!;
			return ["cm-lineWrapping", "cm-epitaxyHangingIndentContainer"].map((name) => classList.contains(name));
		};
		const lineIndents = () =>
			[...container.querySelectorAll<HTMLElement>(".cm-line")].map((line) => [
				line.classList.contains("cm-epitaxyHangingIndent"),
				line.style.getPropertyValue("--epitaxy-hanging-indent"),
			]);
		expect(contentClasses()).toStrictEqual([true, true]);
		expect(lineIndents()).toStrictEqual([
			[false, ""],
			[true, "4"],
			[true, "4"],
		]);
		const styles = [...document.head.querySelectorAll("style")].map((style) => style.textContent).join("\n");
		expect(styles).toContain(
			"text-indent: min((100cqi - 4px - 12px) / 2, var(--epitaxy-hanging-indent) * 1ch) hanging",
		);
		rerender(<SourceEditor value={value} readOnly tabSize={4} wordWrap={false} />);
		expect(contentClasses()).toStrictEqual([false, false]);
		expect(lineIndents()).toStrictEqual([
			[false, ""],
			[false, ""],
			[false, ""],
		]);
	});

	it("sets tab-size on .cm-content and reconfigures it without remounting", () =>
	{
		const {container, rerender} = render(<SourceEditor value="a" readOnly />);
		const content = container.querySelector(".cm-content");
		if (!(content instanceof HTMLElement)) throw new Error("no .cm-content");
		expect(content.style.getPropertyValue("tab-size")).toBe("4");
		rerender(<SourceEditor value="a" readOnly tabSize={2} />);
		expect(container.querySelector(".cm-content")).toBe(content);
		expect(content.style.getPropertyValue("tab-size")).toBe("2");
	});

	it("replaces the document when value changes", () =>
	{
		const {container, rerender} = render(<SourceEditor value="one" readOnly />);
		rerender(<SourceEditor value={"two\nthree"} readOnly />);
		expect([...container.querySelectorAll(".cm-line")].map((line) => line.textContent)).toStrictEqual([
			"two",
			"three",
		]);
	});
});

function viewOf(container: HTMLElement): EditorView
{
	const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!);
	if (!view) throw new Error("no EditorView");
	return view;
}

function type(view: EditorView, text: string): void
{
	view.dispatch(
		{
			changes:
			{
				from: view.state.doc.length,
				insert: text,
			},
			userEvent: "input.type",
		},
	);
}

describe("SourceEditor editing", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
	});
	afterEach(() =>
	{
		vi.useRealTimers();
	});

	function renderEditor(props: Partial<SourceEditorProps> = {})
	{
		const calls: unknown[][] = [];
		const handlers =
		{
			onChange: (dirty: boolean) => calls.push(["change", dirty]),
			onSave: (text: string, reason: SaveReason) => calls.push(["save", text, reason]),
			onDiscard: () => calls.push(["discard"]),
			onEscape: () =>
			{
				calls.push(["escape"]);
				return true;
			},
		};
		const result = render(<SourceEditor value="disk" ariaLabel="notes.md" {...handlers} {...props} />);
		return {
			...result,
			calls,
			view: viewOf(result.container),
			handlers,
		};
	}

	it("renders an editable textbox labelled with ariaLabel", () =>
	{
		const {container} = renderEditor();
		expect(
			attributesOf(container.querySelector(".cm-content")!, ["contenteditable", "aria-readonly", "aria-label"]),
		).toStrictEqual(
			{
				contenteditable: "true",
				"aria-readonly": null,
				"aria-label": "notes.md",
			},
		);
	});

	it("reports dirty on every doc change and clean when the text returns to the disk contents", () =>
	{
		const {view, calls} = renderEditor();
		type(view, "!");
		view.dispatch(
			{
				changes:
				{
					from: 4,
					to: 5,
					insert: "",
				},
			},
		);
		expect(calls).toStrictEqual([
			["change", true],
			["change", false],
		]);
	});

	it("autosaves 1000 ms after the last change", () =>
	{
		const {view, calls} = renderEditor(
			{
				autoSave: true,
			},
		);
		type(view, "!");
		vi.advanceTimersByTime(400);
		type(view, "?");
		vi.advanceTimersByTime(999);
		expect(calls.filter((call) => call[0] === "save")).toStrictEqual([]);
		vi.advanceTimersByTime(1);
		expect(calls.filter((call) => call[0] === "save")).toStrictEqual([["save", "disk!?", "idle"]]);
	});

	it("never autosaves in manual mode", () =>
	{
		const {view, calls, container} = renderEditor(
			{
				autoSave: false,
			},
		);
		type(view, "!");
		fireEvent.blur(container.querySelector(".cm-content")!);
		vi.advanceTimersByTime(5000);
		expect(calls.filter((call) => call[0] === "save")).toStrictEqual([]);
	});

	it("flushes on blur, hidden and pagehide, and only while dirty", () =>
	{
		const {view, calls, container} = renderEditor(
			{
				autoSave: true,
			},
		);
		const content = container.querySelector(".cm-content")!;
		fireEvent.blur(content);
		type(view, "!");
		fireEvent.blur(content);
		const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		document.dispatchEvent(new Event("visibilitychange"));
		visibility.mockRestore();
		window.dispatchEvent(new Event("pagehide"));
		vi.advanceTimersByTime(5000);
		expect(calls.filter((call) => call[0] === "save")).toStrictEqual([
			["save", "disk!", "blur"],
			["save", "disk!", "hidden"],
			["save", "disk!", "unload"],
		]);
	});

	it("flushes an unmount save and reports clean when unmounted dirty", () =>
	{
		const {view, calls, unmount} = renderEditor(
			{
				autoSave: true,
			},
		);
		type(view, "!");
		unmount();
		expect(calls).toStrictEqual([
			["change", true],
			["save", "disk!", "unmount"],
			["change", false],
		]);
	});

	it("Mod-s saves explicitly even when clean, and is a no-op when read-only", () =>
	{
		const {container, calls, rerender, handlers} = renderEditor(
			{
				autoSave: true,
			},
		);
		pressEditorKey(container.querySelector(".cm-content")!, "s");
		rerender(<SourceEditor value="disk" ariaLabel="notes.md" readOnly {...handlers} />);
		pressEditorKey(container.querySelector(".cm-content")!, "s");
		expect(calls).toStrictEqual([["save", "disk", "explicit"]]);
	});

	it("Escape discards in manual mode while dirty", () =>
	{
		const {view, calls, container} = renderEditor(
			{
				autoSave: false,
			},
		);
		type(view, "!");
		fireEvent.keyDown(
			container.querySelector(".cm-content")!,
			{
				key: "Escape",
			},
		);
		expect(calls).toStrictEqual([["change", true], ["discard"]]);
	});

	it("Escape keeps the draft when escapeKeepsDraft is set", () =>
	{
		const {view, calls, container} = renderEditor(
			{
				autoSave: false,
				escapeKeepsDraft: true,
			},
		);
		type(view, "!");
		fireEvent.keyDown(
			container.querySelector(".cm-content")!,
			{
				key: "Escape",
			},
		);
		expect(calls).toStrictEqual([["change", true]]);
	});

	it("Escape calls onEscape with autosave on or while clean", () =>
	{
		const {view, calls, container} = renderEditor(
			{
				autoSave: true,
			},
		);
		fireEvent.keyDown(
			container.querySelector(".cm-content")!,
			{
				key: "Escape",
			},
		);
		type(view, "!");
		fireEvent.keyDown(
			container.querySelector(".cm-content")!,
			{
				key: "Escape",
			},
		);
		expect(calls).toStrictEqual([["escape"], ["change", true], ["escape"]]);
	});

	it("brings a closed file's selection and undo history back only for the same text, for the last 32 files", () =>
	{
		/** Opens `value`, runs `steps`, and closes the file. */
		const visit = (memoryKey: string, value: string, steps: (view: EditorView) => void) =>
		{
			const {view, unmount} = renderEditor(
				{
					memoryKey,
					value,
				},
			);
			steps(view);
			unmount();
		};
		const edit = (view: EditorView) =>
		{
			type(view, "!");
			view.dispatch(
				{
					selection:
					{
						anchor: 1,
						head: 2,
					},
				},
			);
		};
		const reopen = (memoryKey: string, value: string) =>
		{
			let seen: unknown;
			visit(memoryKey, value, (view) =>
			{
				const {anchor, head} = view.state.selection.main;
				pressEditorKey(view.contentDOM, "z");
				seen = [anchor, head, view.state.sliceDoc()];
			});
			return seen;
		};

		visit("same", "disk", edit);
		const same = reopen("same", "disk!");
		visit("redo", "disk", (view) =>
		{
			type(view, "!");
			pressEditorKey(view.contentDOM, "z");
		});
		let redone = "";
		visit("redo", "disk", (view) =>
		{
			pressEditorKey(view.contentDOM, "z", true);
			redone = view.state.sliceDoc();
		});
		visit("formatted", "\uFEFFa\r\nb\r\n", edit);
		const formatted = reopen("formatted", "\uFEFFa\r\nb\r\n!");
		visit("line breaks", "a\r\nb\r\n", edit);
		const lineBreaks = reopen("line breaks", "a\nb\n!");
		visit("mine", "disk", edit);
		const otherKey = reopen("other", "disk!");
		visit("changed", "disk", edit);
		const changed = [reopen("changed", "other"), reopen("changed", "disk!")];
		visit("longest", "x".repeat(999_999), edit);
		visit("too long", "x".repeat(1_000_000), edit);
		const lengths = ["longest", "too long"].map((key) =>
		{
			const [, , text] = reopen(key, `${"x".repeat(key === "longest" ? 999_999 : 1_000_000)}!`) as [
				number,
				number,
				string,
			];
			return text.endsWith("!");
		});
		for (let file = 0; file < 33; file++) visit(`file ${file}`, "disk", edit);
		const limit = [reopen("file 0", "disk!"), reopen("file 1", "disk!")];

		expect(
			{
				same,
				redone,
				formatted,
				lineBreaks,
				otherKey,
				changed,
				lengths,
				limit,
			},
		).toStrictEqual(
			{
				same: [1, 2, "disk"],
				redone: "disk!",
				formatted: [1, 2, "a\r\nb\r\n"],
				lineBreaks: [1, 2, "a\nb\n"],
				otherKey: [0, 0, "disk!"],
				changed: [
					[0, 0, "other"],
					[0, 0, "disk!"],
				],
				lengths: [false, true],
				limit: [
					[0, 0, "disk!"],
					[1, 2, "disk"],
				],
			},
		);
	});

	it("undoes and redoes edits, saves an undo past a save, and leaves a read-only file alone", () =>
	{
		const {view, calls, rerender, handlers} = renderEditor(
			{
				autoSave: true,
			},
		);
		const texts: string[] = [];
		const press = (shiftKey: boolean) =>
		{
			pressEditorKey(view.contentDOM, "z", shiftKey);
			texts.push(view.state.doc.toString());
		};
		type(view, "!");
		press(false);
		press(true);
		vi.advanceTimersByTime(1000);
		rerender(<SourceEditor value="disk!" autoSave ariaLabel="notes.md" {...handlers} />);
		press(false);
		vi.advanceTimersByTime(1000);
		rerender(<SourceEditor value="disk" readOnly ariaLabel="notes.md" {...handlers} />);
		press(true);
		rerender(<SourceEditor value="disk2" readOnly ariaLabel="notes.md" {...handlers} />);
		press(false);
		expect(
			{
				texts,
				calls,
			},
		).toStrictEqual(
			{
				texts: ["disk", "disk!", "disk", "disk", "disk2"],
				calls: [
					["change", true],
					["change", false],
					["change", true],
					["save", "disk!", "idle"],
					["change", true],
					["save", "disk", "idle"],
					["change", false],
				],
			},
		);
	});

	it("ignores the browser's Undo while a text field has focus, a modal is open or the editor is hidden", () =>
	{
		const {view} = renderEditor();
		const {contentDOM} = view;
		const input = document.body.appendChild(document.createElement("input"));
		const modal = document.createElement("div");
		modal.setAttribute("aria-modal", "true");
		onTestFinished(() =>
		{
			input.remove();
			modal.remove();
		});
		const send = (inputType: string) =>
		{
			const allowed = contentDOM.dispatchEvent(
				new InputEvent(
					"beforeinput",
					{
						inputType,
						bubbles: true,
						cancelable: true,
					},
				),
			);
			return [view.state.doc.toString(), allowed];
		};
		type(view, "!");
		input.focus();
		const fieldFocused = send("historyUndo");
		input.blur();
		document.body.append(modal);
		const modalOpen = send("historyUndo");
		modal.remove();
		// jsdom lacks checkVisibility; a hidden Files pane waits mounted in a `visibility: hidden` holder.
		contentDOM.checkVisibility = (options) => options?.visibilityProperty !== true;
		const hidden = send("historyUndo");
		contentDOM.checkVisibility = () => true;
		const nothingFocused = send("historyUndo");
		input.focus();
		const redoFieldFocused = send("historyRedo");
		contentDOM.focus();
		expect(
			{
				fieldFocused,
				modalOpen,
				hidden,
				nothingFocused,
				redoFieldFocused,
				editorFocused: send("historyRedo"),
			},
		).toStrictEqual(
			{
				fieldFocused: ["disk!", false],
				modalOpen: ["disk!", false],
				hidden: ["disk!", false],
				nothingFocused: ["disk", false],
				redoFieldFocused: ["disk", false],
				editorFocused: ["disk!", false],
			},
		);
	});

	it("keeps a dirty draft and its undo history when the disk value changes, and replaces a clean one and forgets its history", () =>
	{
		const {view, calls, rerender, handlers} = renderEditor();
		type(view, "!");
		rerender(<SourceEditor value="disk2" ariaLabel="notes.md" {...handlers} />);
		const kept = view.state.doc.toString();
		pressEditorKey(view.contentDOM, "z");
		const undone = view.state.doc.toString();
		const clean = render(<SourceEditor value="a" ariaLabel="b.md" {...handlers} />);
		const cleanView = viewOf(clean.container);
		// The last change also switches the line endings, which takes a dispatch of its own.
		const replaced = ["b", "c\r\nd"].map((value) =>
		{
			// Two steps, the first of which undo could put back into the new contents.
			const last = cleanView.state.doc.sliceString(cleanView.state.doc.length - 1);
			cleanView.dispatch(
				{
					changes:
					{
						from: cleanView.state.doc.length - 1,
						to: cleanView.state.doc.length,
					},
				},
			);
			vi.advanceTimersByTime(1000);
			type(cleanView, last);
			const depthBefore = undoDepth(cleanView.state);
			clean.rerender(<SourceEditor value={value} ariaLabel="b.md" {...handlers} />);
			const depthAfter = undoDepth(cleanView.state);
			pressEditorKey(cleanView.contentDOM, "z");
			return [depthBefore, depthAfter, cleanView.state.sliceDoc()];
		});
		expect(
			{
				kept,
				undone,
				replaced,
				calls,
			},
		).toStrictEqual(
			{
				kept: "disk!",
				undone: "disk",
				replaced: [
					[2, 0, "b"],
					[2, 0, "c\r\nd"],
				],
				calls: [
					["change", true],
					["change", true],
					["change", true],
					["change", false],
					["change", false],
					["change", true],
					["change", false],
					["change", false],
				],
			},
		);
	});

	it("never takes its own save for a disk change, but takes a later return to that text as one", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {view, calls, rerender, handlers} = renderEditor(
			{
				ref,
				autoSave: true,
			},
		);
		const texts: string[] = [];
		const show = (value: string) =>
		{
			rerender(<SourceEditor ref={ref} value={value} autoSave ariaLabel="notes.md" {...handlers} />);
			texts.push(view.state.doc.toString());
		};
		type(view, "!");
		vi.advanceTimersByTime(1000);
		ref.current!.saveStart();
		ref.current!.reset("disk");
		// The file watcher can bring the saved text back before the save itself answers.
		show("disk!");
		ref.current!.saveEnd("disk!");
		vi.advanceTimersByTime(1000);
		ref.current!.saveStart();
		ref.current!.saveEnd(null);
		vi.advanceTimersByTime(1000);
		ref.current!.saveStart();
		ref.current!.saveEnd("disk");
		show("disk");
		show("disk!");
		vi.advanceTimersByTime(1000);
		expect(
			{
				texts,
				calls,
			},
		).toStrictEqual(
			{
				texts: ["disk", "disk", "disk!"],
				calls: [
					["change", true],
					["save", "disk!", "idle"],
					["change", false],
					["change", true],
					["save", "disk", "idle"],
					["change", true],
					["save", "disk", "idle"],
					["change", false],
					["change", false],
				],
			},
		);
	});

	it("keeps the file's line endings: untouched text is never saved and an edit saves in the main line break", () =>
	{
		const saved = ["a\r\nb\r\n", "a\r\nb\r\nc\nd", "a\nb\nc\r\nd", "a\rb\r"].map((value) =>
		{
			const untouched = renderEditor(
				{
					value,
					autoSave: true,
				},
			);
			fireEvent.blur(untouched.view.contentDOM);
			untouched.unmount();
			const edited = renderEditor(
				{
					value,
					autoSave: true,
				},
			);
			type(edited.view, "!");
			fireEvent.blur(edited.view.contentDOM);
			return {
				untouched: untouched.calls,
				edited: edited.calls,
			};
		});
		expect(saved).toStrictEqual(
			["a\r\nb\r\n!", "a\r\nb\r\nc\r\nd!", "a\nb\nc\nd!", "a\r\nb\r\n!"].map((text) => (
			{
				untouched: [["change", false]],
				edited: [
					["change", true],
					["save", text, "blur"],
				],
			})),
		);
	});

	it("follows the line break of new disk contents and of reset", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {view, rerender, handlers} = renderEditor(
			{
				ref,
				value: "a\nb",
			},
		);
		const current = () => [ref.current!.getValue(), view.state.doc.lines];
		const seen = ["a\r\nz", "a\nz"].map((value) =>
		{
			rerender(<SourceEditor ref={ref} value={value} ariaLabel="notes.md" {...handlers} />);
			return current();
		});
		ref.current!.reset("q\r\nr\r\n");
		expect([...seen, current()]).toStrictEqual([
			["a\r\nz", 2],
			["a\nz", 2],
			["q\r\nr\r\n", 3],
		]);
	});

	it("hides a byte order mark, keeps it in saves, and drops one an edit would leave first", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const value = "\uFEFFa\nb";
		const {view, calls, rerender, handlers} = renderEditor(
			{
				ref,
				value,
				autoSave: true,
			},
		);
		const current = () => [view.state.doc.toString(), ref.current!.getValue()];
		const opened = current();
		fireEvent.blur(view.contentDOM);
		type(view, "!");
		fireEvent.blur(view.contentDOM);
		view.dispatch(
			{
				changes:
				{
					from: 0,
					insert: "\uFEFFz",
				},
			},
		);
		const inserted = current();
		ref.current!.reset(value);
		const reset = current();
		rerender(<SourceEditor ref={ref} value={"\uFEFFc"} autoSave ariaLabel="notes.md" {...handlers} />);
		expect(
			{
				opened,
				inserted,
				reset,
				reloaded: current(),
				calls,
			},
		).toStrictEqual(
			{
				opened: ["a\nb", value],
				inserted: ["za\nb!", "\uFEFFza\nb!"],
				reset: ["a\nb", value],
				reloaded: ["c", "\uFEFFc"],
				calls: [
					["change", true],
					["save", "\uFEFFa\nb!", "blur"],
					["change", true],
					["change", false],
					["change", false],
				],
			},
		);
	});

	it("pastes LF text into a CRLF file as real lines", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {view} = renderEditor(
			{
				ref,
				value: "a\r\nb",
			},
		);
		fireEvent.paste(
			view.contentDOM,
			{
				clipboardData:
				{
					getData: () => "p\nq\n",
				},
			},
		);
		expect([ref.current!.getValue(), view.state.doc.lines]).toStrictEqual(["p\r\nq\r\na\r\nb", 4]);
	});

	it("selects CRLF text with the file's line break, but gives whole lines for the chat in LF", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {view} = renderEditor(
			{
				ref,
				value: "a\r\nb\r\nc",
			},
		);
		view.dispatch(
			{
				selection:
				{
					anchor: 0,
					head: 3,
				},
			},
		);
		expect([ref.current!.selectedText(), ref.current!.selectedLines()]).toStrictEqual([
			"a\r\nb",
			{
				start: 1,
				end: 2,
				text: "a\nb",
			},
		]);
	});

	it("exposes reset, which ⌘Z takes back, and getValue through its ref", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {view, calls} = renderEditor(
			{
				ref,
			},
		);
		type(view, "!");
		expect(ref.current!.getValue()).toBe("disk!");
		ref.current!.reset("disk");
		const reset = ref.current!.getValue();
		pressEditorKey(view.contentDOM, "z");
		expect([reset, ref.current!.getValue(), calls]).toStrictEqual([
			"disk",
			"disk!",
			[
				["change", true],
				["change", false],
				["change", true],
			],
		]);
	});

	it("lets ⌘Z take back a disk change that follows a reset during an unsettled or failed save, until the next edit", () =>
	{
		const textsAfter = (
			act: (editor: SourceEditorHandle, view: EditorView) => void,
			diskValues: string[] = ["theirs"],
		) =>
		{
			const ref = createRef<SourceEditorHandle>();
			const {view, rerender, unmount, handlers} = renderEditor(
				{
					ref,
				},
			);
			type(view, "!");
			act(ref.current!, view);
			for (const value of diskValues)
				rerender(<SourceEditor ref={ref} value={value} ariaLabel="notes.md" {...handlers} />);
			const texts = [view.state.doc.toString()];
			for (let press = 0; press < 2; press++)
			{
				pressEditorKey(view.contentDOM, "z");
				texts.push(view.state.doc.toString());
			}
			unmount();
			return texts;
		};
		const failThenReset = (editor: SourceEditorHandle) =>
		{
			editor.saveStart();
			editor.saveEnd(null);
			editor.reset("disk");
		};
		expect(
			{
				failed: textsAfter(failThenReset),
				running: textsAfter((editor) =>
				{
					editor.saveStart();
					editor.reset("disk");
					editor.saveEnd(null);
				}),
				noSave: textsAfter((editor) =>
				{
					editor.reset("disk");
				}),
				editedSince: textsAfter((editor, view) =>
				{
					failThenReset(editor);
					type(view, "?");
					view.dispatch(
						{
							changes:
							{
								from: 4,
								to: 5,
							},
						},
					);
				}),
				secondDiskChange: textsAfter(failThenReset, ["theirs", "later"]),
			},
		).toStrictEqual(
			{
				failed: ["theirs", "disk", "disk!"],
				running: ["theirs", "disk", "disk!"],
				noSave: ["theirs", "theirs", "theirs"],
				editedSince: ["theirs", "theirs", "theirs"],
				secondDiskChange: ["later", "later", "later"],
			},
		);
	});
});

function lineFlags(container: HTMLElement, className: string): boolean[]
{
	return [...container.querySelectorAll(".cm-line")].map((line) => line.classList.contains(className));
}

function marks(container: HTMLElement, prefix: string): string[][]
{
	return [...container.querySelectorAll<HTMLElement>(".cm-line span")]
		.filter((span) => [...span.classList].some((name) => name.startsWith(prefix)))
		.map((span) => [span.textContent, span.className]);
}

describe("SourceEditor syntax colors", () =>
{
	it("maps Shiki tokens to cm-shikiColorN marks and labels the language", () =>
	{
		const tokens = [
			[
				{
					content: "const",
					color: "#a",
					fontStyle: 0,
					offset: 0,
				},
				{
					content: " x",
					color: "#b",
					fontStyle: 2,
					offset: 5,
				},
			],
		];
		const {container} = render(<SourceEditor value="const x" readOnly tokens={tokens} language="typescript" />);
		expect(
			{
				marks: marks(container, "cm-shiki"),
				language: container.querySelector(".cm-content")!.getAttribute("data-language"),
			},
		).toStrictEqual(
			{
				marks: [
					["const", "cm-shikiColor1"],
					[" x", "cm-shikiColor2 cm-shikiBold"],
				],
				language: "typescript",
			},
		);
	});
});

describe("SourceEditor line targeting", () =>
{
	const FIVE = "one\ntwo\nthree\nfour\nfive";

	afterEach(() =>
	{
		window.history.replaceState(null, "", "/");
	});

	it("selects line and paints the line..endLine jump range", () =>
	{
		const {container} = render(<SourceEditor value={FIVE} readOnly line={3} endLine={4} />);
		expect(
			{
				jump: lineFlags(container, "cm-epitaxyJumpRange"),
				head: viewOf(container).state.selection.main.head,
			},
		).toStrictEqual(
			{
				jump: [false, false, true, true, false],
				head: 8,
			},
		);
	});

	it("jumps to the same line again when scrollNonce changes", () =>
	{
		const {container, rerender} = render(<SourceEditor value={FIVE} readOnly line={3} scrollNonce={1} />);
		const head = () => viewOf(container).state.selection.main.head;
		act(() =>
		{
			viewOf(container).dispatch(
				{
					selection:
					{
						anchor: 0,
					},
				},
			);
		});
		rerender(<SourceEditor value={FIVE} readOnly line={3} scrollNonce={1} />);
		const same = head();
		rerender(<SourceEditor value={FIVE} readOnly line={3} scrollNonce={2} />);
		expect([same, head()]).toStrictEqual([0, 8]);
	});

	it("follows #L hashes when hashNavigation is on", () =>
	{
		const {container} = render(<SourceEditor value={FIVE} readOnly hashNavigation />);
		act(() =>
		{
			window.history.replaceState(null, "", "#L2");
			window.dispatchEvent(new HashChangeEvent("hashchange"));
		});
		const single = lineFlags(container, "cm-epitaxyJumpRange");
		act(() =>
		{
			window.history.replaceState(null, "", "#L4-L5");
			window.dispatchEvent(new HashChangeEvent("hashchange"));
		});
		expect([single, lineFlags(container, "cm-epitaxyJumpRange")]).toStrictEqual([
			[false, true, false, false, false],
			[false, false, false, true, true],
		]);
	});
});

describe("SourceEditor folding", () =>
{
	it("folds markdown headings from the gutter chevron and unfolds from the placeholder", () =>
	{
		const {container} = render(<SourceEditor value={"# A\nx\n## B\ny"} readOnly language="markdown" />);
		// Upstream fades the hover-revealed chevron on its --cds-ease-out curve.
		expect(sourceEditorThemeSpec["@media (hover: hover) and (pointer: fine)"]).toStrictEqual(
			{
				".cm-fold-open":
				{
					opacity: 0,
					transition: "opacity var(--cds-dur-base, 150ms) var(--cds-ease-out)",
				},
				".cm-gutters:hover .cm-fold-open":
				{
					opacity: 1,
				},
			},
		);
		const markers = [...container.querySelectorAll(".cm-fold-open")].map((marker) => [
			marker.getAttribute("title"),
			marker.querySelector("svg path")?.getAttribute("d"),
		]);
		fireEvent.click(container.querySelector(".cm-fold-open")!);
		const placeholder = container.querySelector(".cm-foldPlaceholder");
		const folded =
		{
			lines: container.querySelectorAll(".cm-line").length,
			placeholder: placeholder && attributesOf(placeholder, ["aria-label", "title"]),
			text: placeholder?.textContent,
		};
		fireEvent.click(placeholder!);
		const unfolded = container.querySelectorAll(".cm-line").length;
		const view = viewOf(container);
		view.dispatch(
			{
				selection:
				{
					anchor: view.state.doc.line(3).from,
				},
			},
		);
		foldCode(view);
		expect(
			{
				markers,
				folded,
				unfolded,
				sectionFolded: container.querySelectorAll(".cm-line").length,
			},
		).toStrictEqual(
			{
				markers: [
					["Fold line", "M6 4L10 8L6 12"],
					["Fold line", "M6 4L10 8L6 12"],
				],
				folded:
				{
					lines: 1,
					placeholder:
					{
						"aria-label": "Folded code",
						title: "Unfold",
					},
					text: "…",
				},
				unfolded: 4,
				sectionFolded: 3,
			},
		);
	});

	it("folds code by indentation", () =>
	{
		const {container} = render(<SourceEditor value={"if (a)\n  b\n  c\nd"} readOnly language="typescript" />);
		expect(container.querySelectorAll(".cm-fold-open").length).toBe(1);
	});
});

describe("SourceEditor go to line", () =>
{
	it("Ctrl-G calls onGoToLine, and goTo moves the caret to line:column", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const onGoToLine = vi.fn<() => void>();
		const carets: number[][] = [];
		const {container} = render(
			<SourceEditor
				ref={ref}
				value={"one\ntwo\nthree"}
				readOnly
				onGoToLine={onGoToLine}
				onCaretChange={(line, lines) => carets.push([line, lines])}
			/>,
		);
		const notPrevented = fireEvent.keyDown(
			container.querySelector(".cm-content")!,
			{
				key: "g",
				ctrlKey: true,
			},
		);
		act(() =>
		{
			ref.current!.goTo(3, 2);
		});
		expect(
			{
				calls: onGoToLine.mock.calls.length,
				notPrevented,
				head: viewOf(container).state.selection.main.head,
				carets,
			},
		).toStrictEqual(
			{
				calls: 1,
				notPrevented: false,
				head: 9,
				carets: [
					[1, 3],
					[3, 3],
				],
			},
		);
	});

	it("selectAll and selectedLines expose the selection to the context menu", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {container} = render(<SourceEditor ref={ref} value={"one\ntwo\nthree"} readOnly />);
		const before = ref.current!.selectedText();
		act(() =>
		{
			ref.current!.selectAll();
		});
		const all =
		{
			main: viewOf(container).state.selection.main.to,
			text: ref.current!.selectedText(),
		};
		const view = viewOf(container);
		view.dispatch(
			{
				selection:
				{
					anchor: 5,
					head: 9,
				},
			},
		);
		expect(
			{
				before,
				all,
				lines: ref.current!.selectedLines(),
			},
		).toStrictEqual(
			{
				before: "",
				all:
				{
					main: 13,
					text: "one\ntwo\nthree",
				},
				lines:
				{
					start: 2,
					end: 3,
					text: "two\nthree",
				},
			},
		);
	});
});

describe("SourceEditor find highlights", () =>
{
	function findMarks(container: HTMLElement): string[][]
	{
		return [...container.querySelectorAll<HTMLElement>(".cm-epitaxyFindMatch")].map((mark) => [
			mark.textContent,
			mark.classList.contains("cm-epitaxyFindMatch-active") ? "active" : "",
		]);
	}

	it("marks every match and moves the active one", () =>
	{
		const {container, rerender} = render(
			<SourceEditor
				value="ab x ab"
				readOnly
				findHighlight={
				{
					matcher: fileFindMatcher("ab", DEFAULT_FIND_OPTIONS)!,
					active: 0,
					nonce: 1,
				}}
			/>,
		);
		const first = findMarks(container);
		rerender(
			<SourceEditor
				value="ab x ab"
				readOnly
				findHighlight={
				{
					matcher: fileFindMatcher("ab", DEFAULT_FIND_OPTIONS)!,
					active: 1,
					nonce: 2,
				}}
			/>,
		);
		const second = findMarks(container);
		rerender(<SourceEditor value="ab x ab" readOnly findHighlight={null} />);
		expect([first, second, findMarks(container)]).toStrictEqual([
			[
				["ab", "active"],
				["ab", ""],
			],
			[
				["ab", ""],
				["ab", "active"],
			],
			[],
		]);
	});
});

describe("SourceEditor brackets and whitespace", () =>
{
	it("colors bracket pairs by depth only in code languages", () =>
	{
		const pairs = (value: string, language?: string, tokens?: ThemedToken[][]): string[][] =>
			marks(
				render(<SourceEditor value={value} readOnly language={language} tokens={tokens} />).container,
				"cm-epitaxyBracketPair",
			);
		// Shiki's tokenType: 0 code, 1 comment, 2 string, 3 regex; brackets inside non-code tokens stay uncolored.
		const typed = (...parts: [string, number][]): ThemedToken[][] =>
		{
			let offset = 0;
			return [
				parts.map(([content, type]) =>
				{
					const token =
					{
						content,
						offset,
						color: "#a",
						fontStyle: 0,
						type,
					};
					offset += content.length;
					return token;
				}),
			];
		};
		expect([
			pairs("f(a[b{c}])", "typescript"),
			pairs(
				'f("(", /* [ */ a, /{/)',
				"typescript",
				typed(["f(", 0], ['"("', 2], [", ", 0], ["/* [ */", 1], [" a, ", 0], ["/{/", 3], [")", 0]),
			),
			pairs('{"a":[1]}', "json"),
			pairs("[a](b)", "markdown"),
			pairs("[a](b)"),
		]).toStrictEqual([
			[
				["(", "cm-epitaxyBracketPair0"],
				["[", "cm-epitaxyBracketPair1"],
				["{", "cm-epitaxyBracketPair2"],
				["}", "cm-epitaxyBracketPair2"],
				["]", "cm-epitaxyBracketPair1"],
				[")", "cm-epitaxyBracketPair0"],
			],
			[
				["(", "cm-epitaxyBracketPair0"],
				[")", "cm-epitaxyBracketPair0"],
			],
			[
				["{", "cm-epitaxyBracketPair0"],
				["[", "cm-epitaxyBracketPair1"],
				["]", "cm-epitaxyBracketPair1"],
				["}", "cm-epitaxyBracketPair0"],
			],
			[],
			[],
		]);
	});

	it("shows whitespace only when showWhitespace is on", () =>
	{
		const {container, rerender} = render(<SourceEditor value="a b" readOnly />);
		const off = container.querySelectorAll(".cm-highlightSpace").length;
		rerender(<SourceEditor value="a b" readOnly showWhitespace />);
		expect([off, container.querySelectorAll(".cm-highlightSpace").length]).toStrictEqual([0, 1]);
	});

	it("draws color chips only when colorChips is on, re-parsing 300ms after an edit", () =>
	{
		vi.useFakeTimers();
		onTestFinished(() =>
		{
			vi.useRealTimers();
		});
		const chips = (container: HTMLElement): [string | null, string][] =>
			[...container.querySelectorAll<HTMLElement>("[data-color-chip]")].map((chip) => [
				chip.textContent,
				chip.style.getPropertyValue("--diff-color-chip"),
			]);
		const red: [string, string] = ["#", "linear-gradient(90deg,#f00 50%,#f00 0)"];
		const {container, rerender} = render(<SourceEditor value="a { color: #f00 }" readOnly />);
		const off = chips(container);
		rerender(<SourceEditor value="a { color: #f00 }" readOnly colorChips />);
		const on = chips(container);
		rerender(<SourceEditor value="a { color: #f00 }" colorChips />);
		type(viewOf(container), "\nb { color: tan }");
		vi.advanceTimersByTime(299);
		const typed = chips(container);
		vi.advanceTimersByTime(1);
		expect([off, on, typed, chips(container)]).toStrictEqual([
			[],
			[red],
			[red],
			[red, ["t", "linear-gradient(90deg,tan 50%,tan 0)"]],
		]);
	});

	function indentGuides(container: HTMLElement): [boolean, string][]
	{
		return [...container.querySelectorAll<HTMLElement>(".cm-line")].map((line) => [
			line.classList.contains("cm-epitaxyIndentGuides"),
			line.style.getPropertyValue("--epitaxy-indent-guides-width"),
		]);
	}

	it("draws indent guides per level only when indentGuides is on, carrying blank lines from their neighbours", () =>
	{
		const value = "a\n  b\n    c\n\n  d";
		const {container, rerender} = render(<SourceEditor value={value} readOnly />);
		const off = indentGuides(container);
		rerender(<SourceEditor value={value} readOnly indentGuides />);
		// The blank line sits between indents 4 and 2, so upstream gives it 1 + floor(2 / 2) = level 2.
		expect([off, indentGuides(container)]).toStrictEqual([
			[
				[false, ""],
				[false, ""],
				[false, ""],
				[false, ""],
				[false, ""],
			],
			[
				[false, ""],
				[true, "1ch"],
				[true, "3ch"],
				[true, "3ch"],
				[true, "1ch"],
			],
		]);
	});

	it("paints the guide of the block holding the caret in the active color", () =>
	{
		const ref = createRef<SourceEditorHandle>();
		const {container} = render(<SourceEditor ref={ref} value={"a\n  b\n    c\n  d"} readOnly indentGuides />);
		act(() =>
		{
			ref.current!.goTo(3);
		});
		const lines = [...container.querySelectorAll<HTMLElement>(".cm-line")];
		expect(lines.map((line) => line.style.backgroundImage.includes("--epitaxy-indent-guide-active"))).toStrictEqual(
			[false, false, true, false],
		);
	});
});

describe("SourceEditor comments", () =>
{
	const value = "one\ntwo\nthree";

	function blocks(container: HTMLElement): [string, string | null][]
	{
		return [...container.querySelector(".cm-content")!.children].map((block) => [
			block.classList.contains("cm-line") ? "line" : block.className,
			block.textContent,
		]);
	}

	it("draws each comment's card under its line, following edits and removals", () =>
	{
		const renderComment = (id: string) => <p>card {id}</p>;
		const comments = [
			{
				id: "c1",
				line: 2,
			},
		];
		const {container, rerender} = render(
			<SourceEditor value={value} comments={comments} renderComment={renderComment} />,
		);
		const first = blocks(container);
		const slot = container.querySelector(".cm-epitaxyCommentCard > [data-file-comment-card]");
		act(() =>
		{
			type(viewOf(container), "\nfour");
		});
		const typed = blocks(container);
		const kept = container.querySelector("[data-file-comment-card]") === slot;
		rerender(<SourceEditor value={value} comments={[]} renderComment={renderComment} />);
		expect(
			{
				first,
				slotText: slot?.textContent,
				typed,
				kept,
				removed: blocks(container),
			},
		).toStrictEqual(
			{
				first: [
					["line", "one"],
					["line", "two"],
					["cm-epitaxyCommentCard", "card c1"],
					["line", "three"],
				],
				slotText: "card c1",
				typed: [
					["line", "one"],
					["line", "two"],
					["cm-epitaxyCommentCard", "card c1"],
					["line", "three"],
					["line", "four"],
				],
				kept: true,
				removed: [
					["line", "one"],
					["line", "two"],
					["line", "three"],
					["line", "four"],
				],
			},
		);
	});

	it("paints the comment range while nothing is selected", () =>
	{
		const range =
		{
			line: 2,
			endLine: 3,
		};
		const {container, rerender} = render(<SourceEditor value={value} commentRange={range} />);
		const flags = () => lineFlags(container, "cm-epitaxyJumpRange");
		const select = (head: number) =>
		{
			act(() =>
			{
				viewOf(container).dispatch(
					{
						selection:
						{
							anchor: 0,
							head,
						},
					},
				);
			});
			return flags();
		};
		const painted = flags();
		const selected = select(2);
		const collapsed = select(0);
		rerender(<SourceEditor value={value} commentRange={null} />);
		expect(
			{
				painted,
				selected,
				collapsed,
				cleared: flags(),
			},
		).toStrictEqual(
			{
				painted: [false, true, true],
				selected: [false, false, false],
				collapsed: [false, true, true],
				cleared: [false, false, false],
			},
		);
	});

	it("shows a gutter + on the hovered line that comments on it, only with onAddComment", () =>
	{
		const onAddComment = vi.fn<(startLine: number, endLine: number, text: string) => void>();
		const {container, rerender, queryByRole, getByRole} = render(<SourceEditor value={value} readOnly />);
		const hoverLine3 = () =>
		{
			const view = viewOf(container);
			const block = view.lineBlockAt(view.state.doc.line(3).from);
			fireEvent.mouseMove(
				view.contentDOM,
				{
					clientY: view.documentTop + block.top + block.height / 2,
				},
			);
		};
		const buttonName = () => queryByRole("button")?.getAttribute("aria-label") ?? null;
		hoverLine3();
		const withoutHandler = buttonName();
		rerender(<SourceEditor value={value} readOnly onAddComment={onAddComment} />);
		hoverLine3();
		const hovered = buttonName();
		fireEvent.scroll(container.querySelector(".cm-scroller")!);
		const scrolled = buttonName();
		hoverLine3();
		const view = viewOf(container);
		act(() =>
		{
			view.dispatch(
				{
					selection:
					{
						anchor: 0,
						head: 5,
					},
				},
			);
		});
		const button = getByRole(
			"button",
			{
				name: "Add comment on line 3",
			},
		);
		const mouseDownNotPrevented = fireEvent.mouseDown(button);
		fireEvent.click(button);
		const {anchor, head} = view.state.selection.main;
		expect(
			{
				withoutHandler,
				hovered,
				scrolled,
				mouseDownNotPrevented,
				calls: onAddComment.mock.calls,
				selection: [anchor, head],
			},
		).toStrictEqual(
			{
				withoutHandler: null,
				hovered: "Add comment on line 3",
				scrolled: null,
				mouseDownNotPrevented: false,
				calls: [[3, 3, "three"]],
				selection: [5, 5],
			},
		);
	});
});

describe("SourceEditor code links", () =>
{
	function links(container: HTMLElement): (string | null)[]
	{
		return [...container.querySelectorAll("[data-code-link]")].map((link) => link.getAttribute("data-code-link"));
	}

	it("marks URLs and quoted paths only with a linkOpener, leaving out misleading ones", () =>
	{
		const linkOpener =
		{
			open: vi.fn<(link: string) => boolean>(),
			opensPaths: true,
		};
		const value = 'see https://example.com/a.\nimport x from "./foo";\n"//cdn"';
		const {container, rerender} = render(<SourceEditor value={value} readOnly />);
		const off = links(container);
		rerender(<SourceEditor value={value} readOnly linkOpener={linkOpener} />);
		const on = links(container);
		const misleading = [
			"https://user:secret@example.com/",
			"https://example\u3002com/",
			"https://example.com/before \u202e https://example.com/after './after'",
			"'../next-line'",
		].join("\n");
		rerender(<SourceEditor value={misleading} readOnly linkOpener={linkOpener} />);
		const kept = links(container);
		rerender(<SourceEditor value={misleading} readOnly />);
		expect(
			{
				off,
				on,
				kept,
				removed: links(container),
			},
		).toStrictEqual(
			{
				off: [],
				on: ["https://example.com/a", "./foo"],
				kept: ["https://example.com/before", "../next-line"],
				removed: [],
			},
		);
	});

	const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
	const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";

	function renderLinks(userAgent: string, opened: boolean)
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
		onTestFinished(() =>
		{
			vi.restoreAllMocks();
		});
		const open = vi.fn<(link: string) => boolean>(() => opened);
		const linkOpener =
		{
			open,
			findsPath: async (path: string) => Promise.resolve(path === "./found"),
			opensPaths: true,
		};
		const value = "https://example.com/a\n'./found'\n'./missing'";
		const {container} = render(<SourceEditor value={value} readOnly linkOpener={linkOpener} />);
		const view = viewOf(container);
		const linkElement = (link: string) => container.querySelector(`[data-code-link="${link}"]`)!;
		return {
			view,
			open,
			linkElement,
			live: () => view.scrollDOM.getAttribute("data-live-code-links"),
			selection: () => view.state.selection.ranges.map(({from, to}) => [from, to]),
			/** Presses and releases on `link`, moving `moved` pixels, with the cursor that CodeMirror adds. */
			click: async (link: string, init: MouseEventInit, moved = 0) =>
			{
				const element = linkElement(link);
				fireEvent.mouseDown(element, init);
				// After CodeMirror's own listener, whose modifier and position depend on the host platform and layout.
				document.addEventListener(
					"mouseup",
					() =>
					{
						view.dispatch(
							{
								selection: EditorSelection.create(
									[EditorSelection.range(2, 4), EditorSelection.cursor(9)],
									1,
								),
							},
						);
					},
					{
						once: true,
					},
				);
				fireEvent.mouseUp(
					element,
					{
						...init,
						clientX: moved,
					},
				);
				await act(async () => {});
			},
		};
	}

	it("underlines links on hover while the modifier is held, paths only once they resolve", async () =>
	{
		const {view, live, linkElement} = renderLinks(MAC, true);
		const command =
		{
			metaKey: true,
		};
		const hover = async (link: string) =>
		{
			fireEvent.mouseOver(linkElement(link), command);
			await act(async () => {});
			return live();
		};
		fireEvent.mouseMove(view.contentDOM);
		const states: Record<string, string | null> =
		{
			rest: live(),
		};
		fireEvent.mouseMove(view.contentDOM, command);
		states["held"] = live();
		states["found"] = await hover("./found");
		states["missing"] = await hover("./missing");
		states["foundAgain"] = await hover("./found");
		states["url"] = await hover("https://example.com/a");
		fireEvent.keyUp(
			window,
			{
				key: "Meta",
			},
		);
		states["released"] = live();
		fireEvent.keyDown(
			window,
			{
				key: "Meta",
				...command,
			},
		);
		states["pressed"] = live();
		fireEvent.blur(window);
		states["blurred"] = live();
		const styles = [...document.head.querySelectorAll("style")].map((style) => style.textContent).join("\n");
		expect(styles).toMatch(
			/@media \(hover: hover\) \{[^@]*\[data-live-code-links="all"\] \[data-code-link\]:hover,[^@]*\[data-live-code-links\] \[data-code-link\^="http" i\]:hover \{text-decoration: underline; cursor: pointer;\}/,
		);
		expect(states).toStrictEqual(
			{
				rest: null,
				held: "urls",
				found: "all",
				missing: "urls",
				foundAgain: "all",
				url: "urls",
				released: null,
				pressed: "urls",
				blurred: null,
			},
		);
	});

	it.each([
		{
			name: "opens a \u2318-clicked URL and restores the selection",
			opened: true,
			init:
			{
				metaKey: true,
			},
			moved: 3,
			calls: [["https://example.com/a"]],
			selection: [[2, 4]],
		},
		{
			name: "keeps the clicked cursor when nothing opened",
			opened: false,
			init:
			{
				metaKey: true,
			},
			moved: 0,
			calls: [["https://example.com/a"]],
			selection: [
				[2, 4],
				[9, 9],
			],
		},
		{
			name: "does not open on a drag",
			opened: true,
			init:
			{
				metaKey: true,
			},
			moved: 10,
			calls: [],
			selection: [
				[2, 4],
				[9, 9],
			],
		},
		{
			name: "does not open on a double click",
			opened: true,
			init:
			{
				metaKey: true,
				detail: 2,
			},
			moved: 0,
			calls: [],
			selection: [
				[2, 4],
				[9, 9],
			],
		},
		{
			name: "does not open without the modifier",
			opened: true,
			init: {},
			moved: 0,
			calls: [],
			selection: [
				[2, 4],
				[9, 9],
			],
		},
	])("$name", async ({opened, init, moved, calls, selection: expected}) =>
	{
		const {view, open, selection, click} = renderLinks(MAC, opened);
		view.dispatch(
			{
				selection:
				{
					anchor: 2,
					head: 4,
				},
			},
		);
		await click(
			"https://example.com/a",
			{
				button: 0,
				detail: 1,
				...init,
			},
			moved,
		);
		expect(
			{
				calls: open.mock.calls,
				selection: selection(),
			},
		).toStrictEqual(
			{
				calls,
				selection: expected,
			},
		);
	});

	it.each([
		{
			platform: "Linux",
			userAgent: LINUX,
			held: "urls",
			calls: [["https://example.com/a"]],
		},
		{
			platform: "Mac",
			userAgent: MAC,
			held: null,
			calls: [],
		},
	])("follows Ctrl and opens the caret's link on F12 off the Mac: $platform", ({userAgent, held, calls}) =>
	{
		const {view, open, live} = renderLinks(userAgent, true);
		const press = (init: KeyboardEventInit) =>
			fireEvent.keyDown(
				view.contentDOM,
				{
					key: "F12",
					...init,
				},
			);
		const ctrl =
		{
			ctrlKey: true,
		};
		fireEvent.mouseMove(view.contentDOM, ctrl);
		const withCtrl = live();
		fireEvent.mouseMove(
			view.contentDOM,
			{
				...ctrl,
				modifierAltGraph: true,
			},
		);
		const withAltGraph = live();
		press(
			{
				shiftKey: true,
			},
		);
		press({});
		expect(
			{
				withCtrl,
				withAltGraph,
				calls: open.mock.calls,
			},
		).toStrictEqual(
			{
				withCtrl: held,
				withAltGraph: null,
				calls,
			},
		);
	});
});
