// @vitest-environment jsdom

import {act, cleanup, render, screen} from "@testing-library/react";
import type {Terminal} from "ghostty-web";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {Composer} from "../src/components/composer";
import {installCopyOnSelect, installTerminalInput} from "../src/components/terminal-input";
import {formatContextAttachment, takeContextChips} from "../src/lib/context-attach";
import
{
	attachTerminalSelection,
	handleTerminalSelectionKey,
	openLinkPrompt,
	type LinkOpener,
	openTerminalLink,
	TERMINAL_ATTACHED_MESSAGE,
	trimTerminalSelection,
} from "../src/lib/terminal-selection";
import {setTerminalCopyOnSelect} from "../src/lib/terminal-prefs";
import {installLocalStorage} from "./fake-storage";

beforeEach(() =>
{
	installLocalStorage();
});

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
});

function key(
	code: string,
	modifiers:
	{
		metaKey?: boolean;
		ctrlKey?: boolean;
		shiftKey?: boolean;
		altKey?: boolean;
	},
)
{
	return {
		code,
		metaKey: modifiers.metaKey ?? false,
		ctrlKey: modifiers.ctrlKey ?? false,
		shiftKey: modifiers.shiftKey ?? false,
		altKey: modifiers.altKey ?? false,
	};
}

function selecting(text: string)
{
	return {
		hasSelection: () => text !== "",
		getSelection: () => text,
	};
}

describe("trimTerminalSelection", () =>
{
	it("drops the cell padding after each line and blank edge lines", () =>
	{
		expect(trimTerminalSelection("\n  $ ls   \nalice.ts    bob.ts   \n\n   \n")).toBe("  $ ls\nalice.ts    bob.ts");
	});

	it("is empty for whitespace alone", () =>
	{
		expect(trimTerminalSelection("   \n  \n")).toBe("");
	});
});

describe("handleTerminalSelectionKey", () =>
{
	function run(event: ReturnType<typeof key>, text: string)
	{
		const copied: string[] = [];
		const attached: string[] = [];
		const handled = handleTerminalSelectionKey(
			event,
			selecting(text),
			{
				copy: (value) => copied.push(value),
				attach: (value) => attached.push(value),
			},
		);
		return {
			handled,
			copied,
			attached,
		};
	}

	it("copies the trimmed selection on ⌘C and ⌃⇧C", () =>
	{
		expect([
			run(
				key(
					"KeyC",
					{
						metaKey: true,
					},
				),
				"alice   \n",
			),
			run(
				key(
					"KeyC",
					{
						ctrlKey: true,
						shiftKey: true,
					},
				),
				"bob  ",
			),
		]).toStrictEqual([
			{
				handled: true,
				copied: ["alice"],
				attached: [],
			},
			{
				handled: true,
				copied: ["bob"],
				attached: [],
			},
		]);
	});

	it("attaches the trimmed selection on ⇧⌘L", () =>
	{
		expect(
			run(
				key(
					"KeyL",
					{
						metaKey: true,
						shiftKey: true,
					},
				),
				"  carol  \n",
			),
		).toStrictEqual(
			{
				handled: true,
				copied: [],
				attached: ["  carol"],
			},
		);
	});

	it("leaves the keys to the terminal without a selection or with other chords", () =>
	{
		expect([
			run(
				key(
					"KeyC",
					{
						metaKey: true,
					},
				),
				"",
			),
			run(
				key(
					"KeyL",
					{
						metaKey: true,
						shiftKey: true,
					},
				),
				"  \n ",
			),
			run(
				key(
					"KeyC",
					{
						ctrlKey: true,
					},
				),
				"alice",
			),
			run(
				key(
					"KeyL",
					{
						metaKey: true,
					},
				),
				"alice",
			),
		]).toStrictEqual([
			{
				handled: false,
				copied: [],
				attached: [],
			},
			{
				handled: false,
				copied: [],
				attached: [],
			},
			{
				handled: false,
				copied: [],
				attached: [],
			},
			{
				handled: false,
				copied: [],
				attached: [],
			},
		]);
	});
});

describe("installCopyOnSelect", () =>
{
	it("copies a plain left drag's trimmed selection while the pref is on, and nothing else", () =>
	{
		const element = document.createElement("div");
		document.body.append(element);
		const listeners = new Set<() => void>();
		const selectionChanged = () =>
		{
			for (const listener of listeners) listener();
		};
		// Ghostty reports a finished drag from its own mouseup listener on the document.
		document.addEventListener("mouseup", selectionChanged);
		let selection = "";
		const options =
		{
			copyOnSelect: true,
		};
		const copied: string[] = [];
		const subscription = installCopyOnSelect(
			{
				options,
				hasSelection: () => selection !== "",
				getSelection: () => selection,
				onSelectionChange: (listener: () => void) =>
				{
					listeners.add(listener);
					return {
						dispose: () => listeners.delete(listener),
					};
				},
			},
			element,
			(text) => copied.push(text),
		);
		const mouse = (target: EventTarget, type: string, init: MouseEventInit = {}) =>
			target.dispatchEvent(
				new MouseEvent(
					type,
					{
						bubbles: true,
						...init,
					},
				),
			);
		const drag = (text: string, init: MouseEventInit = {}) =>
		{
			copied.length = 0;
			selection = text;
			mouse(element, "mousedown", init);
			mouse(document.body, "mouseup", init);
			return [...copied];
		};

		const off = drag("alice  \n\n");
		setTerminalCopyOnSelect(true);
		const on = drag("alice  \n\n");
		const blank = drag("   ");
		const none = drag("");
		const rightButton = drag(
			"alice",
			{
				button: 2,
			},
		);
		const controlClick = drag(
			"alice",
			{
				ctrlKey: true,
			},
		);
		// Select all, or a selection made by code, changes it with no mouse release under way.
		selection = "alice";
		selectionChanged();
		const programmatic = [...copied];
		mouse(document.body, "mouseup");
		const releasedElsewhere = [...copied];
		mouse(element, "mousedown");
		mouse(
			element,
			"mousedown",
			{
				button: 2,
			},
		);
		mouse(document.body, "mouseup");
		const interrupted = [...copied];
		setTerminalCopyOnSelect(false);
		const offAgain = drag("alice");
		setTerminalCopyOnSelect(true);
		mouse(element, "mousedown");
		subscription.dispose();
		mouse(document.body, "mouseup");
		const disposed = drag("alice");

		document.removeEventListener("mouseup", selectionChanged);
		element.remove();
		expect(
			{
				options,
				off,
				on,
				blank,
				none,
				rightButton,
				controlClick,
				programmatic,
				releasedElsewhere,
				interrupted,
				offAgain,
				disposed,
				listeners: listeners.size,
			},
		).toStrictEqual(
			{
				options:
				{
					copyOnSelect: false,
				},
				off: [],
				on: ["alice"],
				blank: [],
				none: [],
				rightButton: [],
				controlClick: [],
				programmatic: [],
				releasedElsewhere: [],
				interrupted: [],
				offAgain: [],
				disposed: [],
				listeners: 0,
			},
		);
	});
});

describe("attachTerminalSelection", () =>
{
	it("adds the selection to the session's composer as a terminal output chip", () =>
	{
		render(
			<Composer
				variant="session"
				draftKey="alice-session"
				onSend={() =>
				{
				}}
			/>,
		);
		const textarea = screen.getByRole<HTMLTextAreaElement>(
			"textbox",
			{
				name: "Prompt",
			},
		);

		let delivered = false;
		act(() =>
		{
			delivered = attachTerminalSelection("alice-session", "$ echo ```\n```");
		});
		const otherSession = attachTerminalSelection("bob-session", "bob");

		const chips = takeContextChips("alice-session").map((chip) => (
		{
			kind: chip.kind,
			text: chip.text,
			sent: formatContextAttachment(chip),
		}));

		expect(
			{
				delivered,
				otherSession,
				value: textarea.value,
				chips,
				message: TERMINAL_ATTACHED_MESSAGE,
			},
		).toStrictEqual(
			{
				delivered: true,
				otherSession: false,
				value: "",
				chips: [
					{
						kind: "terminal",
						text: "$ echo ```\n```",
						sent: "````\n$ echo ```\n```\n````",
					},
				],
				message: "Terminal output attached to chat",
			},
		);
	});
});

describe("terminal links", () =>
{
	it("asks before opening an http(s) link", () =>
	{
		const confirm = vi.fn<LinkOpener["confirm"]>(() => true);
		const open = vi.fn<LinkOpener["open"]>();
		const opened = openTerminalLink(
			"https://example.com/alice?q=1",
			{
				confirm,
				open,
			},
		);

		expect(
			{
				opened,
				prompts: confirm.mock.calls,
				opens: open.mock.calls,
			},
		).toStrictEqual(
			{
				opened: true,
				prompts: [["Open link?\n\nHost: example.com\nhttps://example.com/alice?q=1"]],
				opens: [["https://example.com/alice?q=1"]],
			},
		);
	});

	it("does not open a link the user declines", () =>
	{
		const open = vi.fn<LinkOpener["open"]>();
		const opened = openTerminalLink(
			"http://bob.test/",
			{
				confirm: () => false,
				open,
			},
		);
		expect(
			{
				opened,
				opens: open.mock.calls,
			},
		).toStrictEqual(
			{
				opened: false,
				opens: [],
			},
		);
	});

	it("ignores non-http links without asking", () =>
	{
		const confirm = vi.fn<LinkOpener["confirm"]>(() => true);
		const open = vi.fn<LinkOpener["open"]>();
		const results = ["file:///etc/passwd", "javascript:alert(1)", "mailto:alice@example.com", "not a url"].map(
			(href) =>
				openTerminalLink(
					href,
					{
						confirm,
						open,
					},
				),
		);

		expect(
			{
				results,
				prompts: confirm.mock.calls,
				opens: open.mock.calls,
			},
		).toStrictEqual(
			{
				results: [false, false, false, false],
				prompts: [],
				opens: [],
			},
		);
	});

	it("formats the confirm with the host", () =>
	{
		expect(openLinkPrompt(new URL("http://localhost:7526/session/alice"))).toBe(
			"Open link?\n\nHost: localhost:7526\nhttp://localhost:7526/session/alice",
		);
	});

	it("hands ghostty-web's links to the confirm instead of opening them directly", () =>
	{
		const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		const options:
		{
			onLinkActivate?: (url: string, event: MouseEvent) => void;
		} = {};
		installTerminalInput(
			{
				options,
				attachCustomKeyEventHandler: () => undefined,
			} as unknown as Terminal,
			{
				copy: () => undefined,
				attach: () => undefined,
			},
		);
		options.onLinkActivate?.("https://example.com/carol", new MouseEvent("click"));
		options.onLinkActivate?.("https://example.com/dave", new MouseEvent("click"));
		expect(
			{
				prompts: confirm.mock.calls,
				opens: open.mock.calls,
			},
		).toStrictEqual(
			{
				prompts: [
					["Open link?\n\nHost: example.com\nhttps://example.com/carol"],
					["Open link?\n\nHost: example.com\nhttps://example.com/dave"],
				],
				opens: [["https://example.com/dave", "_blank", "noopener,noreferrer"]],
			},
		);
	});
});
