// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionPlanPane} from "../src/components/panes/plan-pane";
import {addPlanComment, clearPlanComments, getPlanComments} from "../src/lib/plan-comments";
import type {SessionPlanModel} from "../src/lib/session-plan-model";

const SESSION = "fabricated-popover-session";

afterEach(() =>
{
	cleanup();
	clearPlanComments(SESSION);
	vi.useRealTimers();
});

const MODEL: SessionPlanModel =
{
	content: "# Tea plan\n\nBrew one cup of tea.\n\n```\nboil()\n```\n\nPour it.",
	todos: [],
	editsPlanFile: false,
};

function mountPane(
	model: SessionPlanModel,
	commentsEnabled = true,
):
{
	pane: HTMLElement;
	rerender: (next: SessionPlanModel) => void;
}
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
				},
			},
		},
	);
	const ui = (shown: SessionPlanModel) => (
		<QueryClientProvider client={queryClient}>
			<SessionPlanPane
				sessionId={SESSION}
				planFilename={undefined}
				model={shown}
				commentsEnabled={commentsEnabled}
			/>
		</QueryClientProvider>
	);
	const {rerender} = render(ui(model));
	return {
		pane: screen.getByTestId("session-plan-pane"),
		rerender: (next) =>
		{
			rerender(ui(next));
		},
	};
}

function renderPane(commentsEnabled = true): HTMLElement
{
	return mountPane(MODEL, commentsEnabled).pane;
}

function textOf(root: HTMLElement, text: string): Text
{
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
	{
		if (node.textContent?.includes(text) === true && node instanceof Text) return node;
	}
	throw new Error(`no text node with ${text}`);
}

/** Drag-select from `from` in `node` to `to` in `endNode` (default `node`): mousedown inside, the selection moves, then mouseup. */
function dragSelect(node: Text, from: number, to: number, detail = 1, endNode: Text = node)
{
	fireEvent.mouseDown(node.parentElement as Element);
	const range = document.createRange();
	range.setStart(node, from);
	range.setEnd(endNode, to);
	const selection = document.getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
	act(() =>
	{
		document.dispatchEvent(new Event("selectionchange"));
	});
	fireEvent.mouseUp(
		node.parentElement as Element,
		{
			detail,
		},
	);
}

function dialog(): HTMLElement | null
{
	return document.querySelector('[role="dialog"][aria-label="Comment on selection"]');
}

describe("plan selection comment popover", () =>
{
	it("opens upstream's popover under a mouse selection with the textarea focused and Save disabled", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);

		const popover = dialog();
		const textarea = screen.getByRole(
			"textbox",
			{
				name: "Plan comment",
			},
		);
		expect(
			{
				className: popover?.className,
				surface: popover?.getAttribute("data-surface"),
				parent: popover?.parentElement === document.body,
				focused: document.activeElement === textarea,
				placeholder: textarea.getAttribute("placeholder"),
				saveDisabled: screen.getByRole<HTMLButtonElement>(
					"button",
					{
						name: "Save comment",
					},
				).disabled,
				windowSelectionCleared: document.getSelection()?.rangeCount,
			},
		).toStrictEqual(
			{
				className:
					"fixed left-0 top-0 isolate z-[90] w-[320px] break-words draggable-none rounded-r7 bg-surface-3 text-body text-primary outline-none shadow-[0_0_0_1px_rgb(11_11_11/0.1),0_8px_24px_rgb(0_0_0/0.12),0_2px_6px_rgb(0_0_0/0.08)] dark:shadow-[0_0_0_1px_var(--color-border),0_8px_24px_rgb(0_0_0/0.12),0_2px_6px_rgb(0_0_0/0.08)] forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText] [will-change:transform]",
				surface: "popover",
				parent: true,
				focused: true,
				placeholder: "Add a comment",
				saveDisabled: true,
				windowSelectionCleared: 0,
			},
		);
	});

	it("saves the comment with the selection's flattened offsets", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 5, 8);
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: " Two cups ",
				},
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Save comment",
				},
			),
		);

		expect(
			{
				comments: getPlanComments(SESSION).map(({id: _id, ...comment}) => comment),
				open: dialog(),
			},
		).toStrictEqual(
			{
				// "Tea plan" and the newline after its heading (9) precede the paragraph in the flattened text.
				comments: [
					{
						selectedText: "one",
						startOffset: 14,
						endOffset: 17,
						comment: "Two cups",
					},
				],
				open: null,
			},
		);
	});

	it("opens nothing for a selection inside a code block", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "boil()"), 0, 4);

		expect(dialog()).toBeNull();
	});

	it("opens nothing for a selection overlapping an existing comment", () =>
	{
		addPlanComment(
			SESSION,
			{
				selectedText: "cup",
				startOffset: 18,
				endOffset: 21,
				comment: "x",
			},
		);
		const pane = renderPane();
		// The comment's mark splits the paragraph into "Brew one ", "cup" and " of tea.".
		dragSelect(textOf(pane, "Brew one"), 5, 2, 1, textOf(pane, "cup"));
		const overlapping = dialog();
		dragSelect(textOf(pane, "Brew one"), 0, 9);

		expect(
			{
				overlapping,
				adjacent: dialog() !== null,
			},
		).toStrictEqual(
			{
				overlapping: null,
				adjacent: true,
			},
		);
	});

	it("opens nothing when comments are disabled", () =>
	{
		const pane = renderPane(false);
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);

		expect(dialog()).toBeNull();
	});

	it("waits 250ms after a double click before opening", () =>
	{
		vi.useFakeTimers();
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4, 2);
		const before = dialog();
		act(() =>
		{
			vi.advanceTimersByTime(250);
		});

		expect(
			{
				before,
				after: dialog() !== null,
			},
		).toStrictEqual(
			{
				before: null,
				after: true,
			},
		);
	});

	it("keeps a dirty popover open on an outside press and closes a blank one", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: "draft",
				},
			},
		);
		fireEvent.pointerDown(document.body);
		const dirtyOpen = dialog() !== null;
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: "  ",
				},
			},
		);
		fireEvent.pointerDown(document.body);

		expect(
			{
				dirtyOpen,
				blankOpen: dialog() !== null,
			},
		).toStrictEqual(
			{
				dirtyOpen: true,
				blankOpen: false,
			},
		);
	});

	it("closes on Escape without saving", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);
		fireEvent.keyDown(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				key: "Escape",
			},
		);

		expect(
			{
				open: dialog(),
				comments: getPlanComments(SESSION),
			},
		).toStrictEqual(
			{
				open: null,
				comments: [],
			},
		);
	});

	it("does not reopen over a dirty popover on a new selection", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: "draft",
				},
			},
		);
		dragSelect(textOf(pane, "Pour it"), 0, 4);

		expect(
			screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Plan comment",
				},
			).value,
		).toBe("draft");
	});

	it("gives Save aria-keyshortcuts=Enter only while the draft is non-blank", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);
		const saveAttr = () =>
			screen
				.getByRole(
					"button",
					{
						name: "Save comment",
					},
				)
				.getAttribute("aria-keyshortcuts");
		const fresh = saveAttr();
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: "x",
				},
			},
		);
		const typed = saveAttr();
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: "",
				},
			},
		);

		expect(
			{
				fresh,
				typed,
				cleared: saveAttr(),
			},
		).toStrictEqual(
			{
				fresh: null,
				typed: "Enter",
				cleared: null,
			},
		);
	});

	it("gives an edit popover's Save aria-keyshortcuts=Enter from the start", () =>
	{
		addPlanComment(
			SESSION,
			{
				selectedText: "cup",
				startOffset: 18,
				endOffset: 21,
				comment: "Use two cups",
			},
		);
		const pane = renderPane();
		const mark = pane.querySelector('mark [role="button"]');
		if (mark === null) throw new Error("no mark");
		fireEvent.click(mark);

		expect(
			screen
				.getByRole(
					"button",
					{
						name: "Save comment",
					},
				)
				.getAttribute("aria-keyshortcuts"),
		).toBe("Enter");
	});

	it("opens on a drag that starts in the pane outside the plan text", () =>
	{
		const pane = renderPane();
		const hint = pane.querySelector("[data-plan-hint]");
		if (hint === null) throw new Error("no hint");
		const node = textOf(pane, "Brew one cup");
		fireEvent.mouseDown(hint);
		const range = document.createRange();
		range.setStart(node, 0);
		range.setEnd(node, 4);
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		act(() =>
		{
			document.dispatchEvent(new Event("selectionchange"));
		});
		fireEvent.mouseUp(node.parentElement as Element);

		expect(dialog() !== null).toBe(true);
	});

	it("does not replace a popover whose draft is only whitespace on a new selection", () =>
	{
		const pane = renderPane();
		dragSelect(textOf(pane, "Brew one cup"), 0, 4);
		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Plan comment",
				},
			),
			{
				target:
				{
					value: "  ",
				},
			},
		);
		dragSelect(textOf(pane, "Pour it"), 0, 4);

		expect(
			screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Plan comment",
				},
			).value,
		).toBe("  ");
	});

	describe("when the plan is rewritten under an open popover", () =>
	{
		const CUPS = "Brew one cup.\n\nBrew two cups.";
		let highlights = new Map<string, Set<AbstractRange>>();

		beforeEach(() =>
		{
			highlights = new Map();
			vi.stubGlobal(
				"Highlight",
				class extends Set<AbstractRange>
				{
					constructor(...ranges: AbstractRange[])
					{
						super(ranges);
					}
				},
			);
			Object.defineProperty(
				CSS,
				"highlights",
				{
					configurable: true,
					value: highlights,
				},
			);
			vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
			{
				callback(0);
				return 0;
			});
			vi.stubGlobal("innerWidth", 1200);
			vi.stubGlobal("innerHeight", 800);
			vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1200, 800));
			Object.defineProperty(
				Range.prototype,
				"getClientRects",
				{
					configurable: true,
					value: () => [new DOMRect(300, 400, 200, 20)],
				},
			);
		});

		afterEach(() =>
		{
			cleanup();
			vi.unstubAllGlobals();
			vi.restoreAllMocks();
			Reflect.deleteProperty(CSS, "highlights");
			Reflect.deleteProperty(Range.prototype, "getClientRects");
		});

		function planOf(content: string): SessionPlanModel
		{
			return {
				...MODEL,
				content,
			};
		}

		function draftBox(): HTMLTextAreaElement
		{
			return screen.getByRole<HTMLTextAreaElement>(
				"textbox",
				{
					name: "Plan comment",
				},
			);
		}

		function state()
		{
			return {
				highlighted: Array.from(highlights.get("plan-selection") ?? [], (range) => (
				{
					text: range instanceof Range ? range.toString() : null,
					paragraph: range.startContainer.parentElement?.closest("p")?.textContent,
				})),
				style: dialog()?.getAttribute("style"),
				draft: draftBox().value,
			};
		}

		const BESIDE_TEXT = "transform: translate(400px, 428px) translateX(-50%);";
		const CENTRED = "transform: translate(600px, 428px) translateX(-50%);";

		it.each([
			{
				change: "a paragraph added at the end",
				content: `${CUPS}\n\nPour it.`,
				highlighted: [
					{
						text: "Brew",
						paragraph: "Brew two cups.",
					},
				],
				style: BESIDE_TEXT,
			},
			{
				change: "a paragraph added at the start",
				content: `Warm the pot.\n\n${CUPS}`,
				highlighted: [
					{
						text: "Brew",
						paragraph: "Brew one cup.",
					},
				],
				style: BESIDE_TEXT,
			},
			{
				change: "the text gone",
				content: "Pour it.",
				highlighted: [
					{
						text: "",
						paragraph: undefined,
					},
				],
				style: CENTRED,
			},
		])("keeps the draft on a new comment with $change", ({content, highlighted, style}) =>
		{
			const {pane, rerender} = mountPane(planOf(CUPS));
			dragSelect(textOf(pane, "Brew two"), 0, 4);
			fireEvent.change(
				draftBox(),
				{
					target:
					{
						value: "draft",
					},
				},
			);
			rerender(planOf(content));
			fireEvent.scroll(window);

			expect(state()).toStrictEqual(
				{
					highlighted,
					style,
					draft: "draft",
				},
			);
		});

		it("keeps an edited comment beside its own text, unpainted", () =>
		{
			// "Brew one cup." and the newline between the paragraphs precede it.
			addPlanComment(
				SESSION,
				{
					selectedText: "Brew",
					startOffset: 14,
					endOffset: 18,
					comment: "Use the big pot",
				},
			);
			const {pane, rerender} = mountPane(planOf(CUPS));
			const mark = pane.querySelector('mark [role="button"]');
			if (mark === null) throw new Error("no mark");
			fireEvent.click(mark);
			const measured: (string | null | undefined)[] = [];
			Object.defineProperty(
				Range.prototype,
				"getClientRects",
				{
					configurable: true,
					value(this: Range)
					{
						measured.push(this.startContainer.parentElement?.closest("p")?.textContent);
						return [new DOMRect(300, 400, 200, 20)];
					},
				},
			);
			rerender(planOf(`${CUPS}\n\nPour it.`));
			fireEvent.scroll(window);

			expect(
				{
					...state(),
					measuredBeside: [...new Set(measured)],
				},
			).toStrictEqual(
				{
					highlighted: [],
					style: BESIDE_TEXT,
					draft: "Use the big pot",
					measuredBeside: ["Brew two cups."],
				},
			);
		});
	});
});
