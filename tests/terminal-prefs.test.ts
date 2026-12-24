// @vitest-environment jsdom

import {createElement} from "react";
import {renderToString} from "react-dom/server";
import {beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	applyTerminalCursorPrefs,
	followTerminalCursorPrefs,
	readTerminalPrefs,
	setTerminalCopyOnSelect,
	setTerminalCursorBlink,
	setTerminalCursorStyle,
	setTerminalScrollback,
	subscribeTerminalPrefs,
	useTerminalPrefs,
} from "../src/lib/terminal-prefs";
import {installLocalStorage} from "./fake-storage";

const DEFAULTS =
{
	cursorStyle: "block",
	cursorBlink: true,
	copyOnSelect: false,
	scrollback: 10_000,
};

const CHOSEN =
{
	cursorStyle: "bar",
	cursorBlink: false,
	copyOnSelect: true,
	scrollback: 5000,
};

let storage: ReturnType<typeof installLocalStorage>;

function store(cursorStyle: string, cursorBlink: string, copyOnSelect: string, scrollback: string): void
{
	storage.setItem("epitaxy-terminal-cursor-style", cursorStyle);
	storage.setItem("epitaxy-terminal-cursor-blink", cursorBlink);
	storage.setItem("epitaxy-terminal-copy-on-select", copyOnSelect);
	storage.setItem("epitaxy-terminal-scrollback", scrollback);
}

function Probe()
{
	return createElement("span", null, JSON.stringify(useTerminalPrefs()));
}

describe("terminal prefs", () =>
{
	beforeEach(() =>
	{
		storage = installLocalStorage();
	});

	it("reads upstream's keys, with its defaults for absent, unknown and unparsable values", () =>
	{
		expect(readTerminalPrefs()).toStrictEqual(DEFAULTS);
		store(`"bar"`, "false", "true", "5000");
		expect(readTerminalPrefs()).toStrictEqual(CHOSEN);
		// useSyncExternalStore needs the same object back while storage is unchanged.
		expect(readTerminalPrefs()).toBe(readTerminalPrefs());
		store(`"beam"`, `"yes"`, `"maybe"`, "2000");
		expect(readTerminalPrefs()).toStrictEqual(DEFAULTS);
		store("{", "{", "{", "{");
		expect(readTerminalPrefs()).toStrictEqual(DEFAULTS);
	});

	it("writes each pref as JSON and tells subscribers once per write", () =>
	{
		const listener = vi.fn<() => void>();
		const unsubscribe = subscribeTerminalPrefs(listener);
		setTerminalScrollback(1000);
		expect(listener).toHaveBeenCalledTimes(1);
		setTerminalCursorStyle("underline");
		setTerminalCursorBlink(false);
		setTerminalCopyOnSelect(true);
		expect(listener).toHaveBeenCalledTimes(4);
		expect(storage.values).toStrictEqual(
			new Map([
				["epitaxy-terminal-scrollback", "1000"],
				["epitaxy-terminal-cursor-style", `"underline"`],
				["epitaxy-terminal-cursor-blink", "false"],
				["epitaxy-terminal-copy-on-select", "true"],
			]),
		);
		unsubscribe();
		setTerminalScrollback(5000);
		expect(listener).toHaveBeenCalledTimes(4);
	});

	it("follows a pref changed or cleared in another tab, ignoring other keys", () =>
	{
		const listener = vi.fn<() => void>();
		const unsubscribe = subscribeTerminalPrefs(listener);
		window.dispatchEvent(
			new StorageEvent(
				"storage",
				{
					key: "fake-other-key",
				},
			),
		);
		expect(listener).toHaveBeenCalledTimes(0);
		window.dispatchEvent(
			new StorageEvent(
				"storage",
				{
					key: "epitaxy-terminal-cursor-blink",
				},
			),
		);
		window.dispatchEvent(
			new StorageEvent(
				"storage",
				{
					key: null,
				},
			),
		);
		expect(listener).toHaveBeenCalledTimes(2);
		unsubscribe();
	});

	it("applies the style, and the blink unless reduced motion holds it off", () =>
	{
		const terminal =
		{
			options: {},
		};
		const prefs =
		{
			cursorStyle: "bar",
			cursorBlink: true,
			copyOnSelect: false,
			scrollback: 10_000,
		} as const;
		const blinking =
		{
			cursorStyle: "bar",
			cursorBlink: true,
		};
		applyTerminalCursorPrefs(terminal, prefs, false);
		expect(terminal.options).toStrictEqual(blinking);
		applyTerminalCursorPrefs(terminal, prefs, true);
		expect(terminal.options).toStrictEqual(
			{
				cursorStyle: "bar",
				cursorBlink: false,
			},
		);
		applyTerminalCursorPrefs(terminal, prefs, false);
		expect(terminal.options).toStrictEqual(blinking);
		applyTerminalCursorPrefs(
			terminal,
			{
				...prefs,
				scrollback: 1000,
			},
			false,
		);
		expect(terminal.options).toStrictEqual(blinking);
	});

	it("keeps a terminal's cursor on the prefs and the Motion setting until it is let go", async () =>
	{
		const terminal =
		{
			options: {},
		};
		let blinkAllowed = true;
		const cursor = followTerminalCursorPrefs(terminal, () => blinkAllowed);
		const seen: object[] = [];
		const record = () =>
		{
			seen.push(
				{
					...terminal.options,
				},
			);
		};
		setTerminalCursorStyle("underline");
		record();
		document.documentElement.setAttribute("data-reduce-motion", "true");
		await vi.waitFor(() =>
		{
			expect(terminal.options).toHaveProperty("cursorBlink", false);
		});
		record();
		document.documentElement.removeAttribute("data-reduce-motion");
		await vi.waitFor(() =>
		{
			expect(terminal.options).toHaveProperty("cursorBlink", true);
		});
		blinkAllowed = false;
		cursor.apply();
		record();
		cursor.dispose();
		setTerminalCursorStyle("bar");
		record();
		expect(seen).toStrictEqual([
			{
				cursorStyle: "underline",
				cursorBlink: true,
			},
			{
				cursorStyle: "underline",
				cursorBlink: false,
			},
			{
				cursorStyle: "underline",
				cursorBlink: false,
			},
			{
				cursorStyle: "underline",
				cursorBlink: false,
			},
		]);
	});

	it("renders the defaults on the server, whatever is stored", () =>
	{
		store(`"bar"`, "false", "true", "5000");
		expect(renderToString(createElement(Probe)).replaceAll("&quot;", `"`)).toBe(
			`<span>${JSON.stringify(DEFAULTS)}</span>`,
		);
	});
});
