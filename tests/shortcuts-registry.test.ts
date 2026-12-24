import {describe, expect, it} from "vite-plus/test";

import {bindingsFor} from "../src/lib/shortcuts/match";
import
{
	SHORTCUT_IDS,
	SHORTCUTS,
	type Binding,
	bindingToKeys,
	getShortcut,
	type ShortcutId,
} from "../src/lib/shortcuts/registry";

const BROWSER_RESERVED = new Set(["l", "t", "w", "n"]);
const DIGIT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

function chord(binding: Binding): string
{
	return bindingToKeys(binding);
}

describe("shortcut registry", () =>
{
	it("lists the 51 upstream web entries plus the page-scoped and Settings ⌘F searches, the desktop-only ⌥⌘F, the sidebar row's ⇧⌘⌫ and the six local herdr terminal keys", () =>
	{
		expect(SHORTCUT_IDS).toHaveLength(61);
	});

	it("binds the local herdr terminal keys as ⌥⌘ chords on mac and Ctrl+Alt elsewhere, in their own Terminals group", () =>
	{
		const ids = [
			"split_terminal_right",
			"split_terminal_down",
			"close_terminal_pane",
			"rename_terminal_tab",
			"next_terminal_pane",
			"prev_terminal_pane",
		] as const;
		expect(
			Object.fromEntries(
				ids.map((id) => [
					id,
					{
						description: SHORTCUTS[id].description,
						group: SHORTCUTS[id].group,
						enabled: SHORTCUTS[id].enabled,
						mac: bindingsFor(id, true).map(bindingToKeys),
						windows: bindingsFor(id, false, true).map(bindingToKeys),
						linux: bindingsFor(id, false, false).map(bindingToKeys),
					},
				]),
			),
		).toStrictEqual(
			{
				split_terminal_right:
				{
					description: "Split terminal right",
					group: "terminals",
					enabled: true,
					mac: ["cmd+alt+d"],
					windows: ["ctrl+alt+d"],
					linux: ["ctrl+alt+d"],
				},
				split_terminal_down:
				{
					description: "Split terminal down",
					group: "terminals",
					enabled: true,
					mac: ["cmd+alt+shift+d"],
					windows: ["ctrl+alt+shift+d"],
					linux: ["ctrl+alt+shift+d"],
				},
				close_terminal_pane:
				{
					description: "Close terminal pane",
					group: "terminals",
					enabled: true,
					mac: ["cmd+alt+\\"],
					windows: ["ctrl+alt+\\"],
					linux: ["ctrl+alt+\\"],
				},
				rename_terminal_tab:
				{
					description: "Rename terminal tab",
					group: "terminals",
					enabled: true,
					mac: ["cmd+alt+e"],
					windows: ["ctrl+alt+e"],
					linux: ["ctrl+alt+e"],
				},
				next_terminal_pane:
				{
					description: "Next pane in terminal tab",
					group: "terminals",
					enabled: true,
					mac: ["cmd+alt+]"],
					windows: ["ctrl+alt+]"],
					linux: ["ctrl+alt+]"],
				},
				prev_terminal_pane:
				{
					description: "Previous pane in terminal tab",
					group: "terminals",
					enabled: true,
					mac: ["cmd+alt+["],
					windows: ["ctrl+alt+["],
					linux: ["ctrl+alt+["],
				},
			},
		);
	});

	it("binds upstream's Settings ⌘F search, sharing the page ⌘F and kept out of the ⌘/ dialog", () =>
	{
		expect(
			{
				definition: getShortcut("settings_search"),
				mac: bindingsFor("settings_search", true).map(bindingToKeys),
				windows: bindingsFor("settings_search", false, true).map(bindingToKeys),
			},
		).toStrictEqual(
			{
				definition:
				{
					description: "Search settings",
					group: "general",
					bindings: [
						{
							key: "f",
							modifiers: ["cmd"],
							platform: "mac",
						},
						{
							key: "f",
							modifiers: ["ctrl"],
							platform: "non-mac",
						},
					],
					ownerSlug: "settings-search-popover",
					enabled: true,
					hiddenFromDialog: true,
					sharesBindingWith: "page_search",
				},
				mac: ["cmd+f"],
				windows: ["ctrl+f"],
			},
		);
	});

	it("binds upstream's desktop-only ⌥⌘F Toggle fast mode, kept out of the web ⌘/ dialog", () =>
	{
		expect(
			{
				definition: getShortcut("toggle_fast_mode"),
				mac: bindingsFor("toggle_fast_mode", true).map(bindingToKeys),
				windows: bindingsFor("toggle_fast_mode", false, true).map(bindingToKeys),
			},
		).toStrictEqual(
			{
				definition:
				{
					description: "Toggle fast mode",
					group: "composer",
					bindings: [
						{
							key: "f",
							code: "KeyF",
							modifiers: ["cmd", "alt"],
							platform: "mac",
						},
						{
							key: "f",
							code: "KeyF",
							modifiers: ["ctrl", "alt"],
							platform: "non-mac",
						},
					],
					ownerSlug: "fast-mode-toggle",
					enabled: true,
					hiddenFromDialog: true,
				},
				mac: ["cmd+alt+f"],
				windows: ["ctrl+alt+f"],
			},
		);
	});

	// Upstream binds Next/Previous terminal off mac only in the desktop app (⌃PgDn/⌃PgUp).
	const MAC_ONLY: ReadonlySet<ShortcutId> = new Set(["next_terminal", "prev_terminal"]);

	it.each(SHORTCUT_IDS.filter((id) => !MAC_ONLY.has(id)))("%s has mac and Windows bindings", (id) =>
	{
		expect(bindingsFor(id, true).length).toBeGreaterThan(0);
		expect(bindingsFor(id, false, true).length).toBeGreaterThan(0);
	});

	it("binds every entry on Linux except the environment pickers, which upstream skips on Linux web, and the mac-only terminal tab cycling", () =>
	{
		expect(SHORTCUT_IDS.filter((id) => bindingsFor(id, false, false).length === 0)).toStrictEqual([
			"select_environment",
			"new_environment",
			"next_terminal",
			"prev_terminal",
		]);
	});

	it("never binds browser-reserved ⌘L / ⌘T / ⌘W / ⌘N", () =>
	{
		const offenders = SHORTCUT_IDS.flatMap((id) =>
			SHORTCUTS[id].bindings
				.filter(
					(b) =>
						BROWSER_RESERVED.has(b.key) &&
						b.modifiers.length === 1 &&
						(b.modifiers[0] === "cmd" || (b.modifiers[0] === "ctrl" && b.platform !== "mac")),
				)
				.map((b) => `${id}: ${chord(b)}`),
		);
		expect(offenders).toEqual([]);
	});

	it("never gives two enabled entries the same binding on a platform, unless they declare sharesBindingWith", () =>
	{
		const sharesWith = (a: ShortcutId, b: ShortcutId) =>
			getShortcut(a).sharesBindingWith === b || getShortcut(b).sharesBindingWith === a;
		for (const isMac of [true, false])
		{
			const seen = new Map<string, ShortcutId>();
			const duplicates: string[] = [];
			for (const id of SHORTCUT_IDS.filter((i) => SHORTCUTS[i].enabled))
			{
				for (const b of bindingsFor(id, isMac))
				{
					const key = chord(b);
					const prior = seen.get(key);
					if (prior !== undefined && !sharesWith(prior, id)) duplicates.push(`${prior} and ${id}: ${key}`);
					seen.set(key, id);
				}
			}
			expect(duplicates).toEqual([]);
		}
	});

	it("lets only Find and Settings search share ⌘F with page search, Rewind share Esc with Stop, and Queue for later share ⌘⏎ with Send and stay", () =>
	{
		expect(
			SHORTCUT_IDS.flatMap((id) =>
			{
				const other = getShortcut(id).sharesBindingWith;
				return other === undefined ? [] : [[id, other]];
			}),
		).toStrictEqual([
			["find", "page_search"],
			["settings_search", "page_search"],
			["rewind_session", "stop_response"],
			["send_and_stay", "queue_for_later"],
		]);
	});

	it("registers upstream's Find rows: ⌘F, ⌘G and ⇧⌘G, with F3 / ⇧F3 beside Ctrl+G off mac", () =>
	{
		const ids = ["find", "find_next", "find_prev"] as const;
		expect(
			Object.fromEntries(
				ids.map((id) => [
					id,
					{
						description: SHORTCUTS[id].description,
						group: SHORTCUTS[id].group,
						mac: bindingsFor(id, true).map(bindingToKeys),
						windows: bindingsFor(id, false, true).map(bindingToKeys),
						linux: bindingsFor(id, false, false).map(bindingToKeys),
						dialogShowsAllBindings: getShortcut(id).dialogShowsAllBindings,
						afterTranscriptView: SHORTCUT_IDS.indexOf(id) - SHORTCUT_IDS.indexOf("transcript_view"),
					},
				]),
			),
		).toStrictEqual(
			{
				find:
				{
					description: "Find",
					group: "general",
					mac: ["cmd+f"],
					windows: ["ctrl+f"],
					linux: ["ctrl+f"],
					dialogShowsAllBindings: undefined,
					afterTranscriptView: 1,
				},
				find_next:
				{
					description: "Find next",
					group: "general",
					mac: ["cmd+g"],
					windows: ["ctrl+g", "f3"],
					linux: ["ctrl+g", "f3"],
					dialogShowsAllBindings: true,
					afterTranscriptView: 2,
				},
				find_prev:
				{
					description: "Find previous",
					group: "general",
					mac: ["cmd+shift+g"],
					windows: ["ctrl+shift+g", "shift+f3"],
					linux: ["ctrl+shift+g", "shift+f3"],
					dialogShowsAllBindings: true,
					afterTranscriptView: 3,
				},
			},
		);
	});

	it("registers the 2026-10 upstream entries with upstream's bindings", () =>
	{
		const mac = (id: ShortcutId) => bindingsFor(id, true).map(bindingToKeys);
		const windows = (id: ShortcutId) => bindingsFor(id, false, true).map(bindingToKeys);
		const linux = (id: ShortcutId) => bindingsFor(id, false, false).map(bindingToKeys);
		const ids = [
			"select_environment",
			"new_environment",
			"rewind_session",
			"next_change",
			"prev_change",
			"queue_for_later",
			"send_and_stay",
			"toggle_preview",
			"select_element_in_preview",
		] as const;
		expect(
			Object.fromEntries(
				ids.map((id) => [
					id,
					{
						description: SHORTCUTS[id].description,
						mac: mac(id),
						windows: windows(id),
						linux: linux(id),
						displayKeys: getShortcut(id).displayKeys,
					},
				]),
			),
		).toStrictEqual(
			{
				select_environment:
				{
					description: "Select environment",
					mac: DIGIT_KEYS.map((d) => `cmd+alt+${d}`),
					windows: DIGIT_KEYS.map((d) => `alt+${d}`),
					linux: [],
					displayKeys:
					{
						mac: "cmd+alt+1…9",
						nonMac: "alt+1…9",
					},
				},
				new_environment:
				{
					description: "New environment",
					mac: ["cmd+alt+0"],
					windows: ["alt+0"],
					linux: [],
					displayKeys: undefined,
				},
				rewind_session:
				{
					description: "Rewind the session to an earlier message",
					mac: ["escape"],
					windows: ["escape"],
					linux: ["escape"],
					displayKeys: "esc esc",
				},
				next_change:
				{
					description: "Next change in changes",
					mac: ["alt+f5", "f7"],
					windows: ["alt+f5", "f7"],
					linux: ["f7"],
					displayKeys: undefined,
				},
				prev_change:
				{
					description: "Previous change in changes",
					mac: ["shift+alt+f5", "shift+f7"],
					windows: ["shift+alt+f5", "shift+f7"],
					linux: ["shift+f7"],
					displayKeys: undefined,
				},
				queue_for_later:
				{
					description: "Queue for later (while Claude is working)",
					mac: ["cmd+enter"],
					windows: ["ctrl+enter"],
					linux: ["ctrl+enter"],
					displayKeys: undefined,
				},
				send_and_stay:
				{
					description: "Send and stay on the new session page",
					mac: ["cmd+enter"],
					windows: ["ctrl+enter"],
					linux: ["ctrl+enter"],
					displayKeys: undefined,
				},
				toggle_preview:
				{
					description: "Toggle browser",
					mac: ["cmd+alt+p"],
					windows: ["ctrl+alt+p"],
					linux: ["ctrl+alt+p"],
					displayKeys: undefined,
				},
				select_element_in_preview:
				{
					description: "Select element in browser",
					mac: ["cmd+shift+s"],
					windows: ["ctrl+shift+s"],
					linux: ["ctrl+shift+s"],
					displayKeys: undefined,
				},
			},
		);
	});

	it("only enables the shortcuts wired today", () =>
	{
		expect(SHORTCUT_IDS.filter((id) => SHORTCUTS[id].enabled)).toEqual([
			"search_or_start",
			"search",
			"switch_recents",
			"toggle_sidebar",
			"shortcuts_modal",
			"settings",
			"focus_next_region",
			"focus_previous_region",
			"new_session",
			"select_environment",
			"new_environment",
			"rename_session",
			"archive_session",
			"archive_selected_row",
			"toggle_read_session",
			"copy_session_link",
			"open_session_pr",
			"fork_session",
			"jump_prev_prompt",
			"jump_next_prompt",
			"transcript_view",
			"find",
			"find_next",
			"find_prev",
			"page_search",
			"settings_search",
			"stop_response",
			"rewind_session",
			"toggle_terminal",
			"new_terminal",
			"next_terminal",
			"prev_terminal",
			"next_terminal_command",
			"prev_terminal_command",
			"toggle_changes",
			"toggle_changes_file_list",
			"go_to_file_in_changes",
			"toggle_files",
			"attach_selection",
			"close_pane",
			"expand_collapse_pane",
			"toggle_side_chat",
			"open_mode_menu",
			"open_model_menu",
			"open_effort_selector",
			"select_menu_item",
			"toggle_fast_mode",
			"add_files",
			"queue_for_later",
			"send_and_stay",
			"fork_with_prompt",
			"split_terminal_right",
			"split_terminal_down",
			"close_terminal_pane",
			"rename_terminal_tab",
			"next_terminal_pane",
			"prev_terminal_pane",
		]);
	});

	it("registers upstream's terminal command-scroll rows after Previous terminal in the Terminal group, display-only until a command is marked", () =>
	{
		const ids = ["next_terminal_command", "prev_terminal_command"] as const;
		const at = SHORTCUT_IDS.indexOf("toggle_terminal");
		expect(
			{
				order: SHORTCUT_IDS.slice(at, at + 7),
				rows: ids.map((id) => (
				{
					description: SHORTCUTS[id].description,
					group: SHORTCUTS[id].group,
					when: SHORTCUTS[id].when,
					mac: bindingsFor(id, true).map(bindingToKeys),
					windows: bindingsFor(id, false, true).map(bindingToKeys),
				})),
			},
		).toStrictEqual(
			{
				order: [
					"toggle_terminal",
					"new_terminal",
					"next_terminal",
					"prev_terminal",
					"next_terminal_command",
					"prev_terminal_command",
					"toggle_changes",
				],
				rows: [
					{
						description: "Scroll to next command in terminal",
						group: "terminal",
						when: "terminalCommandsMarked",
						mac: ["cmd+arrowdown"],
						windows: ["ctrl+arrowdown"],
					},
					{
						description: "Scroll to previous command in terminal",
						group: "terminal",
						when: "terminalCommandsMarked",
						mac: ["cmd+arrowup"],
						windows: ["ctrl+arrowup"],
					},
				],
			},
		);
	});

	it("registers upstream's terminal tab keys right after Toggle terminal: New everywhere, Next and Previous on mac only", () =>
	{
		const at = SHORTCUT_IDS.indexOf("toggle_terminal");
		expect(
			{
				order: SHORTCUT_IDS.slice(at + 1, at + 5),
				descriptions: (["new_terminal", "next_terminal", "prev_terminal"] as const).map(
					(id) => SHORTCUTS[id].description,
				),
				newMac: bindingsFor("new_terminal", true),
				newNonMac: bindingsFor("new_terminal", false),
				nextMac: bindingsFor("next_terminal", true),
				prevMac: bindingsFor("prev_terminal", true),
				nextNonMac: bindingsFor("next_terminal", false),
				prevNonMac: bindingsFor("prev_terminal", false, true),
			},
		).toStrictEqual(
			{
				order: ["new_terminal", "next_terminal", "prev_terminal", "next_terminal_command"],
				descriptions: ["New terminal", "Next terminal", "Previous terminal"],
				newMac: [
					{
						key: "`",
						code: "Backquote",
						modifiers: ["ctrl", "shift"],
						platform: "mac",
					},
				],
				newNonMac: [
					{
						key: "`",
						code: "Backquote",
						modifiers: ["ctrl", "shift"],
						platform: "non-mac",
					},
				],
				nextMac: [
					{
						key: "]",
						code: "BracketRight",
						modifiers: ["ctrl", "shift"],
						platform: "mac",
						matchBy: "bracket",
					},
				],
				prevMac: [
					{
						key: "[",
						code: "BracketLeft",
						modifiers: ["ctrl", "shift"],
						platform: "mac",
						matchBy: "bracket",
					},
				],
				nextNonMac: [],
				prevNonMac: [],
			},
		);
	});

	it("binds F6 (plus ⌘F6 / Ctrl+F6) forward and ⇧F6 (plus ⇧⌘F6 / Ctrl+⇧F6) backward", () =>
	{
		expect(
			{
				nextMac: bindingsFor("focus_next_region", true),
				nextNonMac: bindingsFor("focus_next_region", false),
				previousMac: bindingsFor("focus_previous_region", true),
				previousNonMac: bindingsFor("focus_previous_region", false),
			},
		).toStrictEqual(
			{
				nextMac: [
					{
						key: "f6",
						code: "F6",
						modifiers: [],
					},
					{
						key: "f6",
						code: "F6",
						modifiers: ["cmd"],
						platform: "mac",
					},
				],
				nextNonMac: [
					{
						key: "f6",
						code: "F6",
						modifiers: [],
					},
					{
						key: "f6",
						code: "F6",
						modifiers: ["ctrl"],
						platform: "non-mac",
					},
				],
				previousMac: [
					{
						key: "f6",
						code: "F6",
						modifiers: ["shift"],
					},
					{
						key: "f6",
						code: "F6",
						modifiers: ["cmd", "shift"],
						platform: "mac",
					},
				],
				previousNonMac: [
					{
						key: "f6",
						code: "F6",
						modifiers: ["shift"],
					},
					{
						key: "f6",
						code: "F6",
						modifiers: ["ctrl", "shift"],
						platform: "non-mac",
					},
				],
			},
		);
	});

	it("binds ⌥⌘↑ / ⌥⌘↓ on mac and Alt+↑ / Alt+↓ elsewhere", () =>
	{
		expect(
			{
				prevMac: bindingsFor("jump_prev_prompt", true),
				prevNonMac: bindingsFor("jump_prev_prompt", false),
				nextMac: bindingsFor("jump_next_prompt", true),
				nextNonMac: bindingsFor("jump_next_prompt", false),
			},
		).toStrictEqual(
			{
				prevMac: [
					{
						key: "arrowup",
						code: "ArrowUp",
						modifiers: ["cmd", "alt"],
						platform: "mac",
					},
				],
				prevNonMac: [
					{
						key: "arrowup",
						code: "ArrowUp",
						modifiers: ["alt"],
						platform: "non-mac",
					},
				],
				nextMac: [
					{
						key: "arrowdown",
						code: "ArrowDown",
						modifiers: ["cmd", "alt"],
						platform: "mac",
					},
				],
				nextNonMac: [
					{
						key: "arrowdown",
						code: "ArrowDown",
						modifiers: ["alt"],
						platform: "non-mac",
					},
				],
			},
		);
	});

	it("binds ⌘K strictly on mac and Ctrl+K elsewhere", () =>
	{
		expect(bindingsFor("search_or_start", true)).toEqual([
			{
				key: "k",
				modifiers: ["cmd"],
				platform: "mac",
			},
		]);
		expect(bindingsFor("search_or_start", false)).toEqual([
			{
				key: "k",
				modifiers: ["ctrl"],
				platform: "non-mac",
			},
		]);
	});
});
