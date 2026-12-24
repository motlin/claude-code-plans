/**
 * Central keyboard shortcut registry, copied from the claude.ai/code web
 * registry (see .llm/upstream-sync/features/shortcuts-dialog.md). Every entry
 * lists its mac and non-mac bindings explicitly. Entries stay `enabled: false`
 * until their owner feature wires a handler with `useShortcut`, so the
 * shortcuts dialog never advertises a dead key.
 */

import {objectKeys} from "../narrow";

export type ShortcutModifier = "cmd" | "ctrl" | "alt" | "shift";
/** "non-mac" covers both Windows and Linux; "windows" and "linux" narrow it. */
export type ShortcutPlatform = "mac" | "non-mac" | "windows" | "linux";
export type ShortcutGroup = "general" | "terminal" | "panes" | "composer" | "terminals";

export interface Binding
{
	/** `KeyboardEvent.key`, lower-cased. */
	key: string;
	/** `KeyboardEvent.code`; when set, matching is layout-independent. */
	code?: string;
	modifiers: readonly ShortcutModifier[];
	/** Omitted means the binding applies on every platform. */
	platform?: ShortcutPlatform;
	/**
	 * Upstream's `matchBy:"bracket"`: the direction comes from the `]`/`}`/`[`/`{` key text first, so a layout with the
	 * brackets on other keys still matches, and from `code` only as a fallback.
	 */
	matchBy?: "bracket";
}

export interface ShortcutDefinition
{
	description: string;
	group: ShortcutGroup;
	bindings: readonly Binding[];
	/** Feature slug in .llm/upstream-sync/features.md that owns the wiring. */
	ownerSlug: string;
	enabled: boolean;
	/**
	 * Keys string for display when the bindings are a range ("1…9") or a sequence ("esc esc"),
	 * optionally split by platform when the modifiers differ.
	 */
	displayKeys?:
		| string
		|
		  {
				mac: string;
				nonMac: string;
		  };
	/**
	 * Another entry that deliberately uses the same chord on a different surface, e.g. ⌘⏎ queues
	 * on a working session and sends-and-stays on the home composer.
	 */
	sharesBindingWith?: string;
	/** The ⌘/ dialog lists every platform binding joined by "or" (upstream `shortcut` array rows). */
	dialogShowsAllBindings?: true;
	/** Registered and bound, but upstream's ⌘/ dialog has no row for it. */
	hiddenFromDialog?: true;
	/**
	 * The ⌘/ dialog lists the row only while this condition holds. Such entries are display-only: the
	 * surface that owns the keys handles them itself, so nothing binds them through `useShortcut`.
	 */
	when?: "terminalCommandsMarked";
	/**
	 * Upstream lists the row only while this runtime condition holds, e.g. `Mt`'s `PB()` registry for ⌃Q.
	 * Unlike `when`, the binding stays live whatever the gate says.
	 */
	dialogGate?: "switchableRecents";
}

function macAndNonMac(
	key: string,
	macModifiers: readonly ShortcutModifier[],
	nonMacModifiers: readonly ShortcutModifier[],
	code?: string,
): Binding[]
{
	const codePart =
		code === undefined
			? {}
			:
				{
					code,
				};
	return [
		{
			key,
			...codePart,
			modifiers: macModifiers,
			platform: "mac",
		},
		{
			key,
			...codePart,
			modifiers: nonMacModifiers,
			platform: "non-mac",
		},
	];
}

/** ⌘ on mac, Ctrl elsewhere, plus the shared extra modifiers. */
function cmdOrCtrl(key: string, extra: readonly ShortcutModifier[] = [], code?: string): Binding[]
{
	return macAndNonMac(key, ["cmd", ...extra], ["ctrl", ...extra], code);
}

/** The same physical Ctrl chord on every platform. */
function ctrlEverywhere(key: string, extra: readonly ShortcutModifier[] = [], code?: string): Binding[]
{
	const modifiers: ShortcutModifier[] = ["ctrl", ...extra];
	return macAndNonMac(key, modifiers, modifiers, code);
}

/** One binding shared by every platform. */
function everywhere(key: string, modifiers: readonly ShortcutModifier[], code?: string): Binding
{
	return code === undefined
		?
			{
				key,
				modifiers,
			}
		:
			{
				key,
				code,
				modifiers,
			};
}

function letterCode(letter: string): string
{
	return `Key${letter.toUpperCase()}`;
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/** Upstream's preset keys: ⌥⌘digit on mac, Alt+digit on Windows, none on Linux web. */
function environmentPresetBindings(digit: string): Binding[]
{
	const code = `Digit${digit}`;
	return [
		{
			key: digit,
			code,
			modifiers: ["cmd", "alt"],
			platform: "mac",
		},
		{
			key: digit,
			code,
			modifiers: ["alt"],
			platform: "windows",
		},
	];
}

/** Upstream's diff-change keys: an Alt+F5 chord (not on Linux) or the bare F7 key. */
function diffChangeBindings(extra: readonly ShortcutModifier[]): Binding[]
{
	const f5: Binding =
	{
		key: "f5",
		code: "F5",
		modifiers: [...extra, "alt"],
	};
	return [
		{
			...f5,
			platform: "mac",
		},
		{
			...f5,
			platform: "windows",
		},
		{
			key: "f7",
			code: "F7",
			modifiers: [...extra],
		},
	];
}

export const SHORTCUTS =
{
	// General
	search_or_start:
	{
		description: "Search or start a session",
		group: "general",
		bindings: cmdOrCtrl("k"),
		ownerSlug: "search-or-start",
		enabled: true,
	},
	search:
	{
		description: "Search",
		group: "general",
		bindings: cmdOrCtrl("k", ["shift"]),
		ownerSlug: "search",
		enabled: true,
	},
	switch_recents:
	{
		description: "Switch between recents",
		group: "general",
		bindings: [
			{
				key: "q",
				code: "KeyQ",
				modifiers: ["ctrl"],
				platform: "mac",
			},
			{
				key: "q",
				code: "KeyQ",
				modifiers: ["ctrl"],
				platform: "linux",
			},
			{
				key: "q",
				code: "KeyQ",
				modifiers: ["alt"],
				platform: "windows",
			},
		],
		ownerSlug: "switch-recents",
		enabled: true,
		dialogGate: "switchableRecents",
	},
	toggle_sidebar:
	{
		description: "Toggle sidebar",
		group: "general",
		bindings: cmdOrCtrl("b"),
		ownerSlug: "sidebar-shell",
		enabled: true,
	},
	shortcuts_modal:
	{
		description: "Keyboard shortcuts",
		group: "general",
		bindings: cmdOrCtrl("/", [], "Slash"),
		ownerSlug: "shortcuts-dialog",
		enabled: true,
	},
	settings:
	{
		description: "Settings",
		group: "general",
		bindings: cmdOrCtrl(",", ["shift"], "Comma"),
		ownerSlug: "account-menu",
		enabled: true,
	},
	focus_next_region:
	{
		description: "Focus next page area",
		group: "general",
		bindings: [everywhere("f6", [], "F6"), ...cmdOrCtrl("f6", [], "F6")],
		ownerSlug: "focus-regions",
		enabled: true,
	},
	focus_previous_region:
	{
		description: "Focus previous page area",
		group: "general",
		bindings: [everywhere("f6", ["shift"], "F6"), ...cmdOrCtrl("f6", ["shift"], "F6")],
		ownerSlug: "focus-regions",
		enabled: true,
	},
	new_session:
	{
		description: "New session",
		group: "general",
		bindings: cmdOrCtrl("o", ["shift"]),
		ownerSlug: "home-page",
		enabled: true,
	},
	select_environment:
	{
		description: "Select environment",
		group: "general",
		bindings: DIGITS.flatMap(environmentPresetBindings),
		ownerSlug: "home-start-card-states",
		enabled: true,
		displayKeys:
		{
			mac: "cmd+alt+1…9",
			nonMac: "alt+1…9",
		},
	},
	new_environment:
	{
		description: "New environment",
		group: "general",
		bindings: environmentPresetBindings("0"),
		ownerSlug: "home-start-card-states",
		enabled: true,
	},
	rename_session:
	{
		description: "Rename session",
		group: "general",
		bindings: cmdOrCtrl("r", ["alt"], letterCode("r")),
		ownerSlug: "session-row-actions",
		enabled: true,
	},
	archive_session:
	{
		description: "Archive session",
		group: "general",
		bindings: cmdOrCtrl("a", ["alt"], letterCode("a")),
		ownerSlug: "session-row-actions",
		enabled: true,
	},
	/** Upstream's second key for Archive session, handled by the sidebar's open row. */
	archive_selected_row:
	{
		description: "Archive session",
		group: "general",
		bindings: macAndNonMac("backspace", ["cmd", "shift"], ["ctrl", "shift"], "Backspace"),
		ownerSlug: "sidebar-selected-row-archive-key",
		enabled: true,
		hiddenFromDialog: true,
	},
	toggle_read_session:
	{
		description: "Mark session as read/unread",
		group: "general",
		bindings: cmdOrCtrl("u", ["alt"], letterCode("u")),
		ownerSlug: "session-row-actions",
		enabled: true,
	},
	copy_session_link:
	{
		description: "Copy session link",
		group: "general",
		bindings: cmdOrCtrl("l", ["alt"], letterCode("l")),
		ownerSlug: "session-row-actions",
		enabled: true,
	},
	open_session_pr:
	{
		description: "Open session PR",
		group: "general",
		bindings: cmdOrCtrl("g", ["alt"], letterCode("g")),
		ownerSlug: "pr-status",
		enabled: true,
	},
	fork_session:
	{
		description: "Fork session",
		group: "general",
		bindings: cmdOrCtrl("o", ["alt"], letterCode("o")),
		ownerSlug: "session-row-actions",
		enabled: true,
	},
	jump_prev_prompt:
	{
		description: "Jump to previous prompt",
		group: "general",
		bindings: macAndNonMac("arrowup", ["cmd", "alt"], ["alt"], "ArrowUp"),
		ownerSlug: "prompt-jump",
		enabled: true,
	},
	jump_next_prompt:
	{
		description: "Jump to next prompt",
		group: "general",
		bindings: macAndNonMac("arrowdown", ["cmd", "alt"], ["alt"], "ArrowDown"),
		ownerSlug: "prompt-jump",
		enabled: true,
	},
	transcript_view:
	{
		description: "Transcript view",
		group: "general",
		bindings: ctrlEverywhere("o", [], letterCode("o")),
		ownerSlug: "transcript-view",
		enabled: true,
	},
	find:
	{
		description: "Find",
		group: "general",
		bindings: cmdOrCtrl("f"),
		ownerSlug: "find-in-page-bar",
		enabled: true,
		// A page's own ⌘F search (Artifacts, Routines, Settings) takes the key first; the bar yields to it.
		sharesBindingWith: "page_search",
	},
	find_next:
	{
		description: "Find next",
		group: "general",
		// Upstream's bar also takes a bare F3 on mac; its ⌘/ row lists only ⌘G there.
		bindings: [
			{
				key: "g",
				modifiers: ["cmd"],
				platform: "mac",
			},
			{
				key: "g",
				modifiers: ["ctrl"],
				platform: "non-mac",
			},
			{
				key: "f3",
				modifiers: [],
				platform: "non-mac",
			},
		],
		ownerSlug: "find-in-page-bar",
		enabled: true,
		dialogShowsAllBindings: true,
	},
	find_prev:
	{
		description: "Find previous",
		group: "general",
		bindings: [
			{
				key: "g",
				modifiers: ["cmd", "shift"],
				platform: "mac",
			},
			{
				key: "g",
				modifiers: ["ctrl", "shift"],
				platform: "non-mac",
			},
			{
				key: "f3",
				modifiers: ["shift"],
				platform: "non-mac",
			},
		],
		ownerSlug: "find-in-page-bar",
		enabled: true,
		dialogShowsAllBindings: true,
	},
	page_search:
	{
		description: "Search this page",
		group: "general",
		bindings: cmdOrCtrl("f"),
		ownerSlug: "artifacts",
		enabled: true,
		hiddenFromDialog: true,
	},
	settings_search:
	{
		description: "Search settings",
		group: "general",
		bindings: cmdOrCtrl("f"),
		ownerSlug: "settings-search-popover",
		enabled: true,
		hiddenFromDialog: true,
		// Bound only while the Settings dialog is open, where it outranks the page toolbar's ⌘F.
		sharesBindingWith: "page_search",
	},
	stop_response:
	{
		description: "Stop Claude’s response",
		group: "general",
		bindings: macAndNonMac("escape", [], []),
		ownerSlug: "stop-response",
		enabled: true,
	},
	rewind_session:
	{
		description: "Rewind the session to an earlier message",
		group: "general",
		// Each step of upstream's "esc esc" sequence; the owner adds the double-press timing.
		bindings: [everywhere("escape", [])],
		ownerSlug: "rewind-undo-redo",
		enabled: true,
		displayKeys: "esc esc",
		// Upstream's `Tp` counts each Escape on its own window listener, so stop_response still sees the first.
		sharesBindingWith: "stop_response",
	},
	// Terminal
	toggle_terminal:
	{
		description: "Toggle terminal",
		group: "terminal",
		bindings: ctrlEverywhere("`", [], "Backquote"),
		ownerSlug: "panes-terminal",
		enabled: true,
	},
	new_terminal:
	{
		description: "New terminal",
		group: "terminal",
		bindings: ctrlEverywhere("`", ["shift"], "Backquote"),
		ownerSlug: "terminal-tab-shortcuts",
		enabled: true,
	},
	// Off mac, upstream binds Next/Previous terminal (⌃PgDn/⌃PgUp) only in the desktop app, so the web has no row.
	next_terminal:
	{
		description: "Next terminal",
		group: "terminal",
		bindings: [
			{
				key: "]",
				code: "BracketRight",
				modifiers: ["ctrl", "shift"],
				platform: "mac",
				matchBy: "bracket",
			},
		],
		ownerSlug: "terminal-tab-shortcuts",
		enabled: true,
	},
	prev_terminal:
	{
		description: "Previous terminal",
		group: "terminal",
		bindings: [
			{
				key: "[",
				code: "BracketLeft",
				modifiers: ["ctrl", "shift"],
				platform: "mac",
				matchBy: "bracket",
			},
		],
		ownerSlug: "terminal-tab-shortcuts",
		enabled: true,
	},
	next_terminal_command:
	{
		description: "Scroll to next command in terminal",
		group: "terminal",
		bindings: cmdOrCtrl("arrowdown", [], "ArrowDown"),
		ownerSlug: "terminal-command-scroll",
		enabled: true,
		when: "terminalCommandsMarked",
	},
	prev_terminal_command:
	{
		description: "Scroll to previous command in terminal",
		group: "terminal",
		bindings: cmdOrCtrl("arrowup", [], "ArrowUp"),
		ownerSlug: "terminal-command-scroll",
		enabled: true,
		when: "terminalCommandsMarked",
	},
	// Panes
	toggle_changes:
	{
		description: "Toggle changes",
		group: "panes",
		bindings: ctrlEverywhere("d", ["shift"]),
		ownerSlug: "panes-changes",
		enabled: true,
	},
	toggle_changes_file_list:
	{
		description: "Toggle file list in changes or files",
		group: "panes",
		bindings: ctrlEverywhere("y", ["shift"]),
		ownerSlug: "panes-changes",
		enabled: true,
	},
	next_change:
	{
		description: "Next change in changes",
		group: "panes",
		bindings: diffChangeBindings([]),
		ownerSlug: "changes-next-prev-change",
		enabled: false,
		dialogShowsAllBindings: true,
	},
	prev_change:
	{
		description: "Previous change in changes",
		group: "panes",
		bindings: diffChangeBindings(["shift"]),
		ownerSlug: "changes-next-prev-change",
		enabled: false,
		dialogShowsAllBindings: true,
	},
	go_to_file_in_changes:
	{
		description: "Go to file in changes or files",
		group: "panes",
		bindings: cmdOrCtrl("p"),
		ownerSlug: "panes-changes",
		enabled: true,
	},
	toggle_preview:
	{
		description: "Toggle browser",
		group: "panes",
		bindings: cmdOrCtrl("p", ["alt"], letterCode("p")),
		ownerSlug: "panes-preview",
		enabled: false,
	},
	select_element_in_preview:
	{
		description: "Select element in browser",
		group: "panes",
		bindings: cmdOrCtrl("s", ["shift"]),
		ownerSlug: "panes-preview",
		enabled: false,
	},
	toggle_files:
	{
		description: "Toggle Files",
		group: "panes",
		bindings: cmdOrCtrl("f", ["shift"]),
		ownerSlug: "panes-files",
		enabled: true,
	},
	attach_selection:
	{
		description: "Attach selection as context",
		group: "panes",
		bindings: cmdOrCtrl("l", ["shift"]),
		ownerSlug: "composer",
		enabled: true,
	},
	close_pane:
	{
		description: "Close pane",
		group: "panes",
		bindings: cmdOrCtrl("\\", [], "Backslash"),
		ownerSlug: "panes-mgmt",
		enabled: true,
	},
	expand_collapse_pane:
	{
		description: "Expand or collapse pane",
		group: "panes",
		bindings: cmdOrCtrl("\\", ["shift"], "Backslash"),
		ownerSlug: "panes-mgmt",
		enabled: true,
	},
	toggle_side_chat:
	{
		description: "Toggle side chat",
		group: "panes",
		bindings: cmdOrCtrl(";", [], "Semicolon"),
		ownerSlug: "panes-side-chat",
		enabled: true,
	},
	// Composer
	open_mode_menu:
	{
		description: "Open mode menu",
		group: "composer",
		bindings: cmdOrCtrl("m", ["alt"], letterCode("m")),
		ownerSlug: "composer",
		enabled: true,
	},
	open_model_menu:
	{
		description: "Open model menu",
		group: "composer",
		bindings: cmdOrCtrl("i", ["shift"]),
		ownerSlug: "composer",
		enabled: true,
	},
	open_effort_selector:
	{
		description: "Open effort selector",
		group: "composer",
		bindings: cmdOrCtrl("e", ["shift"]),
		ownerSlug: "composer",
		enabled: true,
	},
	select_menu_item:
	{
		description: "Select menu item",
		group: "composer",
		bindings: DIGITS.map((digit): Binding => (
		{
			key: digit,
			code: `Digit${digit}`,
			modifiers: [],
		})),
		ownerSlug: "composer",
		enabled: true,
		displayKeys: "1…9",
	},
	toggle_fast_mode:
	{
		description: "Toggle fast mode",
		group: "composer",
		bindings: cmdOrCtrl("f", ["alt"], letterCode("f")),
		ownerSlug: "fast-mode-toggle",
		enabled: true,
		// Upstream lists the row only in the desktop app (`setFastMode !== undefined`), never on web.
		hiddenFromDialog: true,
	},
	add_files:
	{
		description: "Add files or photos",
		group: "composer",
		bindings: cmdOrCtrl("u"),
		ownerSlug: "composer",
		enabled: true,
	},
	queue_for_later:
	{
		description: "Queue for later (while Claude is working)",
		group: "composer",
		bindings: cmdOrCtrl("enter", [], "Enter"),
		ownerSlug: "composer-queue-steer",
		enabled: true,
	},
	send_and_stay:
	{
		description: "Send and stay on the new session page",
		group: "composer",
		bindings: cmdOrCtrl("enter", [], "Enter"),
		ownerSlug: "home-page",
		enabled: true,
		sharesBindingWith: "queue_for_later",
	},
	fork_with_prompt:
	{
		description: "Fork with this prompt",
		group: "composer",
		bindings: cmdOrCtrl("enter", ["alt"], "Enter"),
		ownerSlug: "composer",
		enabled: true,
	},
	/*
	 * Terminals: local herdr pane management on /terminals/pane/$paneId (upstream has no equivalent).
	 * Every chord carries ⌥ so it collides with no upstream entry, no browser chord (⌘D, ⌘[ and ⌘]
	 * are bookmark and history keys) and no plain shell control key; `terminalHandlesKey` lets them
	 * out of the focused terminal.
	 */
	split_terminal_right:
	{
		description: "Split terminal right",
		group: "terminals",
		bindings: cmdOrCtrl("d", ["alt"], letterCode("d")),
		ownerSlug: "herdr-web",
		enabled: true,
	},
	split_terminal_down:
	{
		description: "Split terminal down",
		group: "terminals",
		bindings: cmdOrCtrl("d", ["alt", "shift"], letterCode("d")),
		ownerSlug: "herdr-web",
		enabled: true,
	},
	close_terminal_pane:
	{
		description: "Close terminal pane",
		group: "terminals",
		// ⌘\ closes an app pane; ⌥ makes it the herdr pane.
		bindings: cmdOrCtrl("\\", ["alt"], "Backslash"),
		ownerSlug: "herdr-web",
		enabled: true,
	},
	rename_terminal_tab:
	{
		description: "Rename terminal tab",
		group: "terminals",
		bindings: cmdOrCtrl("e", ["alt"], letterCode("e")),
		ownerSlug: "herdr-web",
		enabled: true,
	},
	next_terminal_pane:
	{
		description: "Next pane in terminal tab",
		group: "terminals",
		bindings: cmdOrCtrl("]", ["alt"], "BracketRight"),
		ownerSlug: "herdr-web",
		enabled: true,
	},
	prev_terminal_pane:
	{
		description: "Previous pane in terminal tab",
		group: "terminals",
		bindings: cmdOrCtrl("[", ["alt"], "BracketLeft"),
		ownerSlug: "herdr-web",
		enabled: true,
	},
} as const satisfies Record<string, ShortcutDefinition>;

export type ShortcutId = keyof typeof SHORTCUTS;

/** Registry ids in upstream dialog order. */
export const SHORTCUT_IDS: ShortcutId[] = objectKeys(SHORTCUTS);

export function getShortcut(id: ShortcutId): ShortcutDefinition
{
	return SHORTCUTS[id];
}

/** "cmd+shift+k"-style keys string for one binding, in the order written. */
export function bindingToKeys(binding: Binding): string
{
	return [...binding.modifiers, binding.key].join("+");
}
