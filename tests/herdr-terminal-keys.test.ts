import type {Terminal} from "ghostty-web";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {installTerminalInput} from "../src/components/terminal-input";
import {terminalHandlesKey} from "../src/lib/herdr/terminal-keys";

interface KeyInit
{
	key: string;
	code: string;
	ctrlKey?: boolean;
	metaKey?: boolean;
	altKey?: boolean;
	shiftKey?: boolean;
}

function keyEvent(init: KeyInit)
{
	return {
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		shiftKey: false,
		getModifierState: () => false,
		...init,
	};
}

afterEach(() =>
{
	vi.restoreAllMocks();
});

/** Sends one keydown through an installed terminal key handler that can open the find bar, and step it while `barOpen`. */
function pressWithFind(
	userAgent: string,
	type: "normal" | "alternate",
	init: KeyInit &
	{
		repeat?: boolean;
	},
	barOpen = false,
)
{
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
	const handlers: Array<(event: KeyboardEvent) => boolean> = [];
	const calls: string[] = [];
	installTerminalInput(
		{
			options: {},
			buffer:
			{
				active:
				{
					type,
				},
			},
			hasSelection: () => false,
			attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => handlers.push(handler),
		} as unknown as Terminal,
		{
			copy: () => undefined,
			attach: () => undefined,
		},
		() => false,
		undefined,
		{
			open: () => calls.push("find"),
			step: (mode) =>
			{
				if (barOpen) calls.push(mode);
				return barOpen;
			},
		},
	);
	const claimed = handlers[0]?.(
		{
			repeat: false,
			preventDefault: () => calls.push("preventDefault"),
			...keyEvent(init),
		} as unknown as KeyboardEvent,
	);
	return {
		claimed,
		calls,
	};
}

describe("terminal key passthrough", () =>
{
	it("opens find on ⌘F on a Mac, even on the alternate screen, and on Ctrl+F elsewhere only on the normal one", () =>
	{
		const command =
		{
			key: "f",
			code: "KeyF",
			metaKey: true,
		};
		const control =
		{
			key: "f",
			code: "KeyF",
			ctrlKey: true,
		};
		const opened =
		{
			claimed: true,
			calls: ["preventDefault", "find"],
		};
		const passed =
		{
			claimed: false,
			calls: [],
		};
		expect(
			{
				mac: pressWithFind("Macintosh", "normal", command),
				macRepeat: pressWithFind(
					"Macintosh",
					"normal",
					{
						...command,
						repeat: true,
					},
				),
				macAlternate: pressWithFind("Macintosh", "alternate", command),
				macControl: pressWithFind("Macintosh", "normal", control),
				linux: pressWithFind("Linux", "normal", control),
				linuxAlternate: pressWithFind("Linux", "alternate", control),
			},
		).toStrictEqual(
			{
				mac: opened,
				macRepeat:
				{
					claimed: true,
					calls: ["preventDefault"],
				},
				macAlternate: opened,
				macControl: passed,
				linux: opened,
				linuxAlternate: passed,
			},
		);
	});

	it("steps an open find bar on ⌘G and ⇧⌘G on a Mac, and on Ctrl+G and F3 elsewhere only on the normal screen", () =>
	{
		const g =
		{
			key: "g",
			code: "KeyG",
		};
		const f3 =
		{
			key: "F3",
			code: "F3",
		};
		const pressed = (userAgent: string, type: "normal" | "alternate", init: KeyInit, barOpen = true) =>
			[false, true].map((shiftKey) =>
				pressWithFind(
					userAgent,
					type,
					{
						...init,
						shiftKey,
					},
					barOpen,
				),
			);
		const command =
		{
			...g,
			metaKey: true,
		};
		const control =
		{
			...g,
			ctrlKey: true,
		};
		const stepped = ["next", "previous"].map((mode) => (
		{
			claimed: true,
			calls: [mode, "preventDefault"],
		}));
		const passed = [false, true].map(() => (
		{
			claimed: false,
			calls: [],
		}));
		expect(
			{
				mac: pressed("Macintosh", "normal", command),
				macAlternate: pressed("Macintosh", "alternate", command),
				macF3: pressed("Macintosh", "normal", f3),
				macClosed: pressed("Macintosh", "normal", command, false),
				linux: pressed("Linux", "normal", control),
				linuxF3: pressed("Linux", "normal", f3),
				linuxAlternate: pressed("Linux", "alternate", control),
				linuxClosed: pressed("Linux", "normal", f3, false),
			},
		).toStrictEqual(
			{
				mac: stepped,
				macAlternate: stepped,
				macF3: passed,
				macClosed: passed,
				linux: stepped,
				linuxF3: stepped,
				linuxAlternate: passed,
				linuxClosed: passed,
			},
		);
	});

	it.each([
		[
			"⌃`",
			{
				key: "`",
				code: "Backquote",
				ctrlKey: true,
			},
			false,
		],
		[
			"⌃Q",
			{
				key: "q",
				code: "KeyQ",
				ctrlKey: true,
			},
			false,
		],
		[
			"⌘K",
			{
				key: "k",
				code: "KeyK",
				metaKey: true,
			},
			false,
		],
		[
			"⌘/",
			{
				key: "/",
				code: "Slash",
				metaKey: true,
			},
			false,
		],
		[
			"plain q",
			{
				key: "q",
				code: "KeyQ",
			},
			true,
		],
		[
			"⌃C",
			{
				key: "c",
				code: "KeyC",
				ctrlKey: true,
			},
			true,
		],
		[
			"⌃K",
			{
				key: "k",
				code: "KeyK",
				ctrlKey: true,
			},
			true,
		],
		[
			"⌃⇧Q",
			{
				key: "Q",
				code: "KeyQ",
				ctrlKey: true,
				shiftKey: true,
			},
			true,
		],
		[
			"⌘⇧K",
			{
				key: "K",
				code: "KeyK",
				metaKey: true,
				shiftKey: true,
			},
			true,
		],
		[
			"Enter",
			{
				key: "Enter",
				code: "Enter",
			},
			true,
		],
	] satisfies Array<[string, KeyInit, boolean]>)("%s → terminal handles: %s", (_, init, handled) =>
	{
		expect(
			terminalHandlesKey(
				keyEvent(init),
				{
					isMac: true,
				},
			),
		).toBe(handled);
	});

	it("leaves the herdr terminal keys to the app on each platform, and their other-platform chords to the TUI", () =>
	{
		const chords: Array<[string, KeyInit]> = [
			[
				"split right",
				{
					key: "d",
					code: "KeyD",
					altKey: true,
				},
			],
			[
				"split down",
				{
					key: "D",
					code: "KeyD",
					altKey: true,
					shiftKey: true,
				},
			],
			[
				"close pane",
				{
					key: "\\",
					code: "Backslash",
					altKey: true,
				},
			],
			[
				"rename tab",
				{
					key: "e",
					code: "KeyE",
					altKey: true,
				},
			],
			[
				"next pane",
				{
					key: "]",
					code: "BracketRight",
					altKey: true,
				},
			],
			[
				"previous pane",
				{
					key: "[",
					code: "BracketLeft",
					altKey: true,
				},
			],
		];
		const handled = (isMac: boolean, modifier: "metaKey" | "ctrlKey") =>
			Object.fromEntries(
				chords.map(([name, init]) => [
					name,
					terminalHandlesKey(
						keyEvent(
							{
								...init,
								[modifier]: true,
							},
						),
						{
							isMac,
						},
					),
				]),
			);
		expect(
			{
				mac: handled(true, "metaKey"),
				nonMac: handled(false, "ctrlKey"),
				macCtrl: handled(true, "ctrlKey"),
			},
		).toStrictEqual(
			{
				mac: Object.fromEntries(chords.map(([name]) => [name, false])),
				nonMac: Object.fromEntries(chords.map(([name]) => [name, false])),
				macCtrl: Object.fromEntries(chords.map(([name]) => [name, true])),
			},
		);
	});

	it("lets upstream's terminal tab keys out: New always, Next and Previous only on mac with more than one tab", () =>
	{
		const chords: Array<[string, KeyInit]> = [
			[
				"⌃⇧`",
				{
					key: "~",
					code: "Backquote",
					ctrlKey: true,
					shiftKey: true,
				},
			],
			[
				"⌃⇧]",
				{
					key: "}",
					code: "BracketRight",
					ctrlKey: true,
					shiftKey: true,
				},
			],
			[
				"⌃⇧[",
				{
					key: "{",
					code: "BracketLeft",
					ctrlKey: true,
					shiftKey: true,
				},
			],
			[
				"⌃⇧Q",
				{
					key: "Q",
					code: "KeyQ",
					ctrlKey: true,
					shiftKey: true,
				},
			],
			[
				"⌥⌃`",
				{
					key: "`",
					code: "Backquote",
					ctrlKey: true,
					altKey: true,
				},
			],
		];
		const handled = (isMac: boolean, multipleTabs: boolean) =>
			Object.fromEntries(
				chords.map(([name, init]) => [
					name,
					terminalHandlesKey(
						keyEvent(init),
						{
							isMac,
							multipleTabs,
						},
					),
				]),
			);
		expect(
			{
				macOneTab: handled(true, false),
				macTabs: handled(true, true),
				linuxTabs: handled(false, true),
			},
		).toStrictEqual(
			{
				macOneTab:
				{
					"⌃⇧`": false,
					"⌃⇧]": true,
					"⌃⇧[": true,
					"⌃⇧Q": true,
					"⌥⌃`": true,
				},
				macTabs:
				{
					"⌃⇧`": false,
					"⌃⇧]": false,
					"⌃⇧[": false,
					"⌃⇧Q": true,
					"⌥⌃`": true,
				},
				linuxTabs:
				{
					"⌃⇧`": false,
					"⌃⇧]": true,
					"⌃⇧[": true,
					"⌃⇧Q": true,
					"⌥⌃`": true,
				},
			},
		);
	});
});
