// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {readFileSync} from "node:fs";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {CommandPalette, PALETTE_RECENT_LIMIT} from "../src/components/command-palette";
import {clearPanePaletteState, publishPanePaletteState} from "../src/lib/palette-pane-commands-store";
import {useFileDropTarget} from "../src/components/composer-drop-scrim";
import {ComposerDropScrim} from "../src/components/composer-drop-scrim-overlay";
import {loadSettingsDialog} from "../src/components/settings/settings-dialog-loader";
import {preloadCustomizeDialogPanel} from "../src/components/settings/customize-dialog-panel-loader";
import {getKeyboardShortcutsOpen, setKeyboardShortcutsOpen} from "../src/components/keyboard-shortcuts-open";
import {ToastProvider} from "../src/components/toast";
import {useCommandPalette} from "../src/hooks/use-command-palette";
import {onHomeComposerFocusRequest} from "../src/lib/home-composer-focus";
import {artifactsQueryOptions, type ArtifactSummary} from "../src/lib/api/artifacts";
import type {z} from "zod";
import {MemoryListResponse, projectMemoriesQueryOptions} from "../src/lib/api/memories";
import {plansQueryOptions} from "../src/lib/api/plans";
import {projectsQueryOptions} from "../src/lib/api/projects";
import {routinesQueryOptions, type Routine} from "../src/lib/api/routines";
import {recentSessionsQueryOptions, sessionQueryKeys} from "../src/lib/api/sessions";
import {saveRecents, type RecentEntry} from "../src/lib/recents-history";
import {getContextChips, removeContextChip} from "../src/lib/context-attach";
import {holdAnswered, releaseAnswered} from "../src/lib/answered-sessions";
import {FIZZY_LAKE_PARTS, FizzyLakeContext, type FizzyLakePart} from "../src/lib/fizzy-lake";
import {ICON_SIZE_TABLE, iconFontSize} from "../src/lib/icon-sizes";
import {installPaletteFocusOrigin} from "../src/lib/palette-focus-origin";
import {appendPaletteKey, readPaletteKeys} from "../src/lib/palette-keystroke-buffer";
import {paletteLoadingShown, setPaletteLoadingShown} from "../src/lib/palette-loading";
import {customizeHash} from "../src/lib/settings-hash";
import {byLabel} from "./helpers/palette-label";
import {hoverTooltip} from "./helpers/tooltip-hover";

// Settings commands warm these chunks; the spies stand in for the downloads.
vi.mock("../src/components/settings/settings-dialog-loader", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/components/settings/settings-dialog-loader")>()),
	loadSettingsDialog: vi.fn<() => Promise<never>>(async () => new Promise(() => {})),
}));
vi.mock("../src/components/settings/customize-dialog-panel-loader", () => (
{
	preloadCustomizeDialogPanel: vi.fn<() => Promise<never>>(async () => new Promise(() => {})),
}));

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";

type Bucket = "blocked" | "review" | "working" | "done";

function recentSession(
	id: string,
	title: string,
	bucket: Bucket = "done",
	overrides: Partial<
	{
		unseen: boolean;
		mtime: string;
		pr:
		{
			number: number;
			url: string;
			repository: string;
		};
		archived: boolean;
		unseenError: true;
		state: "waiting";
	}> = {},
)
{
	return {
		id,
		title,
		summary: undefined,
		mtime: new Date(0).toISOString(),
		created: new Date(0).toISOString(),
		project: "/users/dev/project-a",
		projectName: "project-a",
		messageCount: 1,
		gitBranch: undefined,
		archived: false,
		state: "unknown" as const,
		bucket,
		liveAgentCount: 0,
		unseen: false,
		blockedSince: null,
		...overrides,
	};
}

function Harness()
{
	const palette = useCommandPalette();
	return (
		<>
			<textarea aria-label="Composer" />
			<CommandPalette {...palette} />
		</>
	);
}

let currentRouter:
{
	state:
	{
		location:
		{
			pathname: string;
			hash: string;
		};
	};
} | null = null;
let navigateTo: ((href: string) => Promise<void>) | null = null;

/** A remote navigation (Back/Forward, a link outside the palette) while the palette is open. */
async function navigateAway(href: string)
{
	await act(async () =>
	{
		await navigateTo?.(href);
	});
}

/** Another app dialog opening over the palette, as upstream's `YI` sees it. */
async function openOtherDialog()
{
	const other = document.createElement("div");
	other.setAttribute("data-cds", "Dialog");
	document.body.append(other);
	await act(async () =>
	{
		await Promise.resolve();
	});
	return other;
}

async function renderPalette(
	sessions = [recentSession("sess-1", "Refactor auth module")],
	initialPath = "/",
	seed: (queryClient: QueryClient) => void = () =>
	{
	},
	fizzyLake: readonly FizzyLakePart[] = FIZZY_LAKE_PARTS,
)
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
	queryClient.setQueryData(
		recentSessionsQueryOptions(PALETTE_RECENT_LIMIT).queryKey,
		{
			sessions,
			nextCursor: null,
		},
	);
	seed(queryClient);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<FizzyLakeContext.Provider value={fizzyLake}>
					<QueryClientProvider client={queryClient}>
						<ToastProvider>
							<Harness />
							<Outlet />
						</ToastProvider>
					</QueryClientProvider>
				</FizzyLakeContext.Provider>
			),
		},
	);
	const sessionRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "session/$id",
			component: () => null,
		},
	);
	const artifactRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "artifact/$id",
			component: () => null,
		},
	);
	const routinesRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "routines",
			component: () => null,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([sessionRoute, artifactRoute, routinesRoute]),
			history: createMemoryHistory(
				{
					initialEntries: [initialPath],
				},
			),
		},
	);
	await router.load();
	currentRouter = router;
	navigateTo = async (href) =>
		router.navigate(
			{
				href,
			},
		);
	render(<RouterProvider router={router} />);
	const composer = await screen.findByRole(
		"textbox",
		{
			name: "Composer",
		},
	);
	composer.focus();
	return composer;
}

function pressK(target: Element, init: KeyboardEventInit)
{
	fireEvent.keyDown(
		target,
		{
			key: "k",
			code: "KeyK",
			...init,
		},
	);
}

/** The palette's Settings → section commands in nav order, then the one Plugins command (upstream `Ss()`). */
const SETTINGS_COMMAND_LABELS = [
	"Settings → Usage",
	"Settings → Appearance",
	"Settings → Notifications",
	"Settings → Code",
	"Settings → Transcript",
	"Settings → Sessions",
	"Settings → Application",
	"Settings → AI features",
	"Settings → Claude Config",
	"Settings → Setup",
	"Settings → Storage",
	"Plugins",
];

const PR_863 =
{
	number: 863,
	url: "https://github.com/acme/app/pull/863",
	repository: "acme/app",
};

/**
 * Opens the palette with ⌘K and waits for Base UI's initial focus, which lands a frame after the dialog mounts.
 * Keys sent before then would race it: the opener keeps focus and a later close finds nothing to restore.
 */
async function pressOpen(opener: Element)
{
	pressK(
		opener,
		{
			metaKey: true,
		},
	);
	const dialog = await screen.findByRole(
		"dialog",
		{
			name: "Search",
		},
	);
	await waitFor(() =>
	{
		expect(dialog.contains(document.activeElement)).toBe(true);
	});
	return dialog;
}

async function openPalette(...args: Parameters<typeof renderPalette>)
{
	return pressOpen(await renderPalette(...args));
}

/** Each group heading mapped to its option labels, in DOM order. */
function groupLabels(dialog: HTMLElement): Array<[string, string[]]>
{
	return [...dialog.querySelectorAll("[cmdk-group]")]
		.filter((group) => !group.hasAttribute("hidden"))
		.map((group) => [
			group.querySelector("[cmdk-group-heading]")?.textContent ?? "",
			[...group.querySelectorAll("[cmdk-item]")].map(
				(item) => item.querySelector("[data-palette-label]")?.textContent ?? "",
			),
		]);
}

function footer(dialog: HTMLElement): Element | null
{
	return dialog.querySelector("[data-palette-footer]");
}

const MARK_DOT_CLASS = [
	"block",
	"size-[calc(0.375rem*var(--cds-rem-scale,1))]",
	"rounded-full",
	"[--cds-text-primary:var(--cds-solid-primary)]",
	"[--cds-text-secondary:var(--cds-solid-secondary)]",
	"[--cds-text-muted:var(--cds-solid-muted)]",
	"forced-colors:!bg-[color:CanvasText]",
	"absolute",
	"-top-px",
	"-end-px",
];
const ACCENT_DOT =
{
	cds: "Pulse",
	class: MARK_DOT_CLASS,
	style: "background: var(--cds-fill-accent); box-shadow: 0 0 0 0.5px var(--cds-ground, var(--cds-page-bg));",
};
const BRAND_DOT =
{
	cds: "Pulse",
	class: MARK_DOT_CLASS,
	style: "background: var(--cds-fill-brand); box-shadow: 0 0 0 0.5px var(--cds-ground, var(--cds-page-bg));",
};

/** The palette mark dot (a static cds Pulse) as {cds, class, style}. */
function markDot(dot: Element | null | undefined)
{
	return {
		cds: dot?.getAttribute("data-cds"),
		class: dot?.className.split(" "),
		style: dot?.getAttribute("style"),
	};
}

describe("CommandPalette shell", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("shows the Close tooltip when hovering the Close button", async () =>
	{
		const dialog = await openPalette();

		const close = within(dialog).getByRole(
			"button",
			{
				name: "Close",
			},
		);

		expect(
			{
				parent: close.parentElement?.className.split(" ").slice(0, 4),
				tooltip: hoverTooltip(close)?.textContent,
			},
		).toStrictEqual(
			{
				parent: ["relative", "flex", "items-center", "gap-2"],
				tooltip: "Close",
			},
		);
	});

	it("opens on ⌘K with a focused Search combobox textarea", async () =>
	{
		const dialog = await openPalette();

		const input = within(dialog).getByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(input);
		});
		expect(
			{
				tag: input.tagName,
				placeholder: input.getAttribute("placeholder"),
				rows: input.getAttribute("rows"),
				close: within(dialog).getByRole(
					"button",
					{
						name: "Close",
					},
				).tagName,
				modeSwitch: within(dialog).queryByRole(
					"radiogroup",
					{
						name: "Search or compose",
					},
				),
			},
		).toStrictEqual(
			{
				tag: "TEXTAREA",
				placeholder: "Search",
				rows: "1",
				close: "BUTTON",
				modeSwitch: null,
			},
		);
	});

	it("marks the open palette with the data-perf-overlay anchor", async () =>
	{
		const dialog = await openPalette();

		expect(dialog.getAttribute("data-perf-overlay")).toBe("command_palette");
	});

	it("renders sentence-case group headings in upstream order", async () =>
	{
		const dialog = await openPalette();

		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		expect(
			[...dialog.querySelectorAll("[cmdk-group-heading]")].map((heading) => heading.textContent),
		).toStrictEqual(["Recents", "Actions"]);
	});

	it("shows the footer only while the query is empty", async () =>
	{
		const dialog = await openPalette();

		expect(
			[...(footer(dialog)?.children[0]?.children[0]?.children ?? [])].map((hint) => [
				hint.firstElementChild?.textContent,
				[...hint.querySelectorAll("kbd")].map((kbd) => kbd.textContent),
			]),
		).toStrictEqual([
			["Close", ["Esc"]],
			["Change type", ["←Left", "→Right"]],
			["Filters", ["/"]],
			["Actions", ["⌥Option", "⏎Enter"]],
		]);

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "auth",
				},
			},
		);

		await waitFor(() =>
		{
			expect(footer(dialog)?.parentElement?.parentElement?.getAttribute("aria-hidden")).toBe("true");
		});
	});

	it("collapses the footer with upstream's grid-rows transition instead of unmounting it", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");
		const state = () =>
		{
			const wrapper = footer(dialog)?.parentElement?.parentElement;
			const card = dialog.querySelector("[cmdk-root]")?.parentElement;
			return {
				wrapperClass: wrapper?.className,
				innerClass: footer(dialog)?.parentElement?.className,
				ariaHidden: wrapper?.getAttribute("aria-hidden"),
				inert: wrapper?.hasAttribute("inert"),
				cardCollapsed: card?.className.includes(
					"[--cp-footer-collapsed:1] pointer-coarse:[--cp-footer-collapsed:0]",
				),
				listMaxHeight: dialog.querySelector<HTMLElement>("[cmdk-list]")?.style.maxHeight,
			};
		};
		const base =
			"flex-shrink-0 grid transition-[grid-template-rows,opacity] duration-150 ease-out motion-reduce:transition-none mt-auto";
		const listMaxHeight = "calc(440px + var(--cp-footer-collapsed, 0) * 41px)";
		const open =
		{
			wrapperClass: `${base} grid-rows-[1fr] opacity-100`,
			innerClass: "min-h-0 overflow-hidden",
			ariaHidden: "false",
			inert: false,
			cardCollapsed: false,
			listMaxHeight,
		};

		expect(state()).toStrictEqual(open);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "do",
				},
			},
		);
		await waitFor(() =>
		{
			expect(state()).toStrictEqual(
				{
					wrapperClass: `${base} grid-rows-[0fr] opacity-0`,
					innerClass: "min-h-0 overflow-hidden",
					ariaHidden: "true",
					inert: true,
					cardCollapsed: true,
					listMaxHeight,
				},
			);
		});

		fireEvent.change(
			input,
			{
				target:
				{
					value: "",
				},
			},
		);
		await waitFor(() =>
		{
			expect(state()).toStrictEqual(open);
		});
	});

	it("keeps the footer open for a whitespace query but drops Change type, like upstream's trimmed check", async () =>
	{
		const dialog = await openPalette();

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "  ",
				},
			},
		);

		await waitFor(() =>
		{
			expect(
				{
					ariaHidden: footer(dialog)?.parentElement?.parentElement?.getAttribute("aria-hidden"),
					hints: [...(footer(dialog)?.children[0]?.children[0]?.children ?? [])].map(
						(hint) => hint.firstElementChild?.textContent,
					),
				},
			).toStrictEqual(
				{
					ariaHidden: "false",
					hints: ["Close", "Filters", "Actions"],
				},
			);
		});
	});

	it("hides Change type below sm and Filters below md, like upstream's phone footer", async () =>
	{
		const dialog = await openPalette();
		const row = footer(dialog)?.children[0];

		expect(
			{
				rowClass: row?.className,
				hints: [...(row?.children[0]?.children ?? [])].map((hint) => [
					hint.tagName,
					hint.className,
					hint.firstElementChild?.textContent,
				]),
			},
		).toStrictEqual(
			{
				rowClass: "flex min-h-5 items-center justify-between text-caption text-ink-muted",
				hints: [
					["DIV", "flex items-center gap-2", "Close"],
					["DIV", "hidden sm:flex items-center gap-2", "Change type"],
					["DIV", "hidden md:flex items-center gap-2", "Filters"],
					["DIV", "flex items-center gap-2", "Actions"],
				],
			},
		);
	});

	it("draws the Search footer's top border from --cds-toolbar-line like upstream", async () =>
	{
		const dialog = await openPalette();
		const styles = readFileSync("src/styles/globals.css", "utf8");
		const panels = /:root\[data-cds-fizzy-lake~="panels"\]\s*\{([^}]*)\}/.exec(styles)?.[1] ?? "";

		expect(
			{
				className: footer(dialog)?.className,
				token: /--cds-toolbar-line:\s*1px;/.test(panels),
			},
		).toStrictEqual(
			{
				className:
					"border-t-[length:max(var(--cds-toolbar-line,0px),0.5px)] border-border bg-surface-popover py-2.5 pr-4 pl-5 pointer-coarse:hidden",
				token: true,
			},
		);
	});

	it("hides every footer keycap group on touch, like upstream's touch:hidden Shortcut", async () =>
	{
		const dialog = await openPalette();
		const groups = [...(footer(dialog)?.querySelectorAll("[data-palette-footer-hint] [data-cds=Shortcut]") ?? [])];

		expect(groups.map((group) => group.className)).toStrictEqual([
			"inline-flex shrink-0 items-center gap-[2px] text-caption [&:where(:root[dir=rtl]_:dir(rtl))]:flex-row-reverse touch:hidden",
			"inline-flex shrink-0 items-center gap-[2px] text-caption [&:where(:root[dir=rtl]_:dir(rtl))]:flex-row-reverse touch:hidden",
			"inline-flex shrink-0 items-center gap-[2px] text-caption [&:where(:root[dir=rtl]_:dir(rtl))]:flex-row-reverse touch:hidden",
			"inline-flex shrink-0 items-center gap-[2px] text-caption [&:where(:root[dir=rtl]_:dir(rtl))]:flex-row-reverse touch:hidden",
			"inline-flex shrink-0 items-center gap-[2px] text-caption [&:where(:root[dir=rtl]_:dir(rtl))]:flex-row-reverse touch:hidden",
		]);
	});

	it("← and → step through the type tabs and wrap when the query is empty", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const input = within(dialog).getByRole("combobox");
		const selectedTab = () =>
			within(dialog).getByRole(
				"tab",
				{
					selected: true,
				},
			).textContent;

		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);
		const afterRight = selectedTab();
		fireEvent.keyDown(
			input,
			{
				key: "ArrowLeft",
				code: "ArrowLeft",
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowLeft",
				code: "ArrowLeft",
			},
		);

		expect(
			{
				afterRight,
				afterWrap: selectedTab(),
				card: within(dialog).queryByRole(
					"menu",
					{
						name: "Actions",
					},
				),
			},
		).toStrictEqual(
			{
				afterRight: "Artifacts",
				afterWrap: "Files",
				card: null,
			},
		);
	});

	it("a held → stops at the last tab instead of wrapping", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const input = within(dialog).getByRole("combobox");
		const selectedTab = () =>
			within(dialog).getByRole(
				"tab",
				{
					selected: true,
				},
			).textContent;
		for (let index = 0; index < 4; index++)
			fireEvent.keyDown(
				input,
				{
					key: "ArrowRight",
					code: "ArrowRight",
				},
			);
		const start = selectedTab();

		for (let index = 0; index < 5; index++)
		{
			fireEvent.keyDown(
				input,
				{
					key: "ArrowRight",
					code: "ArrowRight",
					repeat: true,
				},
			);
		}
		const afterFive = selectedTab();
		for (let index = 0; index < 10; index++)
		{
			fireEvent.keyDown(
				input,
				{
					key: "ArrowRight",
					code: "ArrowRight",
					repeat: true,
				},
			);
		}

		expect(
			{
				start,
				afterFive,
				afterFifteen: selectedTab(),
			},
		).toStrictEqual(
			{
				start: "Scheduled",
				afterFive: "Files",
				afterFifteen: "Files",
			},
		);
	});

	it("a held arrow with text, or an arrow during IME composition, never steps", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		const selectedTab = () =>
			within(dialog).getByRole(
				"tab",
				{
					selected: true,
				},
			).textContent;

		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
				keyCode: 229,
			},
		);
		const afterComposing = selectedTab();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "do",
				},
			},
		);
		input.setSelectionRange(2, 2);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
				repeat: true,
			},
		);

		expect(
			{
				afterComposing,
				afterRepeat: selectedTab(),
			},
		).toStrictEqual(
			{
				afterComposing: "All",
				afterRepeat: "All",
			},
		);
	});

	it("Backspace or Delete in an empty query returns a non-All tab to All", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const input = within(dialog).getByRole("combobox");
		const selectedTab = () =>
			within(dialog).getByRole(
				"tab",
				{
					selected: true,
				},
			).textContent;

		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);
		const backspaceNotPrevented = fireEvent.keyDown(
			input,
			{
				key: "Backspace",
				code: "Backspace",
			},
		);
		const afterBackspace = selectedTab();
		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);
		const deleteNotPrevented = fireEvent.keyDown(
			input,
			{
				key: "Delete",
				code: "Delete",
			},
		);

		expect(
			{
				backspaceNotPrevented,
				afterBackspace,
				deleteNotPrevented,
				afterDelete: selectedTab(),
			},
		).toStrictEqual(
			{
				backspaceNotPrevented: false,
				afterBackspace: "All",
				deleteNotPrevented: false,
				afterDelete: "All",
			},
		);
	});

	it("Backspace keeps the tab when held, when the query has text, during IME composition, or in Compose", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		const selectedTab = () =>
			within(dialog).getByRole(
				"tab",
				{
					selected: true,
				},
			).textContent;
		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);

		const repeatNotPrevented = fireEvent.keyDown(
			input,
			{
				key: "Backspace",
				code: "Backspace",
				repeat: true,
			},
		);
		const afterRepeat = selectedTab();
		fireEvent.keyDown(
			input,
			{
				key: "Backspace",
				code: "Backspace",
				keyCode: 229,
			},
		);
		const afterComposing = selectedTab();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "a",
				},
			},
		);
		const textNotPrevented = fireEvent.keyDown(
			input,
			{
				key: "Backspace",
				code: "Backspace",
			},
		);
		const afterText = selectedTab();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		// An empty Compose Backspace drops back to Search without also popping the type tab.
		fireEvent.keyDown(
			composer,
			{
				key: "Backspace",
				code: "Backspace",
			},
		);
		await within(dialog).findByRole(
			"tab",
			{
				name: "Artifacts",
			},
		);

		expect(
			{
				repeatNotPrevented,
				afterRepeat,
				afterComposing,
				textNotPrevented,
				afterText,
				afterCompose: selectedTab(),
			},
		).toStrictEqual(
			{
				repeatNotPrevented: true,
				afterRepeat: "Artifacts",
				afterComposing: "Artifacts",
				textNotPrevented: true,
				afterText: "Artifacts",
				afterCompose: "Artifacts",
			},
		);
	});

	it("draws upstream's ghost pill on the active and hovered tabs and roves tabindex to the active one", async () =>
	{
		const dialog = await openPalette();
		const tabs = within(dialog).getAllByRole("tab");
		const pillClasses = [
			"relative",
			"isolate",
			"cursor-pointer",
			"before:absolute",
			"before:inset-y-0",
			"before:inset-x-px",
			"before:rounded-control-sm",
			"before:-z-[1]",
			"before:transition-shadow",
			"before:duration-[60ms]",
			"data-[active]:text-primary",
			"data-[active]:before:bg-fill-ghost-hover",
			"[&:not([data-active])]:hover:text-secondary",
			"[&:not([data-active])]:hover:before:bg-fill-ghost-hover",
			"focus-visible:before:shadow-focus",
			"focus-visible:outline-hidden",
			"font-control",
		];
		const tablist = within(dialog)
			.getByRole(
				"tablist",
				{
					name: "Type",
				},
			)
			.className.split(" ");

		expect(
			{
				roving: tabs.map((tab) => [tab.textContent, tab.getAttribute("data-active"), tab.tabIndex]),
				missingPill: tabs.flatMap((tab) =>
					pillClasses.filter((name) => !tab.className.split(" ").includes(name)),
				),
				hoverPrimary: tabs.filter((tab) => tab.className.split(" ").includes("hover:text-primary")).length,
				edgePills: [
					tablist.includes("data-[orientation=horizontal]:[&>[role=tab]:first-child]:before:start-0"),
					tablist.includes("data-[orientation=horizontal]:[&>[role=tab]:last-child]:before:end-0"),
				],
				tablistFontSans: tablist.includes("font-sans"),
			},
		).toStrictEqual(
			{
				roving: [
					["All", "", 0],
					["Artifacts", null, -1],
					["Code", null, -1],
					["Projects", null, -1],
					["Scheduled", null, -1],
					["Plans", null, -1],
					["Memories", null, -1],
					["Files", null, -1],
				],
				missingPill: [],
				hoverPrimary: 0,
				edgePills: [true, true],
				tablistFontSans: true,
			},
		);
	});

	it("wraps the tablist in upstream's cds Tabs root > size contents > scroll-pager scroller, inside the presentation scroller", async () =>
	{
		const dialog = await openPalette();
		const tablist = within(dialog).getByRole(
			"tablist",
			{
				name: "Type",
			},
		);
		const root = tablist.closest<HTMLElement>('[data-cds="Tabs"]');
		const size = tablist.parentElement?.parentElement;
		const pager = tablist.parentElement;

		expect(
			{
				rootClass: root?.className,
				rootOrientation: root?.getAttribute("data-orientation"),
				rootInScroller: root?.parentElement?.getAttribute("role"),
				size: [size?.getAttribute("data-size"), size?.className],
				pager: [pager?.getAttribute("data-cds-part"), pager?.className],
				sizeParentIsRoot: size?.parentElement === root,
				tablistMinWMax: tablist.classList.contains("min-w-max"),
			},
		).toStrictEqual(
			{
				rootClass: "min-w-max",
				rootOrientation: "horizontal",
				rootInScroller: "presentation",
				size: ["sm", "contents"],
				pager: ["scroll-pager-scroller", "contents"],
				sizeParentIsRoot: true,
				tablistMinWMax: false,
			},
		);
	});

	it("carries Base UI's orientation, activation-direction, size, disabled and composite-active attributes", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const input = within(dialog).getByRole("combobox");
		const tablist = within(dialog).getByRole(
			"tablist",
			{
				name: "Type",
			},
		);
		const root = tablist.closest<HTMLElement>('[data-cds="Tabs"]');
		const tabs = () => within(dialog).getAllByRole("tab");
		const directions = () => [
			root?.getAttribute("data-activation-direction"),
			tablist.getAttribute("data-activation-direction"),
			...new Set(tabs().map((tab) => tab.getAttribute("data-activation-direction"))),
		];
		const atOpen =
		{
			orientation: [
				root?.getAttribute("data-orientation"),
				tablist.getAttribute("data-orientation"),
				...new Set(tabs().map((tab) => tab.getAttribute("data-orientation"))),
			],
			directions: directions(),
			ariaDisabled: [...new Set(tabs().map((tab) => tab.getAttribute("aria-disabled")))],
			tablistSize: tablist.getAttribute("data-size"),
			compositeActive: tabs().map((tab) => tab.getAttribute("data-composite-item-active")),
		};

		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);
		const afterRight =
		{
			directions: directions(),
			compositeActive: tabs().map((tab) => tab.getAttribute("data-composite-item-active")),
		};
		fireEvent.keyDown(
			input,
			{
				key: "Backspace",
				code: "Backspace",
			},
		);

		expect(
			{
				atOpen,
				afterRight,
				afterBackspace: directions(),
			},
		).toStrictEqual(
			{
				atOpen:
				{
					orientation: ["horizontal", "horizontal", "horizontal"],
					directions: ["none", "none", "none"],
					ariaDisabled: ["false"],
					tablistSize: "sm",
					compositeActive: ["", null, null, null, null, null, null, null],
				},
				afterRight:
				{
					directions: ["right", "right", "right"],
					compositeActive: [null, "", null, null, null, null, null, null],
				},
				afterBackspace: ["left", "left", "left"],
			},
		);
	});

	it("wraps the tablist in upstream's Filters group and hidden-scrollbar scroller", async () =>
	{
		const dialog = await openPalette();
		const tablist = within(dialog).getByRole(
			"tablist",
			{
				name: "Type",
			},
		);
		const scroller = tablist.closest('[role="presentation"]');
		const group = scroller?.parentElement;
		const sorted = (element: Element | null | undefined) => element?.className.split(" ").toSorted() ?? [];

		expect(
			{
				scroller: [scroller?.getAttribute("role"), sorted(scroller)],
				group: [
					group?.getAttribute("role"),
					group?.getAttribute("aria-label"),
					group?.getAttribute("data-palette-own-keys"),
					sorted(group),
				],
				tablist: sorted(tablist).filter((name) => /^(-?m[tbxy]?|p[xytb]?)-|overflow/.test(name)),
			},
		).toStrictEqual(
			{
				scroller: [
					"presentation",
					[
						"-mx-6",
						"-my-2",
						"min-w-0",
						"overflow-x-auto",
						"overscroll-x-contain",
						"px-6",
						"py-2",
						"scroll-px-6",
						"[scrollbar-width:none]",
					].toSorted(),
				],
				group: ["group", "Filters", "", ["flow-root", "pb-[0.9rem]", "relative", "-mt-1.5", "px-6"].toSorted()],
				tablist: [],
			},
		);
	});

	it("scrolls the selected tab into the strip, keeping the scroller's padding as a margin", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");
		const scroller = within(dialog)
			.getByRole(
				"tablist",
				{
					name: "Type",
				},
			)
			.closest<HTMLElement>('[role="presentation"]')!;
		const files = within(dialog).getByRole(
			"tab",
			{
				name: "Files",
			},
		);
		let scrollLeft = 0;
		Object.defineProperty(
			scroller,
			"scrollLeft",
			{
				configurable: true,
				get: () => scrollLeft,
				set: (next: number) =>
				{
					scrollLeft = next;
				},
			},
		);
		scroller.style.paddingLeft = "24px";
		scroller.getBoundingClientRect = () =>
			DOMRect.fromRect(
				{
					x: 0,
					y: 0,
					width: 390,
					height: 44,
				},
			);
		files.getBoundingClientRect = () =>
			DOMRect.fromRect(
				{
					x: 600,
					y: 8,
					width: 50,
					height: 28,
				},
			);

		fireEvent.keyDown(
			input,
			{
				key: "ArrowLeft",
				code: "ArrowLeft",
			},
		);

		expect(
			{
				selected: within(dialog).getByRole(
					"tab",
					{
						selected: true,
					},
				).textContent,
				scrollLeft,
			},
		).toStrictEqual(
			{
				selected: "Files",
				scrollLeft: 650 - (390 - 24),
			},
		);
	});

	it("maps a vertical wheel to horizontal strip scrolling, mirrored in RTL, and cancels mousedown on the strip", async () =>
	{
		const dialog = await openPalette();
		const scroller = within(dialog)
			.getByRole(
				"tablist",
				{
					name: "Type",
				},
			)
			.closest<HTMLElement>('[role="presentation"]')!;
		let scrollLeft = 100;
		Object.defineProperty(
			scroller,
			"scrollLeft",
			{
				configurable: true,
				get: () => scrollLeft,
				set: (next: number) =>
				{
					scrollLeft = next;
				},
			},
		);

		fireEvent.wheel(
			scroller,
			{
				deltaX: 0,
				deltaY: 40,
			},
		);
		const ltr = scrollLeft;
		fireEvent.wheel(
			scroller,
			{
				deltaX: 5,
				deltaY: 40,
			},
		);
		const horizontal = scrollLeft;
		scroller.style.direction = "rtl";
		fireEvent.wheel(
			scroller,
			{
				deltaX: 0,
				deltaY: 40,
			},
		);
		const rtl = scrollLeft;

		expect(
			{
				ltr,
				horizontal,
				rtl,
				mouseDownAllowed: fireEvent.mouseDown(scroller),
			},
		).toStrictEqual(
			{
				ltr: 140,
				horizontal: 140,
				rtl: 100,
				mouseDownAllowed: false,
			},
		);
	});

	it("leaves ← and → to the caret when it is inside the query", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		fireEvent.change(
			input,
			{
				target:
				{
					value: "auth",
				},
			},
		);
		input.setSelectionRange(2, 2);

		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowLeft",
				code: "ArrowLeft",
			},
		);

		expect(
			within(dialog).getByRole(
				"tab",
				{
					selected: true,
				},
			).textContent,
		).toBe("All");
	});

	it("⌥⏎ opens the selected session row's actions card focused on Open", async () =>
	{
		const dialog = await openPalette();
		const row = await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);

		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Enter",
				code: "Enter",
				altKey: true,
			},
		);

		// The card is portaled out of the palette, as upstream's cds Menu.
		const card = await screen.findByRole(
			"menu",
			{
				name: "Actions",
			},
		);
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(
				within(card).getByRole(
					"menuitem",
					{
						name: "Open",
					},
				),
			);
		});
		expect(
			{
				keyShortcuts: row.getAttribute("aria-keyshortcuts"),
				dialogOpen:
					screen.queryByRole(
						"dialog",
						{
							name: "Search",
						},
					) === dialog,
			},
		).toStrictEqual(
			{
				keyShortcuts: "Alt+Enter",
				dialogOpen: true,
			},
		);
	});

	it("shows the empty view's New session row without keycaps, as upstream does", async () =>
	{
		const dialog = await openPalette();
		const row = await within(dialog).findByRole(
			"option",
			{
				name: /^New session/,
			},
		);

		expect(
			{
				keyShortcuts: row.getAttribute("aria-keyshortcuts"),
				kbd: row.querySelectorAll("kbd").length,
				text: row.textContent,
			},
		).toStrictEqual(
			{
				keyShortcuts: null,
				kbd: 0,
				text: "New session",
			},
		);
	});

	it("wraps empty-view labels in upstream's single plain run span", async () =>
	{
		const dialog = await openPalette();
		const labelHtml = (label: string) =>
			[...dialog.querySelectorAll("[cmdk-item] [data-palette-label]")].find(
				(element) => element.textContent === label,
			)?.innerHTML;

		expect(
			{
				action: labelHtml("New session"),
				session: labelHtml("Refactor auth module"),
			},
		).toStrictEqual(
			{
				action: "<span>New session</span>",
				session: "<span>Refactor auth module</span>",
			},
		);
	});

	it("closes on Escape", async () =>
	{
		const dialog = await openPalette();

		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Escape",
				code: "Escape",
			},
		);

		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
	});

	describe("exit copy (upstream KN + km)", () =>
	{
		let finishes: Array<() => void> = [];

		beforeEach(() =>
		{
			finishes = [];
			Object.defineProperty(
				HTMLElement.prototype,
				"animate",
				{
					configurable: true,
					writable: true,
					value: () =>
					{
						let finish = () =>
						{
						};
						const finished = new Promise<void>((resolve) =>
						{
							finish = resolve;
						});
						finishes.push(finish);
						return {
							finished,
						};
					},
				},
			);
			Object.defineProperty(
				HTMLElement.prototype,
				"getAnimations",
				{
					configurable: true,
					writable: true,
					value: () => [],
				},
			);
			vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
				{
					top: 111,
					left: 300,
					width: 672,
					height: 262,
					bottom: 373,
					right: 972,
					x: 300,
					y: 111,
					toJSON: () => ({}),
				},
			);
		});

		afterEach(() =>
		{
			Reflect.deleteProperty(HTMLElement.prototype, "animate");
			Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");
			setKeyboardShortcutsOpen(false);
		});

		function exitLayers()
		{
			return [...document.body.querySelectorAll<HTMLElement>(":scope > [data-palette-exit-copy]")];
		}

		it("leaves an inert copy of the closed palette fading in its place", async () =>
		{
			const dialog = await openPalette();
			// The copy's safety timer runs on a fake clock: a loaded machine must not let it remove the copy before the look.
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			try
			{
				fireEvent.keyDown(
					within(dialog).getByRole("combobox"),
					{
						key: "Escape",
						code: "Escape",
					},
				);

				// vi.waitFor polls on the real clock, unlike RTL's waitFor (which also waits on the faked setTimeout).
				await vi.waitFor(() =>
				{
					expect(screen.queryByRole("dialog")).toBeNull();
				});
				const layers = exitLayers();
				const panel = layers[0]?.lastElementChild;
				expect(
					{
						layers: layers.length,
						layerClass: layers[0]?.className,
						palette: ["fixed", "z-[140]"].filter((name) => dialog.classList.contains(name)),
						layerChildren: layers.map((layer) => layer.childElementCount),
						panelIsCopy:
							panel?.hasAttribute("data-command-palette") === false &&
							panel.querySelector("[data-palette-recede-card]") !== null,
						hidden: layers[0]?.getAttribute("aria-hidden"),
						animations: finishes.length,
					},
				).toStrictEqual(
					{
						layers: 1,
						layerClass: "fixed inset-0 z-[140] pointer-events-none",
						palette: ["fixed", "z-[140]"],
						layerChildren: [2],
						panelIsCopy: true,
						hidden: "true",
						animations: 2,
					},
				);
			}
			finally
			{
				vi.useRealTimers();
			}
		});

		it("drops a still-fading copy when the palette reopens", async () =>
		{
			const composer = await renderPalette();
			const dialog = await pressOpen(composer);
			fireEvent.keyDown(
				within(dialog).getByRole("combobox"),
				{
					key: "Escape",
					code: "Escape",
				},
			);
			await waitFor(() =>
			{
				expect(exitLayers()).toHaveLength(1);
			});

			await pressOpen(composer);

			expect(exitLayers()).toStrictEqual([]);
		});

		it("drops a still-fading copy and its safety timer when the palette unmounts", async () =>
		{
			const dialog = await openPalette();
			fireEvent.keyDown(
				within(dialog).getByRole("combobox"),
				{
					key: "Escape",
					code: "Escape",
				},
			);
			await waitFor(() =>
			{
				expect(exitLayers()).toHaveLength(1);
			});
			const clearTimeout = vi.spyOn(window, "clearTimeout");

			cleanup();

			expect(
				{
					layers: exitLayers(),
					cleared: clearTimeout.mock.calls.length > 0,
				},
			).toStrictEqual(
				{
					layers: [],
					cleared: true,
				},
			);
		});

		it("hands the scrim to the Keyboard shortcuts dialog opened 100ms after the close", async () =>
		{
			const dialog = await openPalette();
			fireEvent.change(
				within(dialog).getByRole("combobox"),
				{
					target:
					{
						value: "keyboard shortcuts",
					},
				},
			);

			const option = await within(dialog).findByRole("option", byLabel(/^Keyboard shortcuts/));
			// The 100ms hand-off runs on a fake clock: a loaded machine must not let it fire before the first look.
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			try
			{
				fireEvent.click(option);
				const closed =
				{
					layers: exitLayers().map((layer) => layer.childElementCount),
					open: getKeyboardShortcutsOpen(),
				};
				act(() =>
				{
					vi.advanceTimersByTime(100);
				});

				expect(
					{
						closed,
						open: getKeyboardShortcutsOpen(),
					},
				).toStrictEqual(
					{
						closed:
						{
							layers: [1, 1],
							open: false,
						},
						open: true,
					},
				);
			}
			finally
			{
				vi.useRealTimers();
			}
		});

		it("hands the scrim to Settings opened 100ms after a settings row closes the palette", async () =>
		{
			const dialog = await openPalette([], "/session/s-current");
			fireEvent.change(
				within(dialog).getByRole("combobox"),
				{
					target:
					{
						value: "code",
					},
				},
			);

			const option = await within(dialog).findByRole("option", byLabel("Settings → Code"));
			// The 100ms hand-off runs on a fake clock: a loaded machine must not let it fire before the first look.
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			let closed;
			try
			{
				fireEvent.click(option);
				closed =
				{
					layers: exitLayers().map((layer) => layer.childElementCount),
					hash: currentRouter?.state.location.hash,
				};
				act(() =>
				{
					vi.advanceTimersByTime(100);
				});
			}
			finally
			{
				vi.useRealTimers();
			}

			expect(closed).toStrictEqual(
				{
					layers: [1, 1],
					hash: "",
				},
			);
			await waitFor(() =>
			{
				expect(currentRouter?.state.location.hash).toBe("settings/claude-code");
			});
		});
	});

	it("vanishes on the closing frame like upstream's m8: hidden popup, transition-free backdrop exit", async () =>
	{
		const dialog = await openPalette();
		const backdrop = document.querySelector(".bg-backdrop");

		expect(
			{
				popup: dialog.className.split(" ").includes("data-[ending-style]:hidden"),
				backdrop: ["data-[ending-style]:opacity-0", "data-[ending-style]:transition-none"].map((name) =>
					backdrop?.className.split(" ").includes(name),
				),
			},
		).toStrictEqual(
			{
				popup: true,
				backdrop: [true, true],
			},
		);
	});

	it("Escape returns focus to the opener", async () =>
	{
		const composer = await renderPalette();
		const dialog = await pressOpen(composer);

		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Escape",
				code: "Escape",
			},
		);

		await waitFor(() =>
		{
			expect(document.activeElement).toBe(composer);
		});
	});

	it("auto-closes on a route change without returning focus to the opener (upstream A7)", async () =>
	{
		const composer = await renderPalette();
		await pressOpen(composer);

		await navigateAway("/routines");

		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		expect(document.activeElement === composer).toBe(false);
	});

	it("keeps short Search text through a route change but closes when another dialog opens", async () =>
	{
		const dialog = await openPalette();
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "abc",
				},
			},
		);

		await navigateAway("/routines");
		const afterRoute = screen.queryByRole("dialog") !== null;
		const other = await openOtherDialog();

		await waitFor(() =>
		{
			expect(
				{
					afterRoute,
					afterDialog: screen.queryByRole("dialog"),
				},
			).toStrictEqual(
				{
					afterRoute: true,
					afterDialog: null,
				},
			);
		});
		other.remove();
	});

	it("holds a Compose draft through route changes and other dialogs", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		const dialog = await openPalette();
		fireEvent.change(
			await within(dialog).findByRole(
				"combobox",
				{
					name: "Write a message…",
				},
			),
			{
				target:
				{
					value: "hi",
				},
			},
		);

		await navigateAway("/routines");
		const other = await openOtherDialog();

		expect(dialog.isConnected && dialog.hasAttribute("data-open")).toBe(true);
		other.remove();
	});

	it("opening a session row closes without refocusing the opener, as upstream's Open", async () =>
	{
		const composer = await renderPalette();
		const dialog = await pressOpen(composer);
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const focusSpy = vi.spyOn(composer, "focus");

		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Enter",
				code: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 50);
			});
		});
		expect(
			{
				path: currentRouter?.state.location.pathname,
				openerFocusCalls: focusSpy.mock.calls.length,
				openerFocused: document.activeElement === composer,
			},
		).toStrictEqual(
			{
				path: "/session/sess-1",
				openerFocusCalls: 0,
				openerFocused: false,
			},
		);
	});

	it("closes on the Close button", async () =>
	{
		const dialog = await openPalette();

		fireEvent.click(
			within(dialog).getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);

		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
	});

	it("toggles closed on a second ⌘K", async () =>
	{
		const dialog = await openPalette();

		pressK(
			within(dialog).getByRole("combobox"),
			{
				metaKey: true,
			},
		);

		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
	});

	it("does not open on Ctrl+K on mac", async () =>
	{
		const composer = await renderPalette();

		pressK(
			composer,
			{
				ctrlKey: true,
			},
		);

		await act(async () => {});
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("describes the Search combobox with upstream's hidden keys hint, dropped in Compose", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		const hint = document.getElementById("command-palette-keys-hint");

		expect(
			{
				describedBy: input.getAttribute("aria-describedby"),
				hidden: hint?.hidden,
				text: hint?.textContent,
			},
		).toStrictEqual(
			{
				describedBy: "command-palette-keys-hint",
				hidden: true,
				text: "Left and Right arrows change the type of result. Option+Enter opens actions for the highlighted result.",
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			{
				describedBy: composer.getAttribute("aria-describedby"),
				hint: document.getElementById("command-palette-keys-hint"),
			},
		).toStrictEqual(
			{
				describedBy: null,
				hint: null,
			},
		);
	});

	it("leads the Search and Compose list with upstream's sticky top scroll shadow and its covering mask", async () =>
	{
		const dialog = await openPalette();
		function lead()
		{
			const [shadow, mask] = [...(dialog.querySelector("[cmdk-list-sizer]")?.children ?? [])];
			return {
				shadowClass: shadow?.className,
				innerClass: shadow?.firstElementChild?.className,
				innerCount: shadow?.children.length,
				maskClass: mask?.className,
				maskChildren: mask?.children.length,
				ariaHidden: [shadow?.getAttribute("aria-hidden"), mask?.getAttribute("aria-hidden")],
			};
		}
		const expected =
		{
			shadowClass:
				"pointer-events-none sticky -top-2.5 z-1 -mx-2.5 -mt-2.5 -mb-2.5 h-2.5 shrink-0 overflow-hidden",
			innerClass:
				"absolute inset-x-0 bottom-full h-2.5 shadow-[0_2px_8px_color-mix(in_srgb,var(--cds-black)_6%,transparent)]",
			innerCount: 1,
			maskClass: "pointer-events-none relative z-2 -mx-2.5 h-2.5 shrink-0 bg-surface-popover",
			maskChildren: 0,
			ariaHidden: ["true", "true"],
		};
		const search = lead();

		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			{
				search,
				compose: lead(),
			},
		).toStrictEqual(
			{
				search: expected,
				compose: expected,
			},
		);
	});

	it("switches to Compose on Tab and keeps the text", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");
		fireEvent.change(
			input,
			{
				target:
				{
					value: "fix the parser",
				},
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);

		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		expect(
			{
				value: (composer as HTMLTextAreaElement).value,
				placeholder: composer.getAttribute("placeholder"),
				rows: composer.getAttribute("rows"),
				modeSwitch: within(dialog).queryByRole(
					"radiogroup",
					{
						name: "Search or compose",
					},
				),
			},
		).toStrictEqual(
			{
				value: "fix the parser",
				placeholder: "Write a message…",
				rows: "2",
				modeSwitch: null,
			},
		);

		fireEvent.keyDown(
			composer,
			{
				key: "Tab",
				code: "Tab",
			},
		);

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
	});

	it("moves single-line Search text into Compose and back again, emptying the view it leaves", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		fireEvent.change(
			input,
			{
				target:
				{
					value: "foo",
				},
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const inCompose = composer.value;
		fireEvent.keyDown(
			composer,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const search = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Search",
			},
		);

		expect(
			{
				inCompose,
				inSearch: search.value,
			},
		).toStrictEqual(
			{
				inCompose: "foo",
				inSearch: "foo",
			},
		);
	});

	it("keeps a multi-line Compose draft in Compose and shows Search's own empty text", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		const dialog = await openPalette();
		const composer = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "a\nb",
				},
			},
		);

		fireEvent.keyDown(
			composer,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const search = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Search",
			},
		);
		const inSearch = search.value;
		fireEvent.keyDown(
			search,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const back = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			{
				inSearch,
				inCompose: back.value,
			},
		).toStrictEqual(
			{
				inSearch: "",
				inCompose: "a\nb",
			},
		);
	});

	it("keeps each view's own draft when both have text", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		const dialog = await openPalette();
		const composer = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "a\nb",
				},
			},
		);
		fireEvent.keyDown(
			composer,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const search = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Search",
			},
		);
		fireEvent.change(
			search,
			{
				target:
				{
					value: "b",
				},
			},
		);
		fireEvent.keyDown(
			search,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composerAgain = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const inCompose = composerAgain.value;
		fireEvent.change(
			composerAgain,
			{
				target:
				{
					value: "a",
				},
			},
		);
		fireEvent.keyDown(
			composerAgain,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const searchAgain = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Search",
			},
		);
		const inSearch = searchAgain.value;
		fireEvent.keyDown(
			searchAgain,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const finalComposer = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			{
				inCompose,
				inSearch,
				finalCompose: finalComposer.value,
			},
		).toStrictEqual(
			{
				inCompose: "a\nb",
				inSearch: "b",
				finalCompose: "a",
			},
		);
	});

	it("toggles Compose on Shift+Tab like Tab, keeping the type and focus in the field", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");

		const notCancelled = fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
				shiftKey: true,
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		// The field takes focus in an effect after it mounts.
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(composer);
		});

		expect(
			{
				notCancelled,
				focused: document.activeElement === composer,
			},
		).toStrictEqual(
			{
				notCancelled: false,
				focused: true,
			},
		);

		fireEvent.keyDown(
			composer,
			{
				key: "Tab",
				code: "Tab",
				shiftKey: true,
			},
		);

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
	});

	it("ignores a repeated Tab but still cancels it", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");

		const tab = fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
				repeat: true,
			},
		);
		const shiftTab = fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
				shiftKey: true,
				repeat: true,
			},
		);

		expect(
			{
				tab,
				shiftTab,
				search:
					within(dialog).queryByRole(
						"combobox",
						{
							name: "Search",
						},
					) !== null,
			},
		).toStrictEqual(
			{
				tab: false,
				shiftTab: false,
				search: true,
			},
		);
	});

	it("ignores a Tab during IME composition", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");

		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
				keyCode: 229,
			},
		);

		expect(
			{
				search:
					within(dialog).queryByRole(
						"combobox",
						{
							name: "Search",
						},
					) !== null,
				stored: localStorage.getItem("cmdk-mode"),
			},
		).toStrictEqual(
			{
				search: true,
				stored: null,
			},
		);
	});

	it("falls back to Search on Backspace or Delete in an empty Compose without remembering it", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		const composerOutside = await renderPalette();
		const dialog = await pressOpen(composerOutside);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		const notCancelled = fireEvent.keyDown(
			composer,
			{
				key: "Backspace",
				code: "Backspace",
			},
		);
		const search = await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		const storedAfterBackspace = localStorage.getItem("cmdk-mode");

		pressK(
			search,
			{
				metaKey: true,
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		const reopened = await pressOpen(composerOutside);
		const reopenedComposer = await within(reopened).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		fireEvent.keyDown(
			reopenedComposer,
			{
				key: "Delete",
				code: "Delete",
			},
		);
		await within(reopened).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);

		expect(
			{
				notCancelled,
				storedAfterBackspace,
				stored: localStorage.getItem("cmdk-mode"),
			},
		).toStrictEqual(
			{
				notCancelled: false,
				storedAfterBackspace: "compose",
				stored: "compose",
			},
		);
	});

	it("keeps Compose on a held Backspace, an IME Backspace or a Backspace with text", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		const dialog = await openPalette();
		const composer = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		const repeat = fireEvent.keyDown(
			composer,
			{
				key: "Backspace",
				code: "Backspace",
				repeat: true,
			},
		);
		const ime = fireEvent.keyDown(
			composer,
			{
				key: "Backspace",
				code: "Backspace",
				keyCode: 229,
			},
		);
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "a",
				},
			},
		);
		const withText = fireEvent.keyDown(
			composer,
			{
				key: "Backspace",
				code: "Backspace",
			},
		);

		expect(
			{
				repeat,
				ime,
				withText,
				compose:
					within(dialog).queryByRole(
						"combobox",
						{
							name: "Write a message…",
						},
					) !== null,
			},
		).toStrictEqual(
			{
				repeat: true,
				ime: true,
				withText: true,
				compose: true,
			},
		);
	});

	it("leaves Alt+Tab and Alt+Shift+Tab alone", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");

		const altTab = fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
				altKey: true,
			},
		);
		const altShiftTab = fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
				altKey: true,
				shiftKey: true,
			},
		);

		expect(
			{
				altTab,
				altShiftTab,
				search:
					within(dialog).queryByRole(
						"combobox",
						{
							name: "Search",
						},
					) !== null,
			},
		).toStrictEqual(
			{
				altTab: true,
				altShiftTab: true,
				search: true,
			},
		);
	});

	it("paints the Compose field with the upstream fill-field and cds shadow-panel-sm", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const field = composer.parentElement?.querySelector(":scope > [aria-hidden='true'].absolute");

		expect(field?.className).toBe(
			"pointer-events-none absolute inset-1.5 rounded-composer bg-fill-field shadow-panel-sm-cds",
		);
	});

	it("matches upstream's Compose shell geometry: no divider, hidden list, borderless footer", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const inputRow = composer.parentElement;

		expect(
			{
				divider: dialog.querySelector("[data-palette-divider]") !== null,
				listHidden: dialog.querySelector("[cmdk-list]")?.classList.contains("hidden"),
				header: inputRow?.parentElement?.className,
				footer: footer(dialog)?.className,
				paperclip: within(dialog)
					.getByRole(
						"button",
						{
							name: "Add files or photos",
						},
					)
					.classList.contains("-ms-3"),
			},
		).toStrictEqual(
			{
				divider: false,
				listHidden: true,
				header: "flex-shrink-0 pb-1 pointer-coarse:pb-0",
				footer: "bg-surface-popover pr-4 pb-2.5 pl-5 pointer-coarse:hidden",
				paperclip: true,
			},
		);
	});

	it("puts upstream's flat Compose button row straight in the input row, with 8px icon buttons", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const inputRow = composer.parentElement;
		const send = within(dialog).getByRole(
			"button",
			{
				name: "Send",
			},
		);
		const paperclip = within(dialog).getByRole(
			"button",
			{
				name: "Add files or photos",
			},
		);
		const row = send.closest(".basis-full.justify-between");

		expect(
			{
				row: row?.className,
				rowParentIsInputRow: row?.parentElement === inputRow,
				fileInputParentIsInputRow: dialog.querySelector("input[type=file]")?.parentElement === inputRow,
				wrapper: dialog.querySelector(".pr-1\\.5.flex-col") !== null,
				// The cds Button's own radius, 8px by default.
				sendRadius: [
					send.classList.contains("rounded-[var(--upstream-radius)]"),
					send.classList.contains("rounded-r7"),
				],
				paperclipRadius: [
					paperclip.classList.contains("rounded-r6"),
					paperclip.classList.contains("rounded-r7"),
				],
			},
		).toStrictEqual(
			{
				row: "relative flex basis-full items-center justify-between",
				rowParentIsInputRow: true,
				fileInputParentIsInputRow: true,
				wrapper: false,
				sendRadius: [true, false],
				paperclipRadius: [true, false],
			},
		);
	});

	it("keeps the Search divider (upstream's 1px --cds-toolbar-line, 0.5px without it), visible list and bordered footer", async () =>
	{
		const dialog = await openPalette();

		expect(
			{
				divider: dialog.querySelector("[data-palette-divider]")?.className,
				listHidden: dialog.querySelector("[cmdk-list]")?.classList.contains("hidden"),
				footer: footer(dialog)?.className,
			},
		).toStrictEqual(
			{
				divider:
					"border-t-[length:var(--cds-toolbar-line,0px)] border-[color:var(--color-border-line-muted)] h-[calc(0.5px_-_min(var(--cds-toolbar-line,0px),0.5px))] w-full bg-border-line-muted bg-clip-padding",
				listHidden: false,
				footer: "border-t-[length:max(var(--cds-toolbar-line,0px),0.5px)] border-border bg-surface-popover py-2.5 pr-4 pl-5 pointer-coarse:hidden",
			},
		);
	});

	it("forces Search mode on ⇧⌘K", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		pressK(
			composer,
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
	});

	it("opens in Search mode on ⇧⌘K", async () =>
	{
		const composer = await renderPalette();

		pressK(
			composer,
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);

		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Search",
			},
		);
		within(dialog).getByRole(
			"combobox",
			{
				name: "Search",
			},
		);
	});

	it("keeps the palette open on a second ⇧⌘K", async () =>
	{
		const composer = await renderPalette();
		pressK(
			composer,
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Search",
			},
		);

		pressK(
			within(dialog).getByRole("combobox"),
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);

		await act(async () => {});
		expect(
			screen.getByRole(
				"dialog",
				{
					name: "Search",
				},
			),
		).toBe(dialog);
	});

	it("does not run the ⌘K toggle on ⇧⌘K", async () =>
	{
		const dialog = await openPalette();

		pressK(
			within(dialog).getByRole("combobox"),
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);

		await act(async () => {});
		expect(
			screen.getByRole(
				"dialog",
				{
					name: "Search",
				},
			),
		).toBe(dialog);
	});

	it("does not open on Ctrl+Shift+K on mac", async () =>
	{
		const composer = await renderPalette();

		pressK(
			composer,
			{
				ctrlKey: true,
				shiftKey: true,
				key: "K",
			},
		);

		await act(async () => {});
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("forces Search on ⇧⌘K without overwriting the remembered Compose tab", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		fireEvent.keyDown(
			composer,
			{
				key: "Escape",
				code: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		const outside = screen.getByRole(
			"textbox",
			{
				name: "Composer",
			},
		);

		pressK(
			outside,
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);
		const searchDialog = await screen.findByRole(
			"dialog",
			{
				name: "Search",
			},
		);
		const searchInput = await within(searchDialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		fireEvent.keyDown(
			searchInput,
			{
				key: "Escape",
				code: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		const reopened = await pressOpen(outside);
		await within(reopened).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
	});

	it("remembers the tab in localStorage cmdk-mode and ⇧⌘K leaves it alone", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const afterTab = localStorage.getItem("cmdk-mode");

		pressK(
			composer,
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		const afterSearch = localStorage.getItem("cmdk-mode");

		// The ⌘K open still remembers, so switches after the inner ⇧⌘K are stored.
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const afterSearchTab = localStorage.getItem("cmdk-mode");
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);

		expect(
			{
				afterTab,
				afterSearch,
				afterSearchTab,
				afterSecondSearchTab: localStorage.getItem("cmdk-mode"),
			},
		).toStrictEqual(
			{
				afterTab: "compose",
				afterSearch: "compose",
				afterSearchTab: "compose",
				afterSecondSearchTab: "search",
			},
		);
	});

	it("does not remember a tab switch when ⇧⌘K opened the palette from closed", async () =>
	{
		const outside = await renderPalette();
		pressK(
			outside,
			{
				metaKey: true,
				shiftKey: true,
				key: "K",
			},
		);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Search",
			},
		);
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(localStorage.getItem("cmdk-mode")).toBeNull();
	});

	it("opens in the stored Compose tab on a fresh load", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");

		const dialog = await openPalette();

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
	});

	describe("phone opens Search (upstream Wg: touch && width < 40rem, latched per open)", () =>
	{
		const TOUCH = "(pointer: coarse), (hover: none)";
		const NARROW = "(width < 40rem)";

		function stubMedia(matching: readonly string[])
		{
			vi.stubGlobal("matchMedia", (query: string) => (
			{
				matches: matching.includes(query),
				media: query,
				addEventListener()
				{
				},
				removeEventListener()
				{
				},
			}));
		}

		function viewOf(dialog: HTMLElement)
		{
			return {
				input: within(dialog).getByRole("combobox").getAttribute("placeholder"),
				send:
					within(dialog).queryByRole(
						"button",
						{
							name: "Send",
						},
					) !== null,
				viewHint: footer(dialog)?.querySelector("[aria-keyshortcuts=Tab]")?.textContent ?? null,
				stored: localStorage.getItem("cmdk-mode"),
			};
		}

		it("opens Search with a remembered Compose, swallows Tab and drops the Compose view hint", async () =>
		{
			stubMedia([TOUCH, NARROW]);
			localStorage.setItem("cmdk-mode", "compose");
			const dialog = await openPalette();
			const opened = viewOf(dialog);

			const tab = fireEvent.keyDown(
				within(dialog).getByRole("combobox"),
				{
					key: "Tab",
					code: "Tab",
				},
			);

			expect(
				{
					opened,
					tabAllowed: tab,
					afterTab: viewOf(dialog),
				},
			).toStrictEqual(
				{
					opened:
					{
						input: "Search",
						send: false,
						viewHint: null,
						stored: "compose",
					},
					tabAllowed: false,
					afterTab:
					{
						input: "Search",
						send: false,
						viewHint: null,
						stored: "compose",
					},
				},
			);
		});

		it.each([
			["touch only", [TOUCH]],
			["narrow only", [NARROW]],
		])("keeps the remembered Compose for %s", async (_label, matching) =>
		{
			stubMedia(matching);
			localStorage.setItem("cmdk-mode", "compose");

			const dialog = await openPalette();

			await within(dialog).findByRole(
				"combobox",
				{
					name: "Write a message…",
				},
			);
		});

		it("holds the latch until the next open", async () =>
		{
			stubMedia([TOUCH, NARROW]);
			localStorage.setItem("cmdk-mode", "compose");
			const dialog = await openPalette();
			stubMedia([]);
			const input = within(dialog).getByRole("combobox");
			fireEvent.change(
				input,
				{
					target:
					{
						value: "x",
					},
				},
			);
			const whileOpen = viewOf(dialog).input;

			pressK(
				input,
				{
					metaKey: true,
				},
			);
			await waitFor(() =>
			{
				expect(screen.queryByRole("dialog")).toBeNull();
			});
			const reopened = await pressOpen(document.body);

			expect(
				{
					whileOpen,
					reopened: within(reopened).getByRole("combobox").getAttribute("placeholder"),
				},
			).toStrictEqual(
				{
					whileOpen: "Search",
					reopened: "Write a message…",
				},
			);
		});
	});

	it("follows a tab switch made in another tab", async () =>
	{
		const opener = await renderPalette();
		act(() =>
		{
			localStorage.setItem("cmdk-mode", "compose");
			window.dispatchEvent(
				new StorageEvent(
					"storage",
					{
						key: "cmdk-mode",
						newValue: "compose",
					},
				),
			);
		});

		const dialog = await pressOpen(opener);

		expect(
			{
				composer: within(dialog).getByRole("combobox").getAttribute("placeholder"),
				stored: localStorage.getItem("cmdk-mode"),
			},
		).toStrictEqual(
			{
				composer: "Write a message…",
				stored: "compose",
			},
		);
	});

	it("ignores an unknown stored cmdk-mode", async () =>
	{
		localStorage.setItem("cmdk-mode", "bogus");

		const dialog = await openPalette();

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
	});

	it("shows only the start rows and a Send footer in Compose", async () =>
	{
		const dialog = await openPalette([
			recentSession("s-1", "Settings page refactor"),
			recentSession("s-2", "Blocked one", "blocked"),
		]);
		const input = within(dialog).getByRole("combobox");
		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		fireEvent.change(
			composer,
			{
				target:
				{
					value: "Settings",
				},
			},
		);

		await waitFor(() =>
		{
			expect(
				{
					groups: groupLabels(dialog),
					results: within(dialog).queryByRole(
						"group",
						{
							name: "Search results",
						},
					),
					tabs: within(dialog).queryByRole(
						"tablist",
						{
							name: "Type",
						},
					),
					footer: footer(dialog)?.textContent,
				},
			).toStrictEqual(
				{
					groups: [["Quick actions", ["New session“Settings”"]]],
					results: null,
					tabs: null,
					footer: "Send⏎EnterAdd files or photos⌘Command\u00a0USearchTab",
				},
			);
		});
	});

	it("gives Compose upstream's footer: Send ⏎, Add files or photos ⌘U and a Search Tab view hint", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const bar = footer(dialog) as HTMLElement;
		const hint = within(bar).getByRole(
			"button",
			{
				name: "Search",
			},
		);

		expect(
			{
				hints: [...bar.querySelectorAll("[data-palette-footer-hint]")].map((node) => node.textContent),
				text: hint.textContent,
				keys: hint.getAttribute("aria-keyshortcuts"),
				ownKeys: hint.hasAttribute("data-palette-own-keys"),
				disabled: (hint as HTMLButtonElement).disabled,
				content: [...hint.children].map((child) => [child.tagName, child.className]),
				inner: [...(hint.firstElementChild?.childNodes ?? [])].map((node) => node.nodeName),
				label: hint.firstElementChild?.firstChild?.textContent,
				kbd: hint.querySelector("kbd")?.className,
			},
		).toStrictEqual(
			{
				hints: ["Send⏎Enter", "Add files or photos⌘Command\u00a0U"],
				content: [["SPAN", "inline-flex min-w-0 items-center gap-1"]],
				inner: ["#text", "KBD"],
				label: "Search",
				text: "SearchTab",
				keys: "Tab",
				ownKeys: true,
				disabled: false,
				kbd: "ms-1 inline-flex shrink-0 items-center justify-center h-[calc(1em+6px)] rounded-r3 [color:var(--shortcut-cap-ink)] bg-transparent border border-[color:var(--shortcut-cap-line)] [font-family:inherit] [font-variation-settings:inherit] [line-height:1] min-w-[calc(1em+6px)] px-[3px]",
			},
		);

		composer.focus();
		const pressed = fireEvent.mouseDown(hint);
		fireEvent.click(hint);

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		expect(
			{
				pressed,
				stored: localStorage.getItem("cmdk-mode"),
				focused: document.activeElement === within(dialog).getByRole("combobox"),
			},
		).toStrictEqual(
			{
				pressed: false,
				stored: "search",
				focused: true,
			},
		);
	});

	it("gives Compose a paperclip and Send button and no Close", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			{
				buttons: within(dialog)
					.getAllByRole("button")
					.map((button) => button.getAttribute("aria-label") ?? button.textContent),
				fileInput: dialog.querySelector('input[type="file"]')?.getAttribute("aria-label"),
				send: within(dialog).getByRole<HTMLButtonElement>(
					"button",
					{
						name: "Send",
					},
				).disabled,
			},
		).toStrictEqual(
			{
				buttons: ["Add files or photos", "Send", "SearchTab"],
				fileInput: "Add files or photos",
				send: false,
			},
		);
	});

	it("paints Send as upstream's enabled brand ↑ button, even with no text", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const send = within(dialog).getByRole<HTMLButtonElement>(
			"button",
			{
				name: "Send",
			},
		);
		const mouseDown = new MouseEvent(
			"mousedown",
			{
				bubbles: true,
				cancelable: true,
			},
		);
		send.dispatchEvent(mouseDown);
		const clipDown = new MouseEvent(
			"mousedown",
			{
				bubbles: true,
				cancelable: true,
			},
		);
		within(dialog)
			.getByRole(
				"button",
				{
					name: "Add files or photos",
				},
			)
			.dispatchEvent(clipDown);

		expect(
			{
				disabled: send.disabled,
				paletteSend: send.dataset["paletteSend"],
				iconOnly: send.dataset["cdsIconOnly"],
				classes: ["[--cds-h-control:var(--cds-h-control--sm)]", "me-0.5", "text-on-brand", "text-white"].filter(
					(name) => send.classList.contains(name),
				),
				// The icon-only brand fill: the paint span swaps the rest fill's variable, so the hover fill still wins.
				paint: [
					"bg-fill-brand",
					"group-data-cds-icon-only/btn:[--upstream-fill-brand:var(--upstream-fill-brand-icon-only)]",
					"group-hover/btn:bg-fill-brand-hover",
				].filter((name) => send.querySelector("[data-cds-part=paint]")?.classList.contains(name)),
				icon: send.querySelector("svg")?.classList.contains("lucide-arrow-up"),
				// Upstream's compose-mode glyphs are md Icons: 20px at a 1.25px stroke.
				glyphs: [
					send,
					within(dialog).getByRole(
						"button",
						{
							name: "Add files or photos",
						},
					),
				].map((button) =>
				{
					const svg = button.querySelector("svg");
					return [svg?.getAttribute("data-cds"), svg?.getAttribute("stroke-width"), svg?.style.fontSize];
				}),
				sendMouseDownPrevented: mouseDown.defaultPrevented,
				clipMouseDownPrevented: clipDown.defaultPrevented,
			},
		).toStrictEqual(
			{
				disabled: false,
				paletteSend: "",
				iconOnly: "",
				classes: ["[--cds-h-control:var(--cds-h-control--sm)]", "me-0.5", "text-on-brand"],
				paint: [
					"bg-fill-brand",
					"group-data-cds-icon-only/btn:[--upstream-fill-brand:var(--upstream-fill-brand-icon-only)]",
					"group-hover/btn:bg-fill-brand-hover",
				],
				icon: true,
				glyphs: [
					["Icon", "1.5", "calc(1.25rem * var(--cds-rem-scale, 1))"],
					["Icon", "1.5", "calc(1.25rem * var(--cds-rem-scale, 1))"],
				],
				sendMouseDownPrevented: true,
				clipMouseDownPrevented: true,
			},
		);
	});

	function pasteInto(
		target: HTMLElement,
		init:
		{
			text?: string;
			files?: File[];
		},
	)
	{
		const files = init.files ?? [];
		return fireEvent.paste(
			target,
			{
				clipboardData:
				{
					getData: (type: string) => (type === "text/plain" ? (init.text ?? "") : ""),
					files,
					types: files.length > 0 ? ["Files"] : ["text/plain"],
				},
			},
		);
	}

	it("turns a ≥500-char Compose paste into a pasted-text chip above the textarea, inside the field", async () =>
	{
		const {dialog, composer} = await openCompose();

		const notPrevented = pasteInto(
			composer,
			{
				text: "x".repeat(500),
			},
		);

		const list = await within(dialog).findByRole(
			"list",
			{
				name: "Attached context",
			},
		);
		const container = list.closest("[data-cds-composer-attachments-clip]")?.parentElement;
		expect(
			{
				notPrevented,
				value: composer.value,
				chips: within(list)
					.getAllByRole("listitem")
					.map((item) => item.getAttribute("data-chip-label")),
				containerClass: container?.className,
				precedesTextarea:
					container !== null &&
					container !== undefined &&
					(container.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
			},
		).toStrictEqual(
			{
				notPrevented: false,
				value: "",
				chips: ["Pasted text · 1 line"],
				containerClass: "relative basis-full min-w-0 -ms-1.5 pe-0.5",
				precedesTextarea: true,
			},
		);
	});

	it("pastes 499 chars inline in Compose with no chip", async () =>
	{
		const {dialog, composer} = await openCompose();

		const notPrevented = pasteInto(
			composer,
			{
				text: "x".repeat(499),
			},
		);

		expect(
			{
				notPrevented,
				list: within(dialog).queryByRole(
					"list",
					{
						name: "Attached context",
					},
				),
			},
		).toStrictEqual(
			{
				notPrevented: true,
				list: null,
			},
		);
	});

	it("attaches files pasted into Compose", async () =>
	{
		const {dialog, composer} = await openCompose();

		const notPrevented = pasteInto(
			composer,
			{
				files: [
					new File(
						["# Notes"],
						"notes.md",
						{
							type: "text/markdown",
						},
					),
				],
			},
		);

		const list = await within(dialog).findByRole(
			"list",
			{
				name: "Attached context",
			},
		);
		const chips = within(list)
			.getAllByRole("listitem")
			.map((item) => item.getAttribute("data-chip-label"));
		// The upload never settles here, so remove its pending tile to keep the shared chip store clean.
		fireEvent.click(
			within(list).getByRole(
				"button",
				{
					name: "Remove notes.md",
				},
			),
		);
		expect(
			{
				notPrevented,
				chips,
			},
		).toStrictEqual(
			{
				notPrevented: false,
				chips: ["notes.md"],
			},
		);
	});

	it("places the Compose button tooltips above, like upstream", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		const sides: Array<[string | null, string | null]> = [];
		for (const name of ["Add files or photos", "Send"])
		{
			const button = within(dialog).getByRole(
				"button",
				{
					name,
				},
			);
			const tooltip = hoverTooltip(button);
			sides.push([tooltip?.textContent ?? null, tooltip?.getAttribute("data-side") ?? null]);
			fireEvent.pointerLeave(button);
			await waitFor(() =>
			{
				expect(screen.queryByRole("tooltip")).toBeNull();
			});
		}

		expect(sides).toStrictEqual([
			["Add files or photos", "top"],
			["Send", "top"],
		]);
	});

	it("opens the start-session picker when Send is clicked with text", async () =>
	{
		const dialog = await openPalette();
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Tab",
				code: "Tab",
			},
		);
		const composer = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "fix the parser",
				},
			},
		);
		const send = within(dialog).getByRole<HTMLButtonElement>(
			"button",
			{
				name: "Send",
			},
		);
		expect(send.disabled).toBe(false);

		fireEvent.click(send);

		await waitFor(() =>
		{
			expect(groupLabels(dialog).map(([heading]) => heading)).toStrictEqual(["Choose a project"]);
		});
	});

	for (const [label, trigger] of [
		[
			"clicking Send",
			(dialog: HTMLElement) =>
				fireEvent.click(
					within(dialog).getByRole(
						"button",
						{
							name: "Send",
						},
					),
				),
		],
		[
			"pressing Enter",
			(dialog: HTMLElement) =>
				fireEvent.keyDown(
					within(dialog).getByRole(
						"combobox",
						{
							name: "Write a message…",
						},
					),
					{
						key: "Enter",
						code: "Enter",
					},
				),
		],
	] as const)
	{
		it(`goes to the New session page on ${label} with an empty Compose`, async () =>
		{
			const focusRequests = vi.fn<() => void>();
			const unsubscribe = onHomeComposerFocusRequest(focusRequests);
			try
			{
				localStorage.setItem("cmdk-mode", "compose");
				const dialog = await openPalette(undefined, "/session/sess-1");
				await within(dialog).findByRole(
					"combobox",
					{
						name: "Write a message…",
					},
				);

				trigger(dialog);

				await waitFor(() =>
				{
					expect(
						{
							open:
								screen.queryByRole(
									"dialog",
									{
										name: "Search",
									},
								) !== null,
							pathname: currentRouter?.state.location.pathname,
							focusRequests: focusRequests.mock.calls.length,
						},
					).toStrictEqual(
						{
							open: false,
							pathname: "/",
							focusRequests: 1,
						},
					);
				});
			}
			finally
			{
				unsubscribe();
			}
		});
	}

	async function openCompose()
	{
		localStorage.setItem("cmdk-mode", "compose");
		const dialog = await openPalette();
		const composer = await within(dialog).findByRole<HTMLTextAreaElement>(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		return {
			dialog,
			composer,
		};
	}

	it("lets Shift+Enter insert a newline in Compose instead of opening the picker", async () =>
	{
		const {dialog, composer} = await openCompose();
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "fix the parser",
				},
			},
		);

		const notCancelled = fireEvent.keyDown(
			composer,
			{
				key: "Enter",
				code: "Enter",
				shiftKey: true,
			},
		);

		expect(
			{
				notCancelled,
				headings: groupLabels(dialog).map(([heading]) => heading),
			},
		).toStrictEqual(
			{
				notCancelled: true,
				headings: ["Quick actions"],
			},
		);
	});

	it("opens the picker on plain Enter with text in Compose", async () =>
	{
		const {dialog, composer} = await openCompose();
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "fix the parser",
				},
			},
		);

		const notCancelled = fireEvent.keyDown(
			composer,
			{
				key: "Enter",
				code: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(
				{
					notCancelled,
					headings: groupLabels(dialog).map(([heading]) => heading),
				},
			).toStrictEqual(
				{
					notCancelled: false,
					headings: ["Choose a project"],
				},
			);
		});
	});

	it("ignores Enter while an IME composition is in progress in Compose", async () =>
	{
		const {dialog, composer} = await openCompose();
		fireEvent.change(
			composer,
			{
				target:
				{
					value: "fix the parser",
				},
			},
		);

		fireEvent.keyDown(
			composer,
			{
				key: "Enter",
				code: "Enter",
				isComposing: true,
			},
		);

		expect(groupLabels(dialog).map(([heading]) => heading)).toStrictEqual(["Quick actions"]);
	});

	for (const [label, value, grows] of [
		["51 characters", "a".repeat(51), true],
		["a newline", "a\nb", true],
		["50 characters", "a".repeat(50), false],
	] as const)
	{
		it(`${grows ? "auto-grows" : "keeps the 2-row height"} for ${label} in Compose`, async () =>
		{
			const {composer} = await openCompose();
			Object.defineProperty(
				composer,
				"scrollHeight",
				{
					configurable: true,
					value: 72,
				},
			);

			fireEvent.change(
				composer,
				{
					target:
					{
						value,
					},
				},
			);

			expect(composer.style.height).toBe(grows ? "72px" : "");
		});
	}

	it("shows Needs attention, Recents and Actions in the empty state", async () =>
	{
		const dialog = await openPalette(
			[
				recentSession("s-1", "Recent one"),
				recentSession("s-blocked", "Blocked one", "blocked"),
				recentSession("s-current", "Current page", "done"),
				recentSession("s-2", "Recent two", "working"),
				recentSession("s-review", "Review one", "review"),
				recentSession("s-3", "Recent three"),
				recentSession("s-4", "Recent four"),
				recentSession("s-5", "Recent five"),
				recentSession("s-6", "Recent six"),
				recentSession("s-7", "Recent seven"),
			],
			"/session/s-current",
		);

		await within(dialog).findByRole(
			"option",
			{
				name: /Blocked one/,
			},
		);
		expect(groupLabels(dialog)).toStrictEqual([
			["Needs attention", ["Blocked one Awaiting input"]],
			// An old running session and an open PR with nothing unseen do not lead, so they stay in Recents;
			// the running one keeps its mark there.
			[
				"Recents",
				["Recent one", "Recent two Running", "Review one", "Recent three", "Recent four", "Recent five"],
			],
			["Actions", ["New session"]],
		]);
		const newSession = within(dialog).getByRole(
			"option",
			{
				name: /^New session/,
			},
		);
		expect(
			newSession
				.querySelector("svg")
				?.getAttribute("class")
				?.split(" ")
				.find((name) => name.startsWith("lucide-")),
		).toBe("lucide-circle-plus");
		expect(dialog.querySelectorAll("[data-palette-mark-dot]").length).toBe(2);
		// Upstream's group headers are 12/17 muted, and their rows sit flush at a 36px pitch.
		const group = dialog.querySelector("[cmdk-group]");
		expect(
			{
				heading: group?.className.split(" ").includes("[&_[cmdk-group-heading]]:text-[12px]/[17px]"),
				rowGap: group?.className.split(" ").some((name) => name.startsWith("[&_[cmdk-group-items]]:gap-")),
			},
		).toStrictEqual(
			{
				heading: true,
				rowGap: false,
			},
		);
	});

	it("inks group headings text-muted-as-secondary and fills the selected row with the palette-selected token, like upstream under fizzy-lake color", async () =>
	{
		const dialog = await openPalette([recentSession("s-1", "Recent one")]);
		const option = await within(dialog).findByRole(
			"option",
			{
				name: /Recent one/,
			},
		);
		const group = dialog.querySelector("[cmdk-group]")?.className.split(" ") ?? [];
		const row = option.className.split(" ");
		expect(
			{
				headingInk: group.filter((name) =>
					/^\[&_\[cmdk-group-heading\]\]:text-(ink-muted|muted-as-secondary)$/.test(name),
				),
				selected: row.filter((name) => name.startsWith("data-[selected=true]:")),
			},
		).toStrictEqual(
			{
				headingInk: ["[&_[cmdk-group-heading]]:text-muted-as-secondary"],
				selected: ["data-[selected=true]:bg-palette-selected", "data-[selected=true]:text-primary"],
			},
		);
	});

	it("sizes the header, list and group gaps as upstream: 54px input row (28px controls), tabs overlapping it by 6px, a list held at its 440px cap with 4px between groups", async () =>
	{
		const dialog = await openPalette([recentSession("s-1", "Recent one")]);
		const input = within(dialog).getByRole("combobox");
		const classes = (element: Element | null | undefined) => element?.className.split(" ") ?? [];
		const inputRow = classes(input.closest("div.relative.flex"));
		const tabs = classes(
			within(dialog).getByRole(
				"group",
				{
					name: "Filters",
				},
			),
		);
		const listElement = dialog.querySelector<HTMLElement>("[cmdk-list]");
		const list = classes(listElement);

		expect(
			{
				inputRow: inputRow.filter((name) => /^(pt|pb|ps|pe)-/.test(name)),
				inputPadding: classes(input).filter((name) => name.startsWith("py-")),
				close: classes(
					within(dialog).getByRole(
						"button",
						{
							name: "Close",
						},
					),
				).filter((name) => name.startsWith("size-")),
				tabs: tabs.filter((name) => /^(-?mt|pb)-/.test(name)).toSorted(),
				list: list.filter((name) => /^(h|max-h)-|cmdk-group\]\+/.test(name)),
				listHeight: listElement?.style.height,
			},
		).toStrictEqual(
			{
				inputRow: ["ps-6", "pe-3", "pt-3", "pb-3.5"],
				inputPadding: ["py-1"],
				close: ["size-7"],
				tabs: ["-mt-1.5", "pb-[0.9rem]"],
				list: ["[&_[cmdk-group]+[cmdk-group]]:mt-1"],
				listHeight: "440px",
			},
		);
	});

	it("keeps the other actions reachable by typing, as upstream's empty state lists only New session", async () =>
	{
		const dialog = await openPalette([recentSession("s-1", "Recent one")]);
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "keyboard",
				},
			},
		);
		expect(await within(dialog).findByRole("option", byLabel(/^Keyboard shortcuts/))).toBeTruthy();
	});

	it("caps Needs attention at 5 leads, leaving the next ones in Recents", async () =>
	{
		const dialog = await openPalette(
			Array.from(
				{
					length: 9,
				},
				(_, index) => recentSession(`s-${index}`, `Waiting ${index}`, "blocked"),
			),
		);

		await within(dialog).findByRole(
			"option",
			{
				name: /Waiting 0/,
			},
		);
		expect(groupLabels(dialog)).toStrictEqual([
			[
				"Needs attention",
				["Waiting 0", "Waiting 1", "Waiting 2", "Waiting 3", "Waiting 4"].map(
					(title) => `${title} Awaiting input`,
				),
			],
			["Recents", ["Waiting 5 Awaiting input", "Waiting 6 Awaiting input"]],
			["Actions", ["New session"]],
		]);
	});

	it("gives a running lead past the 5-lead cap no Active group, leaving it to the Recents pool order", async () =>
	{
		const recent = new Date(Date.now() - 60_000).toISOString();
		const running = recentSession(
			"s-run",
			"Running one",
			"working",
			{
				mtime: recent,
			},
		);
		const waiting = Array.from(
			{
				length: 5,
			},
			(_, index) => recentSession(`w-${index}`, `Waiting ${index}`, "blocked"),
		);
		const needsAttention: [string, string[]] = [
			"Needs attention",
			waiting.map((row) => `${row.title} Awaiting input`),
		];

		const buried = await openPalette([
			recentSession("p-1", "Plain 1"),
			recentSession("p-2", "Plain 2"),
			running,
			...waiting,
		]);
		await within(buried).findByRole(
			"option",
			{
				name: /Waiting 0/,
			},
		);
		expect(
			{
				groups: groupLabels(buried),
				active: within(buried).queryByRole(
					"group",
					{
						name: "Active",
					},
				),
				running: within(buried).queryByRole(
					"option",
					{
						name: /Running one/,
					},
				),
			},
		).toStrictEqual(
			{
				groups: [needsAttention, ["Recents", ["Plain 1", "Plain 2"]], ["Actions", ["New session"]]],
				active: null,
				running: null,
			},
		);
		cleanup();

		const leading = await openPalette([
			running,
			recentSession("p-1", "Plain 1"),
			recentSession("p-2", "Plain 2"),
			...waiting,
		]);
		await within(leading).findByRole(
			"option",
			{
				name: /Running one/,
			},
		);
		expect(
			{
				groups: groupLabels(leading),
				active: within(leading).queryByRole(
					"group",
					{
						name: "Active",
					},
				),
				dot: markDot(
					within(leading)
						.getByRole(
							"option",
							{
								name: /Running one/,
							},
						)
						.querySelector("[data-palette-mark-dot]"),
				),
			},
		).toStrictEqual(
			{
				groups: [needsAttention, ["Recents", ["Running one Running", "Plain 1"]], ["Actions", ["New session"]]],
				active: null,
				dot: BRAND_DOT,
			},
		);
	});

	it("rank-sorts recent leads and splits running ones into an Active group after Needs attention", async () =>
	{
		const recent = new Date(Date.now() - 60_000).toISOString();
		const dialog = await openPalette([
			recentSession(
				"s-running",
				"Running one",
				"working",
				{
					mtime: recent,
				},
			),
			recentSession(
				"s-unread",
				"Unread one",
				"done",
				{
					unseen: true,
					mtime: recent,
				},
			),
			recentSession("s-plain", "Plain one"),
			recentSession("s-blocked", "Blocked one", "blocked"),
		]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Running one/,
			},
		);
		expect(
			{
				groups: groupLabels(dialog),
				active:
					within(dialog).queryByRole(
						"group",
						{
							name: "Active",
						},
					) !== null,
			},
		).toStrictEqual(
			{
				groups: [
					["Needs attention", ["Blocked one Awaiting input", "Unread one Unread"]],
					["Active", ["Running one Running"]],
					["Recents", ["Plain one"]],
					["Actions", ["New session"]],
				],
				active: true,
			},
		);
	});

	it("labels a session blocked on an unseen error as Error and ranks it after awaiting rows", async () =>
	{
		const recent = new Date(Date.now() - 60_000).toISOString();
		const dialog = await openPalette([
			recentSession(
				"s-errored",
				"Errored one",
				"blocked",
				{
					unseen: true,
					unseenError: true,
					mtime: recent,
				},
			),
			recentSession("s-plain", "Plain one"),
			recentSession("s-blocked", "Blocked one", "blocked"),
		]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Errored one/,
			},
		);
		expect(groupLabels(dialog)).toStrictEqual([
			["Needs attention", ["Blocked one Awaiting input", "Errored one Error"]],
			["Recents", ["Plain one"]],
			["Actions", ["New session"]],
		]);
	});

	it("marks a session this tab just answered as running, out of Needs attention", async () =>
	{
		holdAnswered("s-answered", "toolu_1");
		const dialog = await openPalette([
			recentSession(
				"s-answered",
				"Answered one",
				"blocked",
				{
					state: "waiting",
				},
			),
			recentSession("s-plain", "Plain one"),
		]);
		releaseAnswered("s-answered");

		const option = await within(dialog).findByRole(
			"option",
			{
				name: /Answered one/,
			},
		);
		expect(
			{
				dot: option.querySelector("[data-palette-mark-dot]")?.getAttribute("style") === BRAND_DOT.style,
				attention: groupLabels(dialog).some(([label]) => label === "Needs attention"),
			},
		).toStrictEqual(
			{
				dot: true,
				attention: false,
			},
		);
	});

	it("marks lead icons with upstream's shared notched icon: a static accent dot for awaiting, brand for running", async () =>
	{
		const recent = new Date(Date.now() - 60_000).toISOString();
		const dialog = await openPalette([
			recentSession(
				"s-running",
				"Running one",
				"working",
				{
					mtime: recent,
				},
			),
			recentSession("s-blocked", "Blocked one", "blocked"),
			recentSession("s-plain", "Plain one"),
		]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Running one/,
			},
		);
		const dotClasses = (name: RegExp) =>
			markDot(
				within(dialog)
					.getByRole(
						"option",
						{
							name,
						},
					)
					.querySelector("[data-palette-mark-dot]"),
			);
		const maskClasses = (name: RegExp) =>
			within(dialog)
				.getByRole(
					"option",
					{
						name,
					},
				)
				.querySelector("[data-palette-mark-dot]")
				?.previousElementSibling?.className.split(" ");
		const plain = within(dialog).getByRole(
			"option",
			{
				name: /Plain one/,
			},
		);
		expect(
			{
				running: dotClasses(/Running one/),
				awaiting: dotClasses(/Blocked one/),
				wrapper: within(dialog)
					.getByRole(
						"option",
						{
							name: /Running one/,
						},
					)
					.querySelector("[data-palette-mark-dot]")
					?.parentElement?.className.split(" "),
				mask: maskClasses(/Running one/),
				plain:
				{
					dot: plain.querySelector("[data-palette-mark-dot]"),
					mask: plain.querySelector("[class*='mask-image']"),
				},
			},
		).toStrictEqual(
			{
				running: BRAND_DOT,
				awaiting: ACCENT_DOT,
				wrapper: ["relative", "shrink-0", "[--cds-page-bg:transparent]"],
				mask: [
					"block",
					"[--dot-r:calc(0.1875rem*var(--cds-rem-scale,1))]",
					"[mask-image:radial-gradient(circle_at_calc(100%_-_var(--dot-r)_+_1px)_calc(var(--dot-r)_-_1px),transparent_calc(var(--dot-r)_+_1px),black_calc(var(--dot-r)_+_1.5px))]",
					"[&:where(:root[dir=rtl]_:dir(rtl))]:[mask-image:radial-gradient(circle_at_calc(var(--dot-r)_-_1px)_calc(var(--dot-r)_-_1px),transparent_calc(var(--dot-r)_+_1px),black_calc(var(--dot-r)_+_1.5px))]",
				],
				plain:
				{
					dot: null,
					mask: null,
				},
			},
		);
	});

	it("keeps the mark on a Recents session that does not lead, as upstream's Recents row", async () =>
	{
		const dialog = await openPalette([
			recentSession("s-old-run", "Old run", "working"),
			recentSession("s-plain", "Plain one"),
		]);

		const row = await within(dialog).findByRole(
			"option",
			{
				name: /Old run/,
			},
		);
		expect(
			{
				groups: groupLabels(dialog),
				dot: markDot(row.querySelector("[data-palette-mark-dot]")),
			},
		).toStrictEqual(
			{
				groups: [
					["Recents", ["Old run Running", "Plain one"]],
					["Actions", ["New session"]],
				],
				dot: BRAND_DOT,
			},
		);
	});

	it("draws an unmarked Recents session with upstream's bare code icon, not a chat bubble", async () =>
	{
		const dialog = await openPalette([recentSession("s-plain", "Plain one")]);

		const row = await within(dialog).findByRole(
			"option",
			{
				name: "Plain one",
			},
		);
		const svg = row.querySelector("svg");
		expect(
			{
				wrapper: svg?.parentElement?.className.split(" "),
				icon: svg
					?.getAttribute("class")
					?.split(" ")
					.find((name) => name.startsWith("lucide-")),
				dot: row.querySelector("[data-palette-mark-dot]"),
				mask: row.querySelector("[class*='mask-image']"),
			},
		).toStrictEqual(
			{
				wrapper: ["relative", "shrink-0"],
				icon: "lucide-code-xml",
				dot: null,
				mask: null,
			},
		);
	});

	describe("freezes groups and marks while open, as upstream's settle snapshot", () =>
	{
		const recentKey = recentSessionsQueryOptions(PALETTE_RECENT_LIMIT).queryKey;

		async function openFrozen()
		{
			let client: QueryClient | null = null;
			const dialog = await openPalette(
				[
					recentSession("s-a", "Alpha task", "blocked"),
					recentSession("s-b", "Beta task", "working"),
					recentSession("s-plain", "Plain one"),
				],
				"/",
				(queryClient) =>
				{
					client = queryClient;
				},
			);
			await within(dialog).findByRole(
				"option",
				{
					name: /Alpha task/,
				},
			);
			const changed = async () =>
			{
				await act(async () =>
				{
					client?.setQueryData(
						recentKey,
						{
							sessions: [
								recentSession("s-c", "Gamma task", "blocked"),
								recentSession("s-a", "Alpha task", "done"),
								recentSession("s-b", "Beta task", "done"),
								recentSession("s-plain", "Plain one"),
							],
							nextCursor: null,
						},
					);
					await new Promise((resolve) =>
					{
						setTimeout(resolve, 0);
					});
				});
			};
			return {
				dialog,
				changed,
			};
		}

		const OPENING_VIEW = [
			["Needs attention", ["Alpha task Awaiting input"]],
			["Recents", ["Beta task Running", "Plain one"]],
			["Actions", ["New session"]],
		];

		it("keeps the opening groups and marks when the sessions change, and takes a fresh snapshot on reopen", async () =>
		{
			const {dialog, changed} = await openFrozen();
			expect(groupLabels(dialog)).toStrictEqual(OPENING_VIEW);

			await changed();
			const frozen = groupLabels(dialog);
			const input = within(dialog).getByRole("combobox");
			fireEvent.change(
				input,
				{
					target:
					{
						value: "task",
					},
				},
			);
			const typedLabels = () =>
				[...dialog.querySelectorAll("[cmdk-item]")]
					.map(
						(item) =>
							`${item.querySelector("[data-palette-label]")?.textContent ?? ""}${item.querySelector(".sr-only")?.textContent ?? ""}`,
					)
					.filter((label) => label.includes("task"));
			await waitFor(() =>
			{
				expect(typedLabels().length).toBeGreaterThan(0);
			});
			const typed = typedLabels();
			fireEvent.change(
				input,
				{
					target:
					{
						value: "",
					},
				},
			);
			await within(dialog).findByRole(
				"option",
				{
					name: /Alpha task/,
				},
			);
			const cleared = groupLabels(dialog);

			fireEvent.keyDown(
				input,
				{
					key: "Escape",
					code: "Escape",
				},
			);
			await waitFor(() =>
			{
				expect(screen.queryByRole("dialog")).toBeNull();
			});
			const reopened = await pressOpen(document.body);
			await within(reopened).findByRole(
				"option",
				{
					name: /Gamma task/,
				},
			);

			expect(
				{
					frozen,
					typed,
					cleared,
					reopened: groupLabels(reopened),
				},
			).toStrictEqual(
				{
					frozen: OPENING_VIEW,
					// Typed rows list live sessions but read the frozen marks; one new since opening stays unmarked.
					typed: ["Gamma task", "Alpha task Awaiting input", "Beta task Running"],
					cleared: OPENING_VIEW,
					reopened: [
						["Needs attention", ["Gamma task Awaiting input"]],
						["Recents", ["Alpha task", "Beta task", "Plain one"]],
						["Actions", ["New session"]],
					],
				},
			);
		});

		it("lets a row the user opened row actions on read its live mark", async () =>
		{
			const {dialog, changed} = await openFrozen();
			const input = within(dialog).getByRole("combobox");

			fireEvent.keyDown(
				input,
				{
					key: "Enter",
					code: "Enter",
					altKey: true,
				},
			);
			const card = await screen.findByRole(
				"menu",
				{
					name: "Actions",
				},
			);
			fireEvent.keyDown(
				within(card).getByRole(
					"menuitem",
					{
						name: "Open",
					},
				),
				{
					key: "Escape",
					code: "Escape",
				},
			);
			await waitFor(() =>
			{
				expect(
					screen.queryByRole(
						"menu",
						{
							name: "Actions",
						},
					),
				).toBeNull();
			});
			await changed();

			// The acted-on lead lost its live mark, so it drops back into the frozen Recents pool.
			expect(groupLabels(dialog)).toStrictEqual([
				["Recents", ["Alpha task", "Beta task Running", "Plain one"]],
				["Actions", ["New session"]],
			]);
		});

		it("leads an old row marked unread from the row card at once, until it is read (upstream explicitUnread)", async () =>
		{
			const {__unreadStoreTesting, isExplicitUnread, markSeen} = await import("../src/lib/unread-store");
			try
			{
				const dialog = await openPalette([
					recentSession(
						"s-old",
						"Old one",
						"done",
						{
							mtime: new Date(Date.now() - 8 * 86_400_000).toISOString(),
						},
					),
					recentSession("s-plain", "Plain one"),
				]);
				await within(dialog).findByRole(
					"option",
					{
						name: "Old one",
					},
				);
				const opening = groupLabels(dialog);

				fireEvent.keyDown(
					within(dialog).getByRole("combobox"),
					{
						key: "Enter",
						code: "Enter",
						altKey: true,
					},
				);
				const card = await screen.findByRole(
					"menu",
					{
						name: "Actions",
					},
				);
				fireEvent.click(
					within(card).getByRole(
						"menuitem",
						{
							name: /Mark as unread/,
						},
					),
				);
				await waitFor(() =>
				{
					expect(groupLabels(dialog)[0]?.[0]).toBe("Needs attention");
				});
				const acted = groupLabels(dialog);
				const explicit = isExplicitUnread("s-old");

				const reopen = async () =>
				{
					pressK(
						within(screen.getByRole("dialog")).getByRole("combobox"),
						{
							metaKey: true,
						},
					);
					await waitFor(() =>
					{
						expect(screen.queryByRole("dialog")).toBeNull();
					});
					const next = await pressOpen(document.body);
					await within(next).findByRole(
						"option",
						{
							name: /Old one/,
						},
					);
					return groupLabels(next);
				};
				const reopened = await reopen();
				act(() =>
				{
					markSeen("s-old");
				});
				const afterRead = await reopen();

				expect(
					{
						opening,
						acted,
						explicit,
						reopened,
						afterRead,
					},
				).toStrictEqual(
					{
						opening: [
							["Recents", ["Old one", "Plain one"]],
							["Actions", ["New session"]],
						],
						acted: [
							["Needs attention", ["Old one Unread"]],
							["Recents", ["Plain one"]],
							["Actions", ["New session"]],
						],
						explicit: true,
						reopened: [
							["Needs attention", ["Old one Unread"]],
							["Recents", ["Plain one"]],
							["Actions", ["New session"]],
						],
						afterRead: [
							["Recents", ["Old one", "Plain one"]],
							["Actions", ["New session"]],
						],
					},
				);
			}
			finally
			{
				__unreadStoreTesting.reset();
			}
		});

		it("drops an awaiting row acked by Mark as completed into Recents at once, until new activity (upstream's ack)", async () =>
		{
			const {__awaitingAckTesting} = await import("../src/lib/awaiting-ack-store");
			const {__unreadStoreTesting} = await import("../src/lib/unread-store");
			const acked = Date.parse("2026-11-04T10:00:00.000Z");
			const blocked = recentSession(
				"s-blocked",
				"Blocked one",
				"blocked",
				{
					mtime: new Date(acked).toISOString(),
				},
			);
			const plain = recentSession("s-plain", "Plain one");
			let client: QueryClient | null = null;
			try
			{
				const opener = await renderPalette([blocked, plain], "/", (queryClient) =>
				{
					client = queryClient;
				});
				const dialog = await pressOpen(opener);
				await within(dialog).findByRole(
					"option",
					{
						name: /Blocked one/,
					},
				);
				const opening = groupLabels(dialog);

				fireEvent.keyDown(
					within(dialog).getByRole("combobox"),
					{
						key: "Enter",
						code: "Enter",
						altKey: true,
					},
				);
				const card = await screen.findByRole(
					"menu",
					{
						name: "Actions",
					},
				);
				fireEvent.click(
					within(card).getByRole(
						"menuitem",
						{
							name: /Mark as completed/,
						},
					),
				);
				await waitFor(() =>
				{
					expect(groupLabels(dialog)[0]?.[0]).toBe("Recents");
				});
				const option = within(dialog).getByRole(
					"option",
					{
						name: /Blocked one/,
					},
				);
				const completed =
				{
					groups: groupLabels(dialog),
					dot: option.querySelector("[data-palette-mark-dot]") !== null,
				};

				pressK(
					within(dialog).getByRole("combobox"),
					{
						metaKey: true,
					},
				);
				// The Mark as completed undo toast is a dialog too, so wait on the palette's own node.
				await waitFor(() =>
				{
					expect(dialog.isConnected).toBe(false);
				});
				act(() =>
				{
					client?.setQueryData(
						recentSessionsQueryOptions(PALETTE_RECENT_LIMIT).queryKey,
						{
							sessions: [
								{
									...blocked,
									mtime: new Date(acked + 1000).toISOString(),
								},
								plain,
							],
							nextCursor: null,
						},
					);
				});
				const reopened = await pressOpen(document.body);
				await within(reopened).findByRole(
					"option",
					{
						name: /Blocked one/,
					},
				);

				expect(
					{
						opening,
						completed,
						afterActivity: groupLabels(reopened),
					},
				).toStrictEqual(
					{
						opening: [
							["Needs attention", ["Blocked one Awaiting input"]],
							["Recents", ["Plain one"]],
							["Actions", ["New session"]],
						],
						completed:
						{
							groups: [
								["Recents", ["Blocked one", "Plain one"]],
								["Actions", ["New session"]],
							],
							dot: false,
						},
						afterActivity: [
							["Needs attention", ["Blocked one Awaiting input"]],
							["Recents", ["Plain one"]],
							["Actions", ["New session"]],
						],
					},
				);
			}
			finally
			{
				__awaitingAckTesting.reset();
				__unreadStoreTesting.reset();
			}
		});
	});

	describe("empty view while pending, as upstream's emptyViewPending skeleton", () =>
	{
		const recentKey = recentSessionsQueryOptions(PALETTE_RECENT_LIMIT).queryKey;
		const SESSIONS = [
			recentSession("s-a", "Alpha task", "blocked"),
			recentSession("s-b", "Beta task", "working"),
			recentSession("s-plain", "Plain one"),
		];

		afterEach(() =>
		{
			vi.useRealTimers();
		});

		/**
		 * Renders with the recents query unfetched (the stubbed fetch never answers); `land` delivers it. From here the
		 * clock is fake (the settle stages and Query's notify flush only move when a test advances them), so `open`
		 * and `land` are synchronous: RTL's async queries would wait on a setTimeout that never fires.
		 */
		async function renderPending()
		{
			let client: QueryClient | null = null;
			const composer = await renderPalette(SESSIONS, "/", (queryClient) =>
			{
				client = queryClient;
				queryClient.removeQueries(
					{
						queryKey: recentKey,
					},
				);
			});
			// The settle stages (300/450ms) run on a fake clock: a loaded machine must not relax the skeleton mid-test.
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			const open = () =>
			{
				pressK(
					composer,
					{
						metaKey: true,
					},
				);
				return screen.getByRole(
					"dialog",
					{
						name: "Search",
					},
				);
			};
			const land = () =>
			{
				act(() =>
				{
					client?.setQueryData(
						recentKey,
						{
							sessions: SESSIONS,
							nextCursor: null,
						},
					);
					// Query's notifyManager batches on setTimeout(0).
					vi.advanceTimersByTime(0);
				});
			};
			return {
				open,
				land,
			};
		}

		function view(dialog: HTMLElement)
		{
			const skeleton = dialog.querySelector("[data-palette-skeleton][role=status]");
			return {
				skeleton:
					skeleton === null
						? null
						:
							{
								hold: skeleton.getAttribute("data-hold"),
								reason: skeleton.getAttribute("data-hold-reason"),
								label: skeleton.querySelector("[data-skeleton-label]")?.textContent,
								last: skeleton === dialog.querySelector("[cmdk-list-sizer]")?.lastElementChild,
							},
				groups: groupLabels(dialog),
				options: within(dialog).queryAllByRole("option").length,
			};
		}

		const DELAYED =
		{
			hold: "delayed",
			reason: null,
			label: "",
			last: true,
		};

		const OPENING_VIEW = [
			["Needs attention", ["Alpha task Awaiting input"]],
			["Recents", ["Beta task Running", "Plain one"]],
			["Actions", ["New session"]],
		];

		it("shows the delayed grouped skeleton and no rows until the recents land, then the full view", async () =>
		{
			const {open, land} = await renderPending();
			const dialog = open();
			const pending = view(dialog);
			land();

			expect(
				{
					pending,
					settled: view(dialog),
				},
			).toStrictEqual(
				{
					pending:
					{
						skeleton: DELAYED,
						groups: [],
						options: 0,
					},
					settled:
					{
						skeleton: null,
						groups: OPENING_VIEW,
						options: 4,
					},
				},
			);
		});

		it("holds a whitespace query's empty view behind the skeleton too", async () =>
		{
			const {open} = await renderPending();
			const dialog = open();
			fireEvent.change(
				within(dialog).getByRole("combobox"),
				{
					target:
					{
						value: "   ",
					},
				},
			);

			expect(view(dialog)).toStrictEqual(
				{
					skeleton: DELAYED,
					groups: [],
					options: 0,
				},
			);
		});

		it("gives up waiting for the sessions after upstream's 450ms stage and shows what has arrived", async () =>
		{
			const {open} = await renderPending();
			const dialog = open();
			act(() =>
			{
				vi.advanceTimersByTime(449);
			});
			const early = view(dialog).skeleton !== null;
			act(() =>
			{
				vi.advanceTimersByTime(1);
			});

			expect(
				{
					early,
					relaxed: view(dialog),
				},
			).toStrictEqual(
				{
					early: true,
					relaxed:
					{
						skeleton: null,
						groups: [["Actions", ["New session"]]],
						options: 1,
					},
				},
			);
		});

		it("takes over from the loading shell with the hand-off hold", async () =>
		{
			const {open, land} = await renderPending();
			setPaletteLoadingShown(true);
			const dialog = open();
			const handoff = view(dialog);
			land();

			expect(
				{
					handoff,
					settled: view(dialog).options,
				},
			).toStrictEqual(
				{
					handoff:
					{
						skeleton:
						{
							hold: "none",
							reason: "handoff",
							label: "Loading",
							last: true,
						},
						groups: [],
						options: 0,
					},
					settled: 4,
				},
			);
		});

		it("opens the first row for an Enter pressed while the skeleton showed", async () =>
		{
			const {open, land} = await renderPending();
			const dialog = open();
			fireEvent.keyDown(
				within(dialog).getByRole("combobox"),
				{
					key: "Enter",
					code: "Enter",
				},
			);
			land();

			await vi.waitFor(() =>
			{
				expect(currentRouter?.state.location.pathname).toBe("/session/s-a");
			});
		});

		it("drops the queued Enter after another key, a pointer press, or upstream's 1s window", async () =>
		{
			const outcomes: Record<string, string | undefined> = {};
			for (const cancel of ["key", "pointer", "late"] as const)
			{
				const {open, land} = await renderPending();
				const dialog = open();
				const input = within(dialog).getByRole("combobox");
				const start = performance.now();
				const clock = vi.spyOn(performance, "now").mockReturnValue(start);
				fireEvent.keyDown(
					input,
					{
						key: "Enter",
						code: "Enter",
					},
				);
				if (cancel === "key")
				{
					fireEvent.keyDown(
						input,
						{
							key: "ArrowDown",
							code: "ArrowDown",
						},
					);
				}
				if (cancel === "pointer") fireEvent.pointerDown(input);
				if (cancel === "late") clock.mockReturnValue(start + 1001);
				land();
				within(dialog).getByRole(
					"option",
					{
						name: /Alpha task/,
					},
				);
				clock.mockRestore();
				outcomes[cancel] = currentRouter?.state.location.pathname;
				cleanup();
				// The next renderPending awaits RTL queries, which need the real clock.
				vi.useRealTimers();
			}

			expect(outcomes).toStrictEqual(
				{
					key: "/",
					pointer: "/",
					late: "/",
				},
			);
		});
	});

	it("shows upstream's trailing PR #N secondary on an empty-view session, without the time", async () =>
	{
		const dialog = await openPalette([
			recentSession(
				"s-pr",
				"With PR",
				"done",
				{
					pr: PR_863,
				},
			),
			recentSession("s-plain", "Plain one"),
		]);

		const prRow = await within(dialog).findByRole(
			"option",
			{
				name: /With PR/,
			},
		);
		const plainRow = within(dialog).getByRole(
			"option",
			{
				name: /Plain one/,
			},
		);
		const meta = prRow.querySelector("[data-palette-meta]");
		expect(
			{
				text: meta?.textContent,
				classes: meta?.className.split(" "),
				plain: plainRow.querySelector("[data-palette-meta]"),
			},
		).toStrictEqual(
			{
				text: "PR #863",
				classes: [
					"shrink-0",
					"text-xs",
					"text-ink-muted",
					"group-data-[selected=true]:hidden",
					"pointer-coarse:!inline",
				],
				plain: null,
			},
		);
	});

	it("marks an unseen finished session Unread on the Code tab", async () =>
	{
		const dialog = await openPalette([
			recentSession(
				"s-unseen",
				"Unseen done",
				"done",
				{
					unseen: true,
				},
			),
			recentSession("s-seen", "Seen done"),
		]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Unseen done/,
			},
		);
		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		await waitFor(() =>
		{
			expect(
				within(dialog)
					.getByRole(
						"tab",
						{
							name: "Code",
						},
					)
					.getAttribute("aria-selected"),
			).toBe("true");
		});
		const unseen = within(dialog).getByRole(
			"option",
			{
				name: /Unseen done/,
			},
		);
		expect(
			{
				sr: unseen.querySelector(".sr-only")?.textContent,
				dot: markDot(unseen.querySelector("[data-palette-mark-dot]")),
				seen: within(dialog)
					.getByRole(
						"option",
						{
							name: "Seen done",
						},
					)
					.querySelector("[data-palette-mark-dot]"),
			},
		).toStrictEqual(
			{
				sr: " Unread",
				dot: ACCENT_DOT,
				seen: null,
			},
		);
	});

	it("fits 5 leads and 2 Recents into the 440px list, as upstream's 5 + 2", async () =>
	{
		const dialog = await openPalette([
			...Array.from(
				{
					length: 9,
				},
				(_, index) => recentSession(`s-${index}`, `Waiting ${index}`, "blocked"),
			),
			...Array.from(
				{
					length: 5,
				},
				(_, index) => recentSession(`r-${index}`, `Recent ${index}`),
			),
		]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Waiting 0/,
			},
		);
		expect(
			{
				groups: groupLabels(dialog).map(([heading, labels]) => [heading, labels.length]),
				named: ["Needs attention", "Recents", "Actions"].map(
					(name) =>
						within(dialog).queryByRole(
							"group",
							{
								name,
							},
						) !== null,
				),
			},
		).toStrictEqual(
			{
				groups: [
					["Needs attention", 5],
					["Recents", 2],
					["Actions", 1],
				],
				named: [true, true, true],
			},
		);
	});

	it("hides navigation commands until typed", async () =>
	{
		const dialog = await openPalette();

		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		expect(
			within(dialog).queryByRole(
				"option",
				{
					name: "Plans",
				},
			),
		).toBeNull();

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "plan",
				},
			},
		);
		await within(dialog).findByRole(
			"option",
			{
				name: "Plans",
			},
		);

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "markdown",
				},
			},
		);
		await within(dialog).findByRole(
			"option",
			{
				name: "Plans",
			},
		);
	});

	it("names the pinned sessions page Pinned, still found by star", async () =>
	{
		const dialog = await openPalette();

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "star",
				},
			},
		);
		const pinned = await within(dialog).findByRole(
			"option",
			{
				name: "Pinned",
			},
		);

		expect(
			{
				starred: within(dialog).queryByRole(
					"option",
					{
						name: "Starred",
					},
				),
				pinned: pinned.textContent,
			},
		).toStrictEqual(
			{
				starred: null,
				pinned: "Pinned",
			},
		);
	});

	it("lists a Settings → section command per nav member instead of a plain Settings action", async () =>
	{
		const dialog = await openPalette([], "/session/s-current");
		const combobox = within(dialog).getByRole("combobox");

		fireEvent.change(
			combobox,
			{
				target:
				{
					value: "setup",
				},
			},
		);
		const setup = await within(dialog).findByRole("option", byLabel("Settings → Setup"));
		expect(setup.querySelector("svg")?.getAttribute("class")).toBe("lucide lucide-settings");
		fireEvent.change(
			combobox,
			{
				target:
				{
					value: "config",
				},
			},
		);
		await within(dialog).findByRole("option", byLabel("Settings → Claude Config"));
		fireEvent.change(
			combobox,
			{
				target:
				{
					value: "settings",
				},
			},
		);
		const usage = await within(dialog).findByRole("option", byLabel("Settings → Usage"));
		expect(within(dialog).queryByRole("option", byLabel("Settings"))).toBeNull();
		expect(usage.querySelector("svg")?.getAttribute("class")).toBe("lucide lucide-gauge");
		fireEvent.click(usage);

		await waitFor(() =>
		{
			expect(
				{
					pathname: currentRouter?.state.location.pathname,
					hash: currentRouter?.state.location.hash,
				},
			).toStrictEqual(
				{
					pathname: "/session/s-current",
					hash: "settings/usage",
				},
			);
		});
	});

	it.each<[string, string]>([
		["appearance", "Settings → Appearance"],
		["general", "Settings → Appearance"],
		["claude code", "Settings → Code"],
		["connectors", "Plugins"],
		["skills", "Plugins"],
		["plugins", "Plugins"],
		["mcp", "Plugins"],
		["hooks", "Plugins"],
		["integrations", "Plugins"],
		["extensions", "Plugins"],
		["customize", "Plugins"],
	])("finds %j through its settings command", async (query, label) =>
	{
		const dialog = await openPalette([], "/session/s-current");

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: query,
				},
			},
		);

		expect(await within(dialog).findByRole("option", byLabel(label))).toBeTruthy();
	});

	it("matches typed actions with upstream's strict Fuse matcher, not scattered subsequences", async () =>
	{
		const dialog = await openPalette([], "/session/s-current");

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "general",
				},
			},
		);

		await within(dialog).findByRole("option", byLabel("Settings → Appearance"));
		expect(
			["Jump to main content", "Settings → Usage"].map(
				(label) => within(dialog).queryByRole("option", byLabel(label)) === null,
			),
		).toStrictEqual([true, true]);
	});

	it("switches an open Settings dialog to a command's section in place", async () =>
	{
		const dialog = await openPalette([], "/session/s-current#settings/general");

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "code",
				},
			},
		);
		fireEvent.click(await within(dialog).findByRole("option", byLabel("Settings → Code")));

		await waitFor(() =>
		{
			expect(
				{
					pathname: currentRouter?.state.location.pathname,
					hash: currentRouter?.state.location.hash,
				},
			).toStrictEqual(
				{
					pathname: "/session/s-current",
					hash: "settings/claude-code",
				},
			);
		});
	});

	it("warms a customize command's Settings and Customize chunks when the keyboard selects it", async () =>
	{
		vi.mocked(loadSettingsDialog).mockClear();
		vi.mocked(preloadCustomizeDialogPanel).mockClear();
		const dialog = await openPalette([], "/session/s-current");
		const combobox = within(dialog).getByRole("combobox");

		fireEvent.change(
			combobox,
			{
				target:
				{
					value: "skills",
				},
			},
		);
		const skills = await within(dialog).findByRole("option", byLabel("Plugins"));
		for (let step = 0; step < 20 && skills.getAttribute("aria-selected") !== "true"; step += 1)
		{
			fireEvent.keyDown(
				combobox,
				{
					key: "ArrowDown",
				},
			);
		}

		await waitFor(() =>
		{
			expect(
				{
					selected: skills.getAttribute("aria-selected"),
					customize: vi.mocked(preloadCustomizeDialogPanel).mock.calls.length,
					settings: vi.mocked(loadSettingsDialog).mock.calls.length > 0,
				},
			).toStrictEqual(
				{
					selected: "true",
					customize: 1,
					settings: true,
				},
			);
		});
	});

	it("warms only the Settings chunk when a settings tab command is hovered", async () =>
	{
		const dialog = await openPalette([], "/session/s-current");

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "appearance",
				},
			},
		);
		const appearance = await within(dialog).findByRole("option", byLabel("Settings → Appearance"));
		vi.mocked(loadSettingsDialog).mockClear();
		vi.mocked(preloadCustomizeDialogPanel).mockClear();
		fireEvent.pointerEnter(appearance);

		expect(
			{
				settings: vi.mocked(loadSettingsDialog).mock.calls.length,
				customize: vi.mocked(preloadCustomizeDialogPanel).mock.calls.length,
			},
		).toStrictEqual(
			{
				settings: 1,
				customize: 0,
			},
		);
	});

	it("draws the Plugins command with upstream's muted description and opens Plugins' Yours list", async () =>
	{
		const dialog = await openPalette([], "/session/s-current");
		const combobox = within(dialog).getByRole("combobox");

		fireEvent.change(
			combobox,
			{
				target:
				{
					value: "settings",
				},
			},
		);
		await within(dialog).findByRole("option", byLabel("Settings → Usage"));
		const settingsListsPlugins = within(dialog).queryByRole("option", byLabel("Plugins")) !== null;
		fireEvent.change(
			combobox,
			{
				target:
				{
					value: "hooks",
				},
			},
		);
		const plugins = await within(dialog).findByRole("option", byLabel("Plugins"));
		const muted = plugins.querySelector("[title]");
		const label = plugins.querySelector("[data-palette-label]");
		expect(
			{
				settingsListsPlugins,
				icon: plugins.querySelector("svg")?.getAttribute("class"),
				labelChain: [
					label?.parentElement?.parentElement?.className,
					label?.parentElement?.className,
					label?.className,
				],
				muted:
				{
					className: muted?.className,
					title: muted?.getAttribute("title"),
					html: muted?.innerHTML,
				},
			},
		).toStrictEqual(
			{
				settingsListsPlugins: false,
				icon: "lucide lucide-puzzle",
				labelChain: ["flex min-w-0 items-baseline gap-1 flex-1", "shrink-0", "truncate"],
				muted:
				{
					className: "min-w-0 shrink truncate text-muted-as-secondary",
					title: "Connectors, skills, hooks and extensions",
					html: '<span aria-hidden="true">· </span>Connectors, skills, hooks and extensions',
				},
			},
		);
		fireEvent.click(plugins);

		await waitFor(() =>
		{
			expect(
				{
					pathname: currentRouter?.state.location.pathname,
					hash: currentRouter?.state.location.hash,
				},
			).toStrictEqual(
				{
					pathname: "/session/s-current",
					hash: customizeHash(
						{
							section: "plugins",
						},
					),
				},
			);
		});
	});

	describe("palette file drop zone (upstream ah useDropZone + Oc)", () =>
	{
		// Uploads never settle here, so their pending chips would outlive the palette into the next test.
		afterEach(() =>
		{
			for (const chip of getContextChips("command-palette-compose"))
				removeContextChip("command-palette-compose", chip.id);
		});

		const png = () =>
			new File(
				[new Uint8Array([1])],
				"dropped.png",
				{
					type: "image/png",
				},
			);
		const filesDrag = (files: readonly File[] = [png()]) => (
		{
			dataTransfer:
			{
				types: ["Files"],
				files,
			},
		});
		const zone = () => document.querySelector<HTMLElement>('[data-testid="palette-file-drop-zone"]');
		const zoneShape = () =>
		{
			const element = zone();
			return element === null
				? null
				:
					{
						className: element.className,
						zIndex: element.style.zIndex,
						ariaHidden: element.getAttribute("aria-hidden"),
						dragOver: element.getAttribute("data-drag-over"),
						children: element.childElementCount,
						wrapper: element.parentElement?.className,
					};
		};
		const IDLE =
		{
			className: "fixed inset-0 pointer-events-none",
			zIndex: "9000",
			ariaHidden: "true",
			dragOver: null,
			children: 0,
			wrapper: "cds-root pointer-events-auto contents",
		};
		const chipNames = () => getContextChips("command-palette-compose").map((chip) => chip.name);
		const switchToCompose = async (dialog: HTMLElement) =>
		{
			fireEvent.keyDown(
				within(dialog).getByRole("combobox"),
				{
					key: "Tab",
					code: "Tab",
				},
			);
			return within(dialog).findByRole(
				"combobox",
				{
					name: "Write a message…",
				},
			);
		};

		it("mounts an idle full-page zone in Search and Compose, shows upstream's overlay during a file drag, and unmounts on close", async () =>
		{
			const dialog = await openPalette();
			const search = zoneShape();
			await switchToCompose(dialog);
			const compose = zoneShape();

			const enterNotPrevented = fireEvent.dragEnter(document.body, filesDrag());
			const entered = zoneShape();
			const notPrevented = fireEvent.dragOver(document.body, filesDrag());
			const overlay = zone()?.firstElementChild;
			const frame = overlay?.children[2];
			const offTarget =
			{
				zone: zoneShape(),
				notPrevented,
				overlay:
				{
					className: overlay?.className,
					ariaHidden: overlay?.getAttribute("aria-hidden"),
					text: overlay?.textContent,
					layers: Array.from(overlay?.children ?? []).map((child) => child.className),
					frame: Array.from(frame?.children ?? []).map((child) => (
					{
						className: child.getAttribute("class"),
						style: child.getAttribute("style"),
					})),
					icons: Array.from(frame?.querySelectorAll("svg") ?? []).map((svg) => (
					{
						wrapper: svg.parentElement?.className,
						cds: svg.getAttribute("data-cds"),
						fontSize: svg.style.fontSize,
						rises: svg.classList.contains(
							"motion-safe:animate-[cds-drop-icon-rise_0.22s_cubic-bezier(0.215,0.61,0.355,1)_var(--rise-delay,0ms)_backwards]",
						),
						riseDelay: svg.style.getPropertyValue("--rise-delay"),
					})),
				},
			};
			const onZone = zone();
			fireEvent.dragOver(onZone ?? document.body, filesDrag());
			const onTarget = zoneShape();
			fireEvent.pointerMove(onZone ?? document.body);
			const dismissedOnTarget = zoneShape();
			fireEvent.dragEnd(document.body);
			const ended = zoneShape();
			fireEvent.dragOver(
				document.body,
				{
					dataTransfer:
					{
						types: ["text/plain"],
						files: [],
					},
				},
			);
			const textDrag = zoneShape();
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "Escape",
					code: "Escape",
				},
			);
			await waitFor(() =>
			{
				expect(screen.queryByRole("dialog")).toBeNull();
			});

			expect(
				{
					search,
					compose,
					enterNotPrevented,
					entered,
					offTarget,
					onTarget,
					dismissedOnTarget,
					ended,
					textDrag,
					closed: zone(),
				},
			).toStrictEqual(
				{
					search: IDLE,
					compose: IDLE,
					enterNotPrevented: false,
					entered:
					{
						...IDLE,
						className: "fixed inset-0",
						children: 1,
					},
					offTarget:
					{
						zone:
						{
							...IDLE,
							className: "fixed inset-0",
							children: 1,
						},
						notPrevented: false,
						overlay:
						{
							className: "pointer-events-none absolute inset-0 rounded-[inherit]",
							ariaHidden: "true",
							text: "Drop files here",
							layers: [
								"absolute inset-0 rounded-[inherit] backdrop-blur-[12px] motion-safe:animate-[cds-fade-in_0.15s_cubic-bezier(0.215,0.61,0.355,1)]",
								"absolute inset-0 rounded-[inherit] bg-page opacity-60 motion-safe:animate-[cds-fade-in_0.15s_cubic-bezier(0.215,0.61,0.355,1)]",
								"absolute flex flex-col items-center justify-center gap-2 inset-3.5 rounded-card shadow-[inset_0_0_0_2px_var(--color-fill-accent)] motion-safe:animate-[cds-drop-ring-in_0.15s_cubic-bezier(0.215,0.61,0.355,1)]",
							],
							frame: [
								{
									className:
										"absolute inset-0 rounded-[inherit] shadow-[inset_0_0_24px_0_color-mix(in_srgb,var(--color-fill-accent)_20%,transparent)] motion-safe:animate-[cds-fade-in_0.2s_cubic-bezier(0.215,0.61,0.355,1)_0.08s_backwards]",
									style: null,
								},
								{
									className: "flex items-end gap-3",
									style: "color: var(--color-fill-accent);",
								},
								{
									className: "text-body font-medium text-upstream-accent",
									style: null,
								},
							],
							icons: [
								{
									wrapper: "-rotate-[14deg]",
									cds: "Icon",
									fontSize: iconFontSize(ICON_SIZE_TABLE.xl.px),
									rises: true,
									riseDelay: "60ms",
								},
								{
									wrapper: "-translate-y-3",
									cds: "Icon",
									fontSize: iconFontSize(ICON_SIZE_TABLE.xl.px),
									rises: true,
									riseDelay: "",
								},
								{
									wrapper: "rotate-[14deg]",
									cds: "Icon",
									fontSize: iconFontSize(ICON_SIZE_TABLE.xl.px),
									rises: true,
									riseDelay: "120ms",
								},
							],
						},
					},
					onTarget:
					{
						...IDLE,
						className: "fixed inset-0",
						dragOver: "true",
						children: 1,
					},
					dismissedOnTarget:
					{
						...IDLE,
						dragOver: "true",
					},
					ended: IDLE,
					textDrag: IDLE,
					closed: null,
				},
			);
		});

		it("takes drops from a page target mounted underneath, attaching to Compose and never letting the browser open the file", async () =>
		{
			const pageDrop = vi.fn<(files: readonly File[]) => void>();
			function PageTarget()
			{
				const state = useFileDropTarget(
					{
						onFileDrop: pageDrop,
					},
				);
				return state === "idle" ? null : <ComposerDropScrim />;
			}
			render(<PageTarget />);
			const dialog = await openPalette();
			await switchToCompose(dialog);

			fireEvent.dragOver(document.body, filesDrag());
			const scrim = document.querySelector('[data-cds="ChatComposerDropScrim"]');
			const notPrevented = fireEvent.drop(zone() ?? document.body, filesDrag());
			await waitFor(() =>
			{
				expect(chipNames()).toStrictEqual(["dropped.png"]);
			});

			expect(
				{
					scrim,
					notPrevented,
					pageDrops: pageDrop.mock.calls.length,
					zone: zoneShape(),
				},
			).toStrictEqual(
				{
					scrim: null,
					notPrevented: false,
					pageDrops: 0,
					zone: IDLE,
				},
			);
		});

		it("flips a drop in Search to Compose for this open only, leaving cmdk-mode unwritten", async () =>
		{
			const dialog = await openPalette();

			fireEvent.drop(document.body, filesDrag());

			const composer = await within(dialog).findByRole(
				"combobox",
				{
					name: "Write a message…",
				},
			);
			await waitFor(() =>
			{
				expect(chipNames()).toStrictEqual(["dropped.png"]);
			});
			expect(
				{
					composer: composer.tagName,
					mode: localStorage.getItem("cmdk-mode"),
				},
			).toStrictEqual(
				{
					composer: "TEXTAREA",
					mode: null,
				},
			);
		});

		it("is off for a phone-latched open (upstream disabled = !composeEntry): a drop neither attaches nor flips to Compose", async () =>
		{
			vi.stubGlobal("matchMedia", (query: string) => (
			{
				matches: query === "(pointer: coarse), (hover: none)" || query === "(width < 40rem)",
				media: query,
				addEventListener()
				{
				},
				removeEventListener()
				{
				},
			}));
			const dialog = await openPalette();

			fireEvent.dragOver(document.body, filesDrag());
			const dragging = zoneShape();
			fireEvent.drop(document.body, filesDrag());
			await act(async () =>
			{
				await Promise.resolve();
			});

			expect(
				{
					dragging,
					input: within(dialog).getByRole("combobox").getAttribute("placeholder"),
					chips: chipNames(),
				},
			).toStrictEqual(
				{
					dragging: IDLE,
					input: "Search",
					chips: [],
				},
			);
		});

		it("still swallows a drop while picking a project, without attaching or switching view", async () =>
		{
			const dialog = await openPalette();
			const composer = await switchToCompose(dialog);
			fireEvent.change(
				composer,
				{
					target:
					{
						value: "fix the parser",
					},
				},
			);
			fireEvent.click(
				within(dialog).getByRole(
					"button",
					{
						name: "Send",
					},
				),
			);
			await waitFor(() =>
			{
				expect(groupLabels(dialog).map(([heading]) => heading)).toStrictEqual(["Choose a project"]);
			});

			const notPrevented = fireEvent.drop(document.body, filesDrag());
			await act(async () =>
			{
				await Promise.resolve();
			});

			expect(
				{
					notPrevented,
					chips: chipNames(),
					headings: groupLabels(dialog).map(([heading]) => heading),
				},
			).toStrictEqual(
				{
					notPrevented: false,
					chips: [],
					headings: ["Choose a project"],
				},
			);
		});

		it("lets a pointer dismiss a stuck overlay until the next file dragenter", async () =>
		{
			await openPalette();
			fireEvent.dragOver(document.body, filesDrag());
			const stuck = zoneShape();

			fireEvent.pointerMove(zone() ?? document.body);
			const dismissed = zoneShape();
			fireEvent.dragOver(document.body, filesDrag());
			const stillDismissed = zoneShape();
			fireEvent.dragEnter(window, filesDrag());
			fireEvent.dragOver(document.body, filesDrag());
			const again = zoneShape();

			expect(
				{
					stuck: stuck?.className,
					dismissed,
					stillDismissed,
					again: again?.className,
				},
			).toStrictEqual(
				{
					stuck: "fixed inset-0",
					dismissed: IDLE,
					stillDismissed: IDLE,
					again: "fixed inset-0",
				},
			);
		});

		it("flattens a dropped folder into its files, skipping junk, and rejects a folder over 20 files with upstream's toast", async () =>
		{
			const uploads: string[] = [];
			vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			{
				if (String(input).includes("/api/attachments")) uploads.push(String(input));
				return new Promise(() => {});
			});
			const fileEntry = (name: string, parent: string) => (
			{
				isFile: true,
				isDirectory: false,
				name,
				fullPath: `${parent}/${name}`,
				file: (success: (file: File) => void) =>
				{
					success(
						new File(
							["x"],
							name,
							{
								type: name.endsWith(".png") ? "image/png" : "text/plain",
							},
						),
					);
				},
			});
			const dirEntry = (name: string, parent: string, children: readonly object[]) => (
			{
				isFile: false,
				isDirectory: true,
				name,
				fullPath: `${parent}/${name}`,
				createReader: () =>
				{
					let done = false;
					return {
						readEntries: (success: (entries: readonly object[]) => void) =>
						{
							const batch = done ? [] : children;
							done = true;
							success(batch);
						},
					};
				},
			});
			const folder = (name: string, children: readonly object[]) =>
			{
				const entry = dirEntry(name, "", children);
				return {
					kind: "file",
					getAsFile: () => new File([], name),
					webkitGetAsEntry: () => entry,
				};
			};
			const dialog = await openPalette();
			const proj = folder("proj", [
				fileEntry("a.ts", "/proj"),
				dirEntry("sub", "/proj", [fileEntry("b.png", "/proj/sub")]),
				fileEntry(".DS_Store", "/proj"),
			]);
			const folderOf = (name: string, count: number) =>
				folder(
					name,
					Array.from(
						{
							length: count,
						},
						(_, i) => fileEntry(`f${i}.txt`, `/${name}`),
					),
				);
			const toastMessages = () =>
				Array.from(document.querySelectorAll('[data-toast][data-type="warning"] h2[data-toast-message]')).map(
					(heading) => heading.textContent,
				);
			const drop = (items: readonly object[]) =>
				fireEvent.drop(
					document.body,
					{
						dataTransfer:
						{
							types: ["Files"],
							items,
							files: [],
						},
					},
				);

			drop([folder("empty", [])]);
			drop([proj]);
			await waitFor(() =>
			{
				expect(chipNames()).toStrictEqual(["a.ts", "b.png"]);
			});
			const afterProj = chipNames();
			for (const chip of getContextChips("command-palette-compose"))
				removeContextChip("command-palette-compose", chip.id);
			const uploadsAfterProj = uploads.length;
			drop([folderOf("many", 25)]);
			await waitFor(() =>
			{
				expect(toastMessages()).toHaveLength(1);
			});
			const many =
			{
				chips: chipNames(),
				uploads: uploads.length - uploadsAfterProj,
			};
			drop([folderOf("twenty", 20)]);
			await waitFor(() =>
			{
				expect(chipNames()).toHaveLength(20);
			});

			expect(
				{
					afterProj,
					uploadsAfterProj,
					many,
					twenty: chipNames(),
					twentyUploads: uploads.length - uploadsAfterProj,
					toasts: toastMessages(),
					composeShown:
						within(dialog).queryByRole(
							"combobox",
							{
								name: "Write a message…",
							},
						) !== null,
					mode: localStorage.getItem("cmdk-mode"),
					dialogs: document.querySelectorAll(
						'[role="dialog"]:not([data-toast]), [role="alertdialog"]:not([data-toast])',
					).length,
				},
			).toStrictEqual(
				{
					afterProj: ["a.ts", "b.png"],
					uploadsAfterProj: 2,
					many:
					{
						chips: [],
						uploads: 0,
					},
					twenty: Array.from(
						{
							length: 20,
						},
						(_, i) => `f${i}.txt`,
					),
					twentyUploads: 20,
					toasts: ["You can add at most 20 attachments to a message. Please select fewer attachments."],
					composeShown: true,
					mode: null,
					dialogs: 1,
				},
			);
		});
	});
});

describe("CommandPalette Recents from the per-tab visit MRU", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
		window.sessionStorage.clear();
	});

	afterEach(() =>
	{
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		window.sessionStorage.clear();
	});

	function entry(kind: RecentEntry["kind"], id: string, href: string, title?: string): RecentEntry
	{
		return title === undefined
			?
				{
					key: `${kind}:${id}`,
					kind,
					href,
				}
			:
				{
					key: `${kind}:${id}`,
					kind,
					href,
					title,
				};
	}

	function recentsGroup(dialog: HTMLElement): Array<
	{
		value: string;
		label: string;
	}>
	{
		const group = [...dialog.querySelectorAll("[cmdk-group]")].find(
			(candidate) => candidate.querySelector("[cmdk-group-heading]")?.textContent === "Recents",
		);
		return [...(group?.querySelectorAll<HTMLElement>("[cmdk-item]") ?? [])].map((item) => (
		{
			value: item.dataset["value"] ?? "",
			label: item.querySelector("[data-palette-label]")?.textContent ?? "",
		}));
	}

	it("resolves delayed historical aliases without rereading the opening's visit order", async () =>
	{
		let resolveIdentity!: (response: Response) => void;
		const pending = new Promise<Response>((resolve) =>
		{
			resolveIdentity = resolve;
		});
		const fetch = vi.fn<(url: string) => Promise<Response>>(async (_url: string) => pending);
		vi.stubGlobal("fetch", fetch);
		saveRecents([
			entry("session", "session_alice_100", "/session/session_alice_100", "Recent Alice"),
			entry("plan", "alice-plan", "/plan/alice-plan", "Alice plan"),
			entry("session", "local-alice", "/session/local-alice", "Earlier Alice"),
		]);
		const dialog = await openPalette([]);
		// Upstream holds the empty view behind its pending skeleton until the recents settle (or 3s pass).
		expect(
			{
				skeleton: dialog.querySelector("[data-palette-skeleton][role=status]") !== null,
				recents: recentsGroup(dialog),
			},
		).toStrictEqual(
			{
				skeleton: true,
				recents: [],
			},
		);
		saveRecents([entry("plan", "new-plan", "/plan/new-plan", "New visit while open")]);
		act(() =>
		{
			resolveIdentity(
				Response.json(
					{
						sessionId: "local-alice",
					},
				),
			);
		});
		await waitFor(() =>
		{
			expect(recentsGroup(dialog)).toStrictEqual([
				{
					value: "session:local-alice",
					label: "Recent Alice",
				},
				{
					value: "recent:plan:alice-plan",
					label: "Alice plan",
				},
			]);
		});
		expect(fetch.mock.calls.map((call) => call[0])).toStrictEqual(["/api/sessions/session_alice_100/identity"]);
		fireEvent.click(
			within(dialog).getByRole(
				"option",
				{
					name: "Recent Alice",
				},
			),
		);
		await waitFor(() =>
		{
			expect(currentRouter?.state.location.pathname).toBe("/session/local-alice");
		});
	});

	it.each([404, 409])("omits historical aliases from actionable session rows after %s", async (status) =>
	{
		const fetch = vi.fn<(url: string) => Promise<Response>>().mockResolvedValue(
			Response.json(
				{
					error: "Fabricated alias failure",
				},
				{
					status,
				},
			),
		);
		vi.stubGlobal("fetch", fetch);
		saveRecents([
			entry("session", "session_alice_100", "/session/session_alice_100", "Unresolved Alice"),
			entry("plan", "alice-plan", "/plan/alice-plan", "Alice plan"),
		]);
		let client!: QueryClient;
		const dialog = await openPalette([], "/", (queryClient) =>
		{
			client = queryClient;
		});
		await waitFor(() =>
		{
			expect(client.getQueryState(sessionQueryKeys.identity("session_alice_100"))?.status).toBe("error");
		});
		expect(recentsGroup(dialog)).toStrictEqual([
			{
				value: "recent:plan:alice-plan",
				label: "Alice plan",
			},
		]);
		expect(fetch.mock.calls.map(([url]) => url)).toStrictEqual(["/api/sessions/session_alice_100/identity"]);
	});

	it("excludes the current resolved session even when history used its UUID", async () =>
	{
		saveRecents([
			entry("session", "local-alice", "/session/local-alice", "Current Alice"),
			entry("plan", "alice-plan", "/plan/alice-plan", "Alice plan"),
		]);
		const dialog = await openPalette([], "/session/session_alice_100", (client) =>
		{
			client.setQueryData(
				sessionQueryKeys.identity("session_alice_100"),
				{
					sessionId: "local-alice",
				},
			);
		});
		expect(recentsGroup(dialog)).toStrictEqual([
			{
				value: "recent:plan:alice-plan",
				label: "Alice plan",
			},
		]);
	});

	it("lists visited pages of every kind in MRU order, skipping the current page and subagents", async () =>
	{
		saveRecents([
			entry("session", "s-current", "/session/s-current", "Current page"),
			entry("plan", "big-plan", "/plan/big-plan", "Big plan"),
			entry("subagents", "s-current", "/session/s-current/subagents", "Subagents"),
			entry("memory", "proj/notes", "/memory/proj/notes", "Notes"),
			entry("project", "proj", "/project/proj", "proj"),
			entry("command", "user/deploy", "/command/user/deploy", "deploy"),
			entry("session", "s-2", "/session/s-2", "Visited session"),
		]);
		const dialog = await openPalette(
			[recentSession("s-9", "Newest by mtime"), recentSession("s-2", "Renamed session")],
			"/session/s-current",
		);

		await within(dialog).findByRole(
			"option",
			{
				name: /Big plan/,
			},
		);
		expect(recentsGroup(dialog)).toStrictEqual([
			{
				value: "recent:plan:big-plan",
				label: "Big plan",
			},
			{
				value: "recent:memory:proj/notes",
				label: "Notes",
			},
			{
				value: "recent:project:proj",
				label: "proj",
			},
			{
				value: "recent:command:user/deploy",
				label: "deploy",
			},
			{
				value: "session:s-2",
				label: "Renamed session",
			},
		]);
	});

	it("fits Needs attention plus visited Recents into 440px, without repeating attention sessions", async () =>
	{
		saveRecents([
			entry("session", "s-blocked", "/session/s-blocked", "Blocked one"),
			...Array.from(
				{
					length: 8,
				},
				(_, index) => entry("plan", `plan-${index}`, `/plan/plan-${index}`, `Plan ${index}`),
			),
		]);
		const dialog = await openPalette([
			recentSession("s-blocked", "Blocked one", "blocked"),
			recentSession("s-review", "Review one", "review"),
		]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Plan 0/,
			},
		);
		expect(groupLabels(dialog).slice(0, 2)).toStrictEqual([
			["Needs attention", ["Blocked one Awaiting input"]],
			["Recents", ["Plan 0", "Plan 1", "Plan 2", "Plan 3", "Plan 4", "Plan 5"]],
		]);
	});

	it("labels an untitled visit Untitled", async () =>
	{
		saveRecents([entry("plan", "no-title", "/plan/no-title")]);
		const dialog = await openPalette();

		await within(dialog).findByRole(
			"option",
			{
				name: /Untitled/,
			},
		);
		expect(recentsGroup(dialog)).toStrictEqual([
			{
				value: "recent:plan:no-title",
				label: "Untitled",
			},
		]);
	});

	it("keeps upstream's 9-row Recents pool, which the fitter trims to 8 rows beside New session", async () =>
	{
		const dialog = await openPalette(
			Array.from(
				{
					length: 10,
				},
				(_, index) => recentSession(`s-${index}`, `Recent ${index}`),
			),
		);

		await within(dialog).findByRole(
			"option",
			{
				name: /Recent 0/,
			},
		);
		expect(groupLabels(dialog)).toStrictEqual([
			[
				"Recents",
				Array.from(
					{
						length: 8,
					},
					(_, index) => `Recent ${index}`,
				),
			],
			["Actions", ["New session"]],
		]);
	});

	it("keeps upstream's 9-row pool for visited recents too, fitted to 8 rows", async () =>
	{
		saveRecents(
			Array.from(
				{
					length: 10,
				},
				(_, index) => entry("plan", `plan-${index}`, `/plan/plan-${index}`, `Plan ${index}`),
			),
		);
		const dialog = await openPalette([]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Plan 0/,
			},
		);
		expect(recentsGroup(dialog).map((row) => row.label)).toStrictEqual(
			Array.from(
				{
					length: 8,
				},
				(_, index) => `Plan ${index}`,
			),
		);
	});

	it("falls back to mtime-ordered sessions when the MRU is empty", async () =>
	{
		const dialog = await openPalette([recentSession("s-1", "Newest"), recentSession("s-2", "Older")]);

		await within(dialog).findByRole(
			"option",
			{
				name: /Newest/,
			},
		);
		expect(recentsGroup(dialog)).toStrictEqual([
			{
				value: "session:s-1",
				label: "Newest",
			},
			{
				value: "session:s-2",
				label: "Older",
			},
		]);
	});

	it("falls back to mtime-ordered sessions when the MRU holds only the current page", async () =>
	{
		saveRecents([entry("session", "s-current", "/session/s-current", "Current page")]);
		const dialog = await openPalette(
			[recentSession("s-current", "Current page"), recentSession("s-1", "Newest")],
			"/session/s-current",
		);

		await within(dialog).findByRole(
			"option",
			{
				name: /Newest/,
			},
		);
		expect(recentsGroup(dialog)).toStrictEqual([
			{
				value: "session:s-1",
				label: "Newest",
			},
		]);
	});

	it("navigates to a recent page on select", async () =>
	{
		saveRecents([entry("plan", "big-plan", "/plan/big-plan", "Big plan")]);
		const dialog = await openPalette();

		fireEvent.click(
			await within(dialog).findByRole(
				"option",
				{
					name: /Big plan/,
				},
			),
		);

		await waitFor(() =>
		{
			expect(currentRouter?.state.location.pathname).toBe("/plan/big-plan");
		});
	});
});

const HOUR_MS = 60 * 60_000;

function artifact(id: string, title: string, publishedAgoMs: number): ArtifactSummary
{
	return {
		url: `https://claude.ai/code/artifact/${id}`,
		id,
		kind: "html",
		icon: null,
		title,
		description: null,
		sourcePath: null,
		sourceExists: false,
		sourceModifiedAt: null,
		thumbnailUrl: null,
		audience: null,
		firstSeenAt: Date.now() - publishedAgoMs,
		lastPublishedAt: Date.now() - publishedAgoMs,
		lastOpenedAt: null,
		publishCount: 1,
		sessionId: "sess-1",
		projectId: "-users-dev-project-a",
	};
}

function routine(toolUseId: string, overrides: Partial<Routine>): Routine
{
	return {
		toolUseId,
		recordUuid: null,
		kind: "cron",
		routineId: null,
		name: null,
		schedule: "0 9 * * *",
		humanSchedule: "Every day at 9:00 AM",
		delaySeconds: null,
		runOnceAt: null,
		recurring: true,
		durable: true,
		prompt: "Check the build",
		createdAt: 0,
		deletedAt: null,
		sessionId: "sess-1",
		projectId: "-users-dev-project-a",
		sessionTitle: null,
		status: "active",
		nextRunAt: null,
		...overrides,
	};
}

describe("CommandPalette Artifacts and Scheduled tabs", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function seedLocal(queryClient: QueryClient)
	{
		queryClient.setQueryData(artifactsQueryOptions.queryKey, [
			artifact("art-old", "Old dashboard", 240 * HOUR_MS),
			artifact("art-new", "New report", 0),
			artifact("art-mid", "Mid deck", HOUR_MS / 2),
		]);
		queryClient.setQueryData(routinesQueryOptions.queryKey, [
			routine(
				"r-sched",
				{
					name: "Nightly digest",
				},
			),
			routine(
				"r-done",
				{
					prompt: "Finished job",
					status: "completed",
				},
			),
		]);
	}

	function resultRows(dialog: HTMLElement)
	{
		return [
			...within(dialog)
				.getByRole(
					"group",
					{
						name: "Search results",
					},
				)
				.querySelectorAll("[cmdk-item]"),
		].map((item) => (
		{
			label: item.querySelector("[data-palette-label]")?.textContent ?? "",
			meta: item.querySelector("[data-palette-meta]")?.textContent ?? "",
		}));
	}

	it("shows upstream's no-wrap ghost Compose Tab view hint on the default ⌘K Search open too", async () =>
	{
		const dialog = await openPalette();
		const row = footer(dialog)?.children[0] as HTMLElement;
		const hint = row.lastElementChild as HTMLButtonElement;
		expect(
			{
				tag: hint.tagName,
				name:
					within(row).getByRole(
						"button",
						{
							name: "Compose",
						},
					) === hint,
				keys: hint.getAttribute("aria-keyshortcuts"),
				ownKeys: hint.hasAttribute("data-palette-own-keys"),
				className: hint.className,
				content: [...hint.children].map((child) => [child.tagName, child.className]),
				inner: [...(hint.firstElementChild?.childNodes ?? [])].map((node) => node.nodeName),
				label: hint.firstElementChild?.firstChild?.textContent,
				kbd: [hint.querySelector("kbd")?.textContent, hint.querySelector("kbd")?.className],
			},
		).toStrictEqual(
			{
				tag: "BUTTON",
				content: [["SPAN", "inline-flex min-w-0 items-center gap-1"]],
				inner: ["#text", "KBD"],
				label: "Compose",
				name: true,
				keys: "Tab",
				ownKeys: true,
				className:
					"inline-flex py-[calc((1.25rem-1lh)/2)] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-r4 px-1.5 text-caption text-ink-muted hover:bg-fill-ghost-hover disabled:pointer-events-none disabled:opacity-40",
				kbd: [
					"Tab",
					"ms-1 inline-flex shrink-0 items-center justify-center h-[calc(1em+6px)] rounded-r3 [color:var(--shortcut-cap-ink)] bg-transparent border border-[color:var(--shortcut-cap-line)] [font-family:inherit] [font-variation-settings:inherit] [line-height:1] min-w-[calc(1em+6px)] px-[3px]",
				],
			},
		);

		const input = within(dialog).getByRole(
			"combobox",
			{
				name: "Search",
			},
		);
		input.focus();
		const pressed = fireEvent.mouseDown(hint);
		fireEvent.click(hint);

		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		expect(
			{
				pressed,
				focused: document.activeElement?.tagName,
			},
		).toStrictEqual(
			{
				pressed: false,
				focused: "TEXTAREA",
			},
		);
	});

	it("opens the sidebar Search entry without the floating pill, with upstream's right-aligned Compose Tab footer hint", async () =>
	{
		const composer = await renderPalette();
		pressK(
			composer,
			{
				metaKey: true,
				shiftKey: true,
			},
		);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Search",
			},
		);
		const hint = within(footer(dialog) as HTMLElement).getByRole(
			"button",
			{
				name: /^Compose/,
			},
		);
		expect(
			{
				pill: within(dialog).queryByRole(
					"radiogroup",
					{
						name: "Search or compose",
					},
				),
				keys: hint.getAttribute("aria-keyshortcuts"),
				kbd: hint.querySelector("kbd")?.textContent,
			},
		).toStrictEqual(
			{
				pill: null,
				keys: "Tab",
				kbd: "Tab",
			},
		);

		fireEvent.click(hint);

		expect(await within(dialog).findByText("Send")).toBeTruthy();
	});

	it("centres the card on upstream's fixed 573.9px settled height on a bg-surface-popover card, capped at 15vh on medium and 25vh on wide screens", async () =>
	{
		const dialog = await openPalette();
		const classes = dialog.className.split(" ");
		expect(
			{
				tops: classes.filter((name) => /^(sm:|lg:)?(top-|\[--cp-)/.test(name)),
				inline: dialog.style.top,
				settled: dialog.style.getPropertyValue("--cp-settled-h"),
				surface: dialog
					.querySelector("[cmdk-root]")
					?.parentElement?.className.split(" ")
					.filter((name) => name.startsWith("bg-surface")),
			},
		).toStrictEqual(
			{
				tops: [
					"top-[var(--cp-top)]",
					"[--cp-inset:0px]",
					"[--cp-clearance:0px]",
					"[--cp-top:1rem]",
					"sm:[--cp-cap:15vh]",
					"lg:[--cp-cap:25vh]",
					"sm:[--cp-top:max(var(--cp-clearance),min(var(--cp-cap),max(calc(var(--cp-inset)+2rem),calc((100vh-var(--cp-settled-h)+var(--cp-inset))/2))))]",
				],
				inline: "",
				settled: "573.9px",
				surface: ["bg-surface-popover"],
			},
		);
	});

	it("takes over from the loading shell without the backdrop fade-in, and fades in on later opens", async () =>
	{
		const fadeIn = () =>
			document.querySelector(".bg-backdrop")?.className.includes("data-[starting-style]:opacity-0") ?? null;
		const composer = await renderPalette();
		setPaletteLoadingShown(true);
		await pressOpen(composer);
		const handoff = fadeIn();
		fireEvent.keyDown(
			document.activeElement ?? document.body,
			{
				key: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		const cleared = paletteLoadingShown();
		await pressOpen(composer);
		expect(
			{
				handoff,
				cleared,
				later: fadeIn(),
			},
		).toStrictEqual(
			{
				handoff: false,
				cleared: false,
				later: true,
			},
		);
	});

	it("opens on the keys typed while its module loaded, in the opening view, with the caret at the end", async () =>
	{
		appendPaletteKey("a");
		appendPaletteKey("c");
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");
		if (!(input instanceof HTMLTextAreaElement)) throw new Error("no textarea");
		expect(
			{
				value: input.value,
				caret: [input.selectionStart, input.selectionEnd],
				buffered: readPaletteKeys(),
			},
		).toStrictEqual(
			{
				value: "ac",
				caret: [2, 2],
				buffered: "",
			},
		);
	});

	it("puts the keys typed while loading into Compose when the palette opens in Compose", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		appendPaletteKey("h");
		appendPaletteKey("i");
		const dialog = await openPalette();
		const input = await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);
		if (!(input instanceof HTMLTextAreaElement)) throw new Error("no textarea");
		expect(
			{
				compose: input.value,
				buffered: readPaletteKeys(),
			},
		).toStrictEqual(
			{
				compose: "hi",
				buffered: "",
			},
		);
	});

	it("renders no floating Search/Compose segmented control in either view, like upstream", async () =>
	{
		localStorage.setItem("cmdk-mode", "compose");
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			within(dialog).queryByRole(
				"radiogroup",
				{
					name: "Search or compose",
				},
			),
		).toBeNull();
	});

	it("styles every type tab muted with no own background; the active ink and pill come from data-active", async () =>
	{
		const dialog = await openPalette();

		expect(
			within(dialog)
				.getAllByRole("tab")
				.map((tab) => [
					tab.textContent,
					tab.className.split(/\s+/).some((name) => name.startsWith("bg-")),
					tab.classList.contains("font-medium"),
					tab.classList.contains("text-ink-muted"),
				]),
		).toStrictEqual(
			["All", "Artifacts", "Code", "Projects", "Scheduled", "Plans", "Memories", "Files"].map((label) => [
				label,
				false,
				true,
				true,
			]),
		);
	});

	it("rounds every option to upstream's 8px with rounded-r6", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);

		const options = within(dialog).getAllByRole("option");
		expect(
			options.filter((option) => !option.classList.contains("rounded-r6")).map((o) => o.textContent),
		).toStrictEqual([]);
		expect(options.some((option) => option.classList.contains("rounded-lg"))).toBe(false);
	});

	it("renders the type tabs in upstream order with the local ones last", async () =>
	{
		const dialog = await openPalette();

		expect(
			within(
				within(dialog).getByRole(
					"tablist",
					{
						name: "Type",
					},
				),
			)
				.getAllByRole("tab")
				.map((tab) => tab.textContent),
		).toStrictEqual(["All", "Artifacts", "Code", "Projects", "Scheduled", "Plans", "Memories", "Files"]);
	});

	it("lists the artifacts newest first with a relative time on the Artifacts tab", async () =>
	{
		const dialog = await openPalette(undefined, "/", seedLocal);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Artifacts",
				},
			),
		);

		expect(resultRows(dialog)).toStrictEqual([
			{
				label: "New report",
				meta: "Just now",
			},
			{
				label: "Mid deck",
				meta: "Past hour",
			},
			{
				label: "Old dashboard",
				meta: "Past month",
			},
		]);
	});

	it("filters artifacts by the query text and opens the artifact page", async () =>
	{
		const dialog = await openPalette(undefined, "/", seedLocal);
		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Artifacts",
				},
			),
		);

		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "deck",
				},
			},
		);
		const rows = resultRows(dialog);
		const row = dialog.querySelector('[cmdk-item][data-item-type="artifact"]');
		if (row === null) throw new Error("no artifact row");
		fireEvent.click(row);

		expect(rows).toStrictEqual([
			{
				label: "Mid deck",
				meta: "Past hour",
			},
		]);
		await waitFor(() =>
		{
			expect(currentRouter?.state.location.pathname).toBe("/artifact/art-mid");
		});
	});

	// Upstream c74dd5c13 `x_(…, "palette", <Icon name={data.icon} size="md" class="shrink-0">)`.
	it("marks a typed artifact row with the bare 20px tinted ArtifactMark and an untyped one with its own glyph", async () =>
	{
		const dialog = await openPalette(undefined, "/", (queryClient) =>
		{
			queryClient.setQueryData(artifactsQueryOptions.queryKey, [
				{
					...artifact("art-docs", "Quarterly plan", 0),
					kind: "docs",
				},
				{
					...artifact("art-chart", "Cash chart", HOUR_MS),
					icon: "chart",
				},
				artifact("art-plain", "Plain page", 2 * HOUR_MS),
			]);
		});
		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Artifacts",
				},
			),
		);
		const icons = [...dialog.querySelectorAll('[cmdk-item][data-item-type="artifact"]')].map((row) =>
		{
			const mark = row.querySelector<HTMLElement>("[data-artifact-mark]");
			const svg = row.querySelector("svg");
			return {
				mark:
					mark === null
						? null
						: [mark.dataset["artifactMark"], mark.dataset["artifactMarkSize"], mark.className],
				glyph: [...(svg?.classList ?? [])].find((name) => name.startsWith("lucide-")),
				px: svg?.style.fontSize,
			};
		});
		const px = "calc(1.25rem * var(--cds-rem-scale, 1))";
		expect(icons).toStrictEqual([
			{
				mark: ["document", "menu", "flex shrink-0 items-center justify-center text-tint-blue"],
				glyph: "lucide-file",
				px,
			},
			{
				mark: null,
				glyph: "lucide-chart-column",
				px,
			},
			{
				mark: null,
				glyph: "lucide-shapes",
				px,
			},
		]);
	});

	it("lists active routines with their schedule on the Scheduled tab and opens the routine's session", async () =>
	{
		const dialog = await openPalette(undefined, "/", seedLocal);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Scheduled",
				},
			),
		);
		const rows = resultRows(dialog);
		fireEvent.click(
			within(dialog).getByRole(
				"option",
				{
					name: /Nightly digest/,
				},
			),
		);

		expect(rows).toStrictEqual([
			{
				label: "Nightly digest",
				meta: "Every day at 9:00 AM",
			},
		]);
		await waitFor(() =>
		{
			expect(currentRouter?.state.location.pathname).toBe("/session/sess-1");
		});
	});
});

describe("CommandPalette Plans, Memories and Files tabs with an empty query", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

	function memoryList(
		project: string,
		filename: string,
		title: string,
		agoMs: number,
	): z.infer<typeof MemoryListResponse>
	{
		return {
			project:
			{
				id: project,
				name: project,
				projectPath: null,
			},
			memories: [
				{
					filename,
					title,
					mtime: ago(agoMs),
					project,
				},
			],
		};
	}

	function seedDocs(queryClient: QueryClient)
	{
		queryClient.setQueryData(plansQueryOptions().queryKey, [
			{
				filename: "old-plan.md",
				title: "Old plan",
				mtime: ago(240 * HOUR_MS),
				projects: [],
			},
			{
				filename: "new-plan.md",
				title: "New plan",
				mtime: ago(0),
				projects: [],
			},
			{
				filename: "mid-plan.md",
				title: "Mid plan",
				mtime: ago(HOUR_MS / 2),
				projects: [],
			},
		]);
		const project = (id: string, memoryCount: number) => (
		{
			id,
			name: id,
			projectPath: null,
			sessionCount: 1,
			memoryCount,
			planCount: 0,
			taskCount: 0,
			activeCount: 0,
			lastSessionCreatedAt: 0,
			lastActivity: ago(0),
		});
		queryClient.setQueryData(projectsQueryOptions().queryKey, [
			project("proj-a", 1),
			project("proj-b", 1),
			project("proj-none", 0),
		]);
		queryClient.setQueryData(
			projectMemoriesQueryOptions("proj-a").queryKey,
			memoryList("proj-a", "old.md", "Old memory", 240 * HOUR_MS),
		);
		queryClient.setQueryData(
			projectMemoriesQueryOptions("proj-b").queryKey,
			memoryList("proj-b", "new.md", "New memory", 0),
		);
	}

	function resultRows(dialog: HTMLElement)
	{
		return [
			...within(dialog)
				.getByRole(
					"group",
					{
						name: "Search results",
					},
				)
				.querySelectorAll("[cmdk-item]"),
		].map((item) => (
		{
			label: item.querySelector("[data-palette-label]")?.textContent ?? "",
			meta: item.querySelector("[data-palette-meta]")?.textContent ?? "",
		}));
	}

	it("lists the recent plans newest first on the Plans tab", async () =>
	{
		const dialog = await openPalette(undefined, "/", seedDocs);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Plans",
				},
			),
		);

		expect(resultRows(dialog)).toStrictEqual([
			{
				label: "New plan",
				meta: "Just now",
			},
			{
				label: "Mid plan",
				meta: "Past hour",
			},
			{
				label: "Old plan",
				meta: "Past month",
			},
		]);
	});

	it("lists the recent memories across projects newest first on the Memories tab", async () =>
	{
		const dialog = await openPalette(undefined, "/", seedDocs);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Memories",
				},
			),
		);

		expect(resultRows(dialog)).toStrictEqual([
			{
				label: "New memory",
				meta: "Just now",
			},
			{
				label: "Old memory",
				meta: "Past month",
			},
		]);
	});

	it("caps the Projects tab at PALETTE_RECENT_LIMIT rows, like every upstream tab", async () =>
	{
		const projects = Array.from(
			{
				length: 30,
			},
			(_, index) => (
			{
				id: `proj-${index}`,
				name: `proj-${index}`,
				projectPath: null,
				sessionCount: 1,
				memoryCount: 0,
				planCount: 0,
				taskCount: 0,
				activeCount: 0,
				lastSessionCreatedAt: 0,
				lastActivity: ago(0),
			}),
		);
		const dialog = await openPalette(undefined, "/", (queryClient) =>
		{
			queryClient.setQueryData(projectsQueryOptions().queryKey, projects);
		});

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Projects",
				},
			),
		);

		expect(resultRows(dialog).map((row) => row.label)).toStrictEqual(
			projects.slice(0, PALETTE_RECENT_LIMIT).map((project) => project.name),
		);
	});

	function selection(dialog: HTMLElement)
	{
		const first = within(dialog)
			.getByRole(
				"group",
				{
					name: "Search results",
				},
			)
			.querySelector("[cmdk-item]");
		return {
			label: first?.querySelector("[data-palette-label]")?.textContent,
			dataSelected: first?.getAttribute("data-selected"),
			ariaSelected: first?.getAttribute("aria-selected"),
			activedescendant: within(dialog).getByRole("combobox").getAttribute("aria-activedescendant") === first?.id,
		};
	}

	it("selects row 0 on every tab change, as upstream's pg={index:0}", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Refactor auth module")], "/", (queryClient) =>
		{
			seedDocs(queryClient);
			queryClient.setQueryData(artifactsQueryOptions.queryKey, [
				artifact("art-new", "New report", 0),
				artifact("art-old", "Old dashboard", HOUR_MS),
			]);
		});
		const input = within(dialog).getByRole("combobox");

		fireEvent.keyDown(
			input,
			{
				key: "ArrowRight",
				code: "ArrowRight",
			},
		);
		const artifacts = selection(dialog);
		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Projects",
				},
			),
		);
		const projectsTab = selection(dialog);
		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Plans",
				},
			),
		);
		const plansTab = selection(dialog);

		expect(
			{
				artifacts,
				projectsTab,
				plansTab,
			},
		).toStrictEqual(
			{
				artifacts:
				{
					label: "New report",
					dataSelected: "true",
					ariaSelected: "true",
					activedescendant: true,
				},
				projectsTab:
				{
					label: "proj-a",
					dataSelected: "true",
					ariaSelected: "true",
					activedescendant: true,
				},
				plansTab:
				{
					label: "New plan",
					dataSelected: "true",
					ariaSelected: "true",
					activedescendant: true,
				},
			},
		);
	});

	it("keeps New session selected over row 0 when a tab change keeps a long prompt's Quick actions on top", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Refactor auth module")], "/", (queryClient) =>
		{
			queryClient.setQueryData(artifactsQueryOptions.queryKey, [artifact("art-new", "New report", 0)]);
		});
		const input = within(dialog).getByRole("combobox");
		fireEvent.change(
			input,
			{
				target:
				{
					value: `re ${"x".repeat(50)}`,
				},
			},
		);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Artifacts",
				},
			),
		);
		const selected = dialog.querySelector('[cmdk-item][data-selected="true"]');

		expect(
			{
				value: selected?.getAttribute("data-value"),
				activedescendant: input.getAttribute("aria-activedescendant") === selected?.id,
			},
		).toStrictEqual(
			{
				value: "start:new-session",
				activedescendant: true,
			},
		);
	});

	it("prompts to type on the empty-query Files tab, keeping upstream's Search all", async () =>
	{
		const dialog = await openPalette(undefined, "/", seedDocs);

		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Files",
				},
			),
		);

		expect(
			{
				rows: resultRows(dialog),
				empty: within(dialog).getByText(
					"Type to search file contents",
					{
						selector: "p",
					},
				).className,
				button: within(dialog).getByRole(
					"button",
					{
						name: "Search all",
					},
				).textContent,
			},
		).toStrictEqual(
			{
				rows: [],
				empty: "m-0 max-w-full break-words text-secondary",
				button: "Search all",
			},
		);
	});
});

describe("CommandPalette filter values", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function typeQuery(dialog: HTMLElement, value: string)
	{
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value,
				},
			},
		);
	}

	function resultLabels(dialog: HTMLElement): string[]
	{
		return [
			...within(dialog)
				.getByRole(
					"group",
					{
						name: "Search results",
					},
				)
				.querySelectorAll("[cmdk-item]"),
		].map((item) => item.querySelector("[data-palette-label]")?.textContent ?? "");
	}

	function sessionLabels(dialog: HTMLElement): string[]
	{
		return [...dialog.querySelectorAll('[cmdk-item][data-item-type="code_session"]')].map(
			(item) => item.querySelector("[data-palette-label]")?.textContent ?? "",
		);
	}

	it("highlights every occurrence of the whole query phrase in action and nav labels, like upstream's xk", async () =>
	{
		const dialog = await openPalette();
		const labelHtml = (query: string, label: string) =>
		{
			typeQuery(dialog, query);
			return [...dialog.querySelectorAll("[cmdk-item] [data-palette-label]")].find(
				(element) => element.textContent === label,
			)?.innerHTML;
		};
		const hit = (text: string) => `<span class="font-semibold text-primary">${text}</span>`;

		expect(
			{
				prefix: labelHtml("sett", "Settings → Usage"),
				originalCase: labelHtml("Tog", "Toggle sidebar"),
				trimmed: labelHtml("  tog  ", "Toggle sidebar"),
				phrase: labelHtml("toggle side", "Toggle sidebar"),
				keywordOnly: labelHtml("repo", "Projects"),
				// actions:true lifts the cap of 7, which "e"'s best-scoring actions fill before these two; it stays
				// applied as a filter, so these run last.
				everyOccurrence: labelHtml("actions:true e", "Search sessions"),
				adjacentHits: labelHtml("actions:true g", "Toggle sidebar"),
			},
		).toStrictEqual(
			{
				prefix: `${hit("Sett")}<span>ings → Usage</span>`,
				everyOccurrence: `<span>S</span>${hit("e")}<span>arch s</span>${hit("e")}<span>ssions</span>`,
				adjacentHits: `<span>To</span>${hit("g")}${hit("g")}<span>le sidebar</span>`,
				originalCase: `${hit("Tog")}<span>gle sidebar</span>`,
				trimmed: `${hit("Tog")}<span>gle sidebar</span>`,
				phrase: `${hit("Toggle side")}<span>bar</span>`,
				keywordOnly: "<span>Projects</span>",
			},
		);
	});

	it("lists the Date values under a Date heading after date:", async () =>
	{
		const dialog = await openPalette();

		typeQuery(dialog, "date:");

		expect(
			{
				groups: groupLabels(dialog),
				empty: within(dialog).queryByText(/No results/u),
				results: within(dialog).queryByRole(
					"group",
					{
						name: "Search results",
					},
				),
			},
		).toStrictEqual(
			{
				groups: [["Date", ["Today", "Past week", "Past month"]]],
				empty: null,
				results: null,
			},
		);
	});

	it("completes the token when a value is chosen", async () =>
	{
		const dialog = await openPalette();
		typeQuery(dialog, "fix date:");

		fireEvent.click(
			within(dialog).getByRole(
				"option",
				{
					name: /Past week/u,
				},
			),
		);

		expect(
			{
				value: within(dialog).getByRole<HTMLTextAreaElement>("combobox").value,
				chips: [...dialog.querySelectorAll("[data-filter]")].map((chip) => chip.getAttribute("aria-label")),
			},
		).toStrictEqual(
			{
				value: "fix ",
				chips: ["Date Past week"],
			},
		);
	});

	it("lists the recent repos under Repo after repo:", async () =>
	{
		const dialog = await openPalette([
			{
				...recentSession("sess-1", "One"),
				project: "-Users-dev-claude-code-plans",
				projectName: "claude-code-plans",
			},
			{
				...recentSession("sess-2", "Two"),
				project: "-Users-dev-avalon",
				projectName: "avalon",
			},
			{
				...recentSession("sess-3", "Three"),
				project: "-Users-dev-claude-code-plans",
				projectName: "claude-code-plans",
			},
		]);

		typeQuery(dialog, "repo:");

		expect(groupLabels(dialog)).toStrictEqual([["Repo", ["claude-code-plans", "avalon"]]]);
	});

	it("narrows and commits repo: by the cwd basename, not the encoded project id", async () =>
	{
		const dialog = await openPalette([
			{
				...recentSession("sess-1", "One"),
				project: "-Users-craig-projects-cublitz",
				projectName: "cublitz",
			},
			{
				...recentSession("sess-2", "Two"),
				project: "-Users-craig-projects-claude-code-plans",
				projectName: "claude-code-plans",
			},
		]);

		typeQuery(dialog, "repo:cub");
		const narrowed = groupLabels(dialog);
		typeQuery(dialog, "repo:cublitz ");

		expect(
			{
				narrowed,
				value: within(dialog).getByRole<HTMLTextAreaElement>("combobox").value,
				chip: dialog.querySelector('[role=group][data-filter="repo"]')?.getAttribute("aria-label") ?? null,
			},
		).toStrictEqual(
			{
				narrowed: [["Repo", ["cublitz"]]],
				value: "",
				chip: "Repo cublitz",
			},
		);
	});

	it("commits the Archived and Actions chips straight from their hints, with no value list", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		const state = () => (
		{
			value: input.value,
			headings: groupLabels(dialog).map(([heading]) => heading),
			chips: [...dialog.querySelectorAll("[role=group][data-filter]")].map((chip) =>
				chip.getAttribute("aria-label"),
			),
		});

		typeQuery(dialog, "/");
		fireEvent.click(dialog.querySelector('[cmdk-item][data-value="filter:archived"]')!);
		const archived = state();
		typeQuery(dialog, "/act");
		fireEvent.click(dialog.querySelector('[cmdk-item][data-value="filter:actions"]')!);
		const actions = state();

		expect(
			{
				archived:
				{
					...archived,
					headings: archived.headings.includes("Archived"),
				},
				actions:
				{
					...actions,
					headings: actions.headings.includes("Actions"),
				},
			},
		).toStrictEqual(
			{
				archived:
				{
					value: "",
					headings: false,
					chips: ["Archived"],
				},
				actions:
				{
					value: "",
					headings: false,
					chips: ["Actions"],
				},
			},
		);
	});

	it("shows Actions mode like upstream: chip, Search actions placeholder, no active tab, no Actions hint", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		const state = () => (
		{
			chips: [...dialog.querySelectorAll("[role=group][data-filter]")].map((chip) => [
				chip.getAttribute("data-filter"),
				chip.getAttribute("aria-label"),
				chip.textContent,
			]),
			placeholder: input.placeholder,
			selectedTabs: within(dialog)
				.getAllByRole("tab")
				.filter((tab) => tab.getAttribute("aria-selected") === "true" || tab.hasAttribute("data-active"))
				.map((tab) => tab.textContent),
			footer: [...(footer(dialog)?.querySelectorAll(":scope > div > div > div > span:first-child") ?? [])].map(
				(span) => span.textContent,
			),
		});

		typeQuery(dialog, "actions: ");
		const actionsMode = state();
		fireEvent.click(
			within(dialog).getByRole(
				"tab",
				{
					name: "Code",
				},
			),
		);
		const afterTab = state();

		expect(
			{
				actionsMode,
				afterTab,
			},
		).toStrictEqual(
			{
				actionsMode:
				{
					chips: [["actions", "Actions", "Actions"]],
					placeholder: "Search actions",
					selectedTabs: [],
					footer: ["Close", "Change type", "Filters"],
				},
				afterTab:
				{
					chips: [],
					placeholder: "Search",
					selectedTabs: ["Code"],
					footer: ["Close", "Change type", "Filters", "Actions"],
				},
			},
		);
	});

	it("narrows a value list by the typed prefix and commits the chosen value", async () =>
	{
		const dialog = await openPalette();

		typeQuery(dialog, "fix date:p");
		const narrowed = groupLabels(dialog);
		fireEvent.click(
			within(dialog).getByRole(
				"option",
				{
					name: /Past month/u,
				},
			),
		);

		expect(
			{
				narrowed,
				value: within(dialog).getByRole<HTMLTextAreaElement>("combobox").value,
				chips: [...dialog.querySelectorAll("[role=group][data-filter]")].map((chip) =>
					chip.getAttribute("aria-label"),
				),
			},
		).toStrictEqual(
			{
				narrowed: [["Date", ["Past week", "Past month"]]],
				value: "fix ",
				chips: ["Date Past month"],
			},
		);
	});

	it("never selects a New session row whose prompt is a filter token", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");

		typeQuery(dialog, "date:");
		fireEvent.click(
			within(dialog).getByRole(
				"option",
				{
					name: /Today/u,
				},
			),
		);
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				requestAnimationFrame(resolve);
			});
		});
		const picked =
		{
			selected: dialog.querySelector("[cmdk-item][data-selected=true]")?.getAttribute("data-value") ?? null,
			newSession: dialog.querySelector('[cmdk-item][data-value="start:new-session"]'),
		};
		typeQuery(dialog, "archived:true");

		expect(
			{
				picked:
				{
					...picked,
					selected: picked.selected?.startsWith("start:new-session") ?? false,
				},
				typedToken: dialog.querySelector('[cmdk-item][data-value="start:new-session"]'),
				value: input.value,
			},
		).toStrictEqual(
			{
				picked:
				{
					selected: false,
					newSession: null,
				},
				typedToken: null,
				value: "archived:true",
			},
		);
	});

	it("searches archived sessions only with archived:, like upstream", async () =>
	{
		const archivedSession =
		{
			...recentSession("sess-old", "Old archived refactor"),
			archived: true,
		};
		const dialog = await openPalette([recentSession("sess-1", "Refactor auth module")], "/", (queryClient) =>
		{
			queryClient.setQueryData(
				recentSessionsQueryOptions(PALETTE_RECENT_LIMIT, "archived").queryKey,
				{
					sessions: [archivedSession],
					nextCursor: null,
				},
			);
			// A decoy: the include-archived recents must not feed the Archived chip.
			queryClient.setQueryData(
				recentSessionsQueryOptions(PALETTE_RECENT_LIMIT, "all").queryKey,
				{
					sessions: [recentSession("sess-1", "Refactor auth module"), archivedSession],
					nextCursor: null,
				},
			);
		});

		typeQuery(dialog, "refactor");
		const withoutToken = sessionLabels(dialog);
		typeQuery(dialog, "archived: refactor");
		const withToken = sessionLabels(dialog);
		typeQuery(dialog, "");
		const listed = [...dialog.querySelectorAll('[cmdk-item][data-item-type="code_session"]')].map((item) => (
		{
			label: item.querySelector("[data-palette-label]")?.textContent ?? "",
			muted: item.hasAttribute("data-archived"),
		}));

		expect(
			{
				withoutToken,
				withToken,
				listed,
			},
		).toStrictEqual(
			{
				withoutToken: ["Refactor auth module"],
				withToken: ["Old archived refactor"],
				listed: [
					{
						label: "Old archived refactor",
						muted: true,
					},
				],
			},
		);
	});

	it("marks archived search rows with the palette Archived badge and muted text", async () =>
	{
		const archivedSession =
		{
			...recentSession("sess-old", "Old archived refactor"),
			archived: true,
		};
		const dialog = await openPalette([recentSession("sess-1", "Refactor auth module")], "/", (queryClient) =>
		{
			queryClient.setQueryData(
				recentSessionsQueryOptions(PALETTE_RECENT_LIMIT, "archived").queryKey,
				{
					sessions: [archivedSession],
					nextCursor: null,
				},
			);
		});

		typeQuery(dialog, "archived:true refactor");

		expect(
			[...dialog.querySelectorAll('[cmdk-item][data-item-type="code_session"]')].map((item) => (
			{
				label: item.querySelector("[data-palette-label]")?.textContent ?? "",
				badge: item.querySelector("[data-archived-badge]")?.textContent ?? null,
				muted: item.hasAttribute("data-archived"),
			})),
		).toStrictEqual([
			{
				label: "Old archived refactor",
				badge: "Archived",
				muted: true,
			},
		]);
	});

	it("joins upstream's PR #N and the time into a typed session row's secondary", async () =>
	{
		const mtime = new Date(Date.now() - 10 * 60_000).toISOString();
		const dialog = await openPalette([
			recentSession(
				"s-pr",
				"Refactor with PR",
				"done",
				{
					pr: PR_863,
					mtime,
				},
			),
			recentSession(
				"s-plain",
				"Refactor plain",
				"done",
				{
					mtime,
				},
			),
		]);

		typeQuery(dialog, "refactor");

		expect(
			[...dialog.querySelectorAll('[cmdk-item][data-item-type="code_session"]')].map((item) => (
			{
				label: item.querySelector("[data-palette-label]")?.textContent ?? "",
				meta: item.querySelector("[data-palette-meta]")?.textContent ?? "",
			})),
		).toStrictEqual([
			{
				label: "Refactor with PR",
				meta: "PR #863 · Past hour",
			},
			{
				label: "Refactor plain",
				meta: "Past hour",
			},
		]);
	});

	it("puts an archived row's PR #N and Archived badge in upstream's inline-flex secondary", async () =>
	{
		const mtime = new Date(Date.now() - 10 * 60_000).toISOString();
		const archivedSession = recentSession(
			"sess-old",
			"Old archived refactor",
			"done",
			{
				pr: PR_863,
				mtime,
				archived: true,
			},
		);
		const dialog = await openPalette([recentSession("sess-1", "Refactor auth module")], "/", (queryClient) =>
		{
			queryClient.setQueryData(
				recentSessionsQueryOptions(PALETTE_RECENT_LIMIT, "archived").queryKey,
				{
					sessions: [archivedSession],
					nextCursor: null,
				},
			);
		});

		typeQuery(dialog, "archived:true old");

		const meta = dialog.querySelector('[cmdk-item][data-item-type="code_session"] [data-palette-meta]');
		const wrapper = meta?.firstElementChild;
		expect(
			{
				wrapper: wrapper?.className.split(" "),
				parts: [...(wrapper?.childNodes ?? [])].map((node) =>
					node instanceof Element && node.hasAttribute("data-archived-badge") ? "badge" : node.textContent,
				),
			},
		).toStrictEqual(
			{
				wrapper: ["inline-flex", "items-center", "gap-1.5"],
				parts: ["PR #863 · Past hour", "badge"],
			},
		);
	});

	it("leaves focus on the region Jump to main content landed on once the palette has closed", async () =>
	{
		const main = document.createElement("div");
		main.setAttribute("data-focus-region", "main");
		main.tabIndex = -1;
		document.body.append(main);
		// A connected opener for the palette's final focus, and browser ordering: the region focuses while the
		// popup is still mounted for its exit animation.
		const opener = document.createElement("button");
		document.body.append(opener);
		opener.focus();
		const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) =>
		{
			queueMicrotask(() =>
			{
				cb(0);
			});
			return 0;
		});
		const dialog = await openPalette();

		typeQuery(dialog, "actions:true jump to main");
		fireEvent.click(within(dialog).getByRole("option", byLabel("Jump to main content")));
		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBe(null);
		});
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 50);
		});

		raf.mockRestore();

		expect(document.activeElement).toBe(main);
		main.remove();
		opener.remove();
	});

	it("interleaves actions and title rows by upstream's rank buckets", async () =>
	{
		const dialog = await openPalette([
			recentSession(
				"s-inside-word",
				"Fix keyshortcuts",
				"done",
				{
					mtime: new Date(2000).toISOString(),
				},
			),
			recentSession("s-1", "Fix shortcuts"),
			recentSession(
				"s-newer",
				"Newer shortcuts",
				"done",
				{
					mtime: new Date(1000).toISOString(),
				},
			),
			recentSession("s-2", "Shortcuts cleanup"),
			recentSession("s-3", "Keyboard layout"),
		]);

		typeQuery(dialog, "shortcuts");
		const shortcuts = resultLabels(dialog);
		typeQuery(dialog, "keyboard");

		// Rank 0 is a label prefix, rank 1 every token in the label; actions lead each rank.
		// Inside a rank, rows matched only inside a word come last, then newest first.
		expect(
			{
				shortcuts,
				keyboard: resultLabels(dialog),
			},
		).toStrictEqual(
			{
				shortcuts: [
					"Shortcuts cleanup",
					"Keyboard shortcuts",
					"Newer shortcuts",
					"Fix shortcuts",
					"Fix keyshortcuts",
				],
				keyboard: ["Keyboard shortcuts", "Keyboard layout"],
			},
		);
	});

	it("gives the headingless results group upstream's mt-2 class", async () =>
	{
		vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
			String(input).startsWith("/api/search?")
				? Response.json(
						{
							items: [],
						},
					)
				: new Promise(() => {}),
		);
		const dialog = await openPalette();

		typeQuery(dialog, "jump to");

		const group = within(dialog).getByRole(
			"group",
			{
				name: "Search results",
			},
		);
		await waitFor(() =>
		{
			expect(dialog.querySelector("[data-palette-skeleton]")).toBeNull();
		});
		expect(
			{
				className: group.className.split(" "),
				// First after the scroll shadow and its mask, so upstream's listbox-first rule leaves it at mt-0.
				first: group.previousElementSibling?.hasAttribute("data-palette-scroll-shadow"),
				// Upstream renders aria-busy only while loading (e.loading===!0||void 0), never "false".
				busy: group.getAttribute("aria-busy"),
				// Upstream's uf keeps the Fuse search's score order inside each rank bucket.
				actions: resultLabels(dialog).slice(0, 3),
			},
		).toStrictEqual(
			{
				className: ["[&:not([data-palette-scroll-shadow]+*)]:mt-2"],
				first: true,
				busy: null,
				actions: ["Jump to navigation", "Jump to input", "Jump to main content"],
			},
		);
	});

	it("restricts the list to Actions with actions:", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor")]);

		typeQuery(dialog, "actions:true sett");
		const narrowed = resultLabels(dialog);
		// Upstream (live 2026-11-28, settings rows gated off) lists New session first among the actions a typed "session"
		// matches; settings rows whose label starts with it rank above.
		typeQuery(dialog, "session");
		const typedSession = resultLabels(dialog).slice(0, 6);
		// A settings row is listed only for a typed query, with its section as the trailing secondary text.
		typeQuery(dialog, "actions:true theme");
		const themeRows = [...dialog.querySelectorAll('[cmdk-item][data-value="setting:general:theme"]')].map(
			(item) => (
			{
				label: item.querySelector("[data-palette-label]")?.textContent,
				secondary: item.querySelector("[data-palette-meta]")?.textContent,
			}),
		);
		typeQuery(dialog, "actions:true");

		// Upstream's strict Fuse matcher reaches "sett" only through the settings commands' own labels and hints.
		expect(
			{
				narrowed,
				typedSession,
				themeRows,
				all: resultLabels(dialog),
			},
		).toStrictEqual(
			{
				// Upstream's Fuse score order (shared Fuse 7.0.0 config), ties in catalog order.
				narrowed: [
					"Settings → Claude Config",
					"Settings → Usage",
					"Settings → Appearance",
					"Settings → Notifications",
					"Settings → Code",
					"Settings → Transcript",
					"Settings → Sessions",
					"Settings → Application",
					"Settings → Setup",
					"Settings → Storage",
					"Settings → AI features",
					"Reset settings",
					"Claude Code settings files",
				],
				typedSession: [
					"Sessions page grouping",
					"Session context brief",
					"New session",
					"Search sessions",
					"Settings → Sessions",
					"Archive inactive sessions",
				],
				themeRows: [
					{
						label: "Theme",
						secondary: "Settings → Appearance",
					},
				],
				all: [
					"New session",
					"Search sessions",
					"Keyboard shortcuts",
					"Toggle sidebar",
					"Mark all sessions seen",
					"Jump to navigation",
					"Jump to main content",
					"Jump to input",
					...SETTINGS_COMMAND_LABELS,
				],
			},
		);

		// Choosing a settings row closes the palette and deep-links Settings to that row; selecting it warms the dialog.
		vi.mocked(loadSettingsDialog).mockClear();
		typeQuery(dialog, "actions:true theme");
		const theme = within(dialog).getByRole("option", byLabel("Theme"));
		const warmed =
		{
			selected: theme.getAttribute("aria-selected"),
			onSelect: vi.mocked(loadSettingsDialog).mock.calls.length,
			onHover: 0,
		};
		fireEvent.pointerEnter(theme);
		warmed.onHover = vi.mocked(loadSettingsDialog).mock.calls.length - warmed.onSelect;
		fireEvent.click(theme);

		await waitFor(() =>
		{
			expect(
				{
					warmed,
					hash: currentRouter?.state.location.hash,
					palette: screen.queryByRole("dialog"),
				},
			).toStrictEqual(
				{
					warmed:
					{
						selected: "true",
						onSelect: 1,
						onHover: 1,
					},
					hash: "settings/general/theme",
					palette: null,
				},
			);
		});
	});

	it("lists settings rows outside the 7-row organic cap, which session rows still fill", async () =>
	{
		const dialog = await openPalette(
			Array.from(
				{
					length: 8,
				},
				(_, index) => recentSession(`sess-${index}`, `Font session ${index}`),
			),
		);

		typeQuery(dialog, "font");

		expect(resultLabels(dialog)).toStrictEqual([
			"Font session 0",
			"Font session 1",
			"Font session 2",
			"Font session 3",
			"Font session 4",
			"Font session 5",
			"Font session 6",
			"Code font size",
			"Interface font",
			"Response font",
			"Code font",
			"Transcript text size",
		]);
	});

	it("lists the pane commands in Actions mode after the session commands and before the jumps", async () =>
	{
		const hidden =
		{
			enabled: true,
			shown: false,
		};
		publishPanePaletteState(
			{
				sessionId: "sess-1",
				terminal: hidden,
				changes: hidden,
				files: hidden,
				sideChat: hidden,
				newTerminalEnabled: true,
				closePaneEnabled: true,
				paneExpanded: false,
				run: () =>
				{
				},
			},
		);
		try
		{
			const dialog = await openPalette([], "/session/sess-1");
			typeQuery(dialog, "actions:true");

			expect(resultLabels(dialog)).toStrictEqual([
				"New session",
				"Search sessions",
				"Keyboard shortcuts",
				"Toggle sidebar",
				"Mark all sessions seen",
				"Show terminal",
				"Show changes",
				"Show files",
				"Show side chat",
				"New terminal",
				"Close pane",
				"Expand pane",
				"Jump to navigation",
				"Jump to main content",
				"Jump to input",
				...SETTINGS_COMMAND_LABELS,
			]);
		}
		finally
		{
			clearPanePaletteState("sess-1");
		}
	});

	it("draws upstream's per-filter hint icons and neutral badge beside the Filter by label", async () =>
	{
		const dialog = await openPalette();

		typeQuery(dialog, "/");

		const rows = [...dialog.querySelectorAll('[cmdk-item][data-value^="filter:"]')];
		expect(
			{
				rows: rows.map((row) =>
				{
					const label = row.querySelector("[data-palette-label]");
					const badge = label?.nextElementSibling;
					return {
						icon: [...(row.querySelector("svg")?.classList ?? [])].filter((name) => name !== "lucide"),
						label: label?.textContent,
						badge: badge?.className.split(" ").toSorted(),
						badgeLabel: badge?.firstElementChild?.className,
						badgeText: badge?.textContent,
					};
				}),
				wrapper: rows[0]?.parentElement?.getAttribute("role") ?? null,
			},
		).toStrictEqual(
			{
				rows: [
					["lucide-clock", "Date"],
					["lucide-git-branch", "Repo"],
					["lucide-folder-open", "Project"],
					["lucide-shapes", "Type"],
					["lucide-archive", "Archived"],
					["lucide-keyboard", "Actions"],
				].map(([icon, text]) => (
				{
					icon: [icon],
					label: "Filter by ",
					badge: "inline-flex items-center gap-1 h-[22px] rounded-full border-[1.5px] border-solid border-[color:var(--upstream-border-line)] dark:border-strong bg-transparent px-[7px] text-xs leading-[15px] font-[540] text-secondary shrink-0 -my-px relative top-px"
						.split(" ")
						.toSorted(),
					badgeLabel: "pb-0",
					badgeText: text,
				})),
				wrapper: null,
			},
		);
	});

	it("keeps the pre-rollout filled hint badge without fizzy-lake color", async () =>
	{
		const dialog = await openPalette(undefined, undefined, undefined, ["panels", "type"]);

		typeQuery(dialog, "/");

		const badge = dialog.querySelector(
			'[cmdk-item][data-value="filter:date"] [data-palette-label]',
		)?.nextElementSibling;
		expect(
			{
				classes: badge?.className,
				label: badge?.firstElementChild?.className,
			},
		).toStrictEqual(
			{
				classes:
					"inline-flex items-center gap-1 h-[22px] rounded-[5.5px] px-2 text-xs leading-[15px] font-medium bg-fill-ghost-hover text-secondary shrink-0 -my-px relative top-px",
				label: "pb-[0.05em]",
			},
		);
	});

	function resultRows(dialog: HTMLElement): Array<
	{
		value: string | null;
		text: string;
		icon: string[];
	}>
	{
		return [
			...within(dialog)
				.getByRole(
					"group",
					{
						name: "Search results",
					},
				)
				.querySelectorAll("[cmdk-item]"),
		].map((item) => (
		{
			value: item.getAttribute("data-value"),
			text: item.textContent,
			icon: [...(item.querySelector("svg")?.classList ?? [])].filter((name) => name !== "lucide"),
		}));
	}

	it("suggests a Filter by Date: Past week row inside the results for text ending in week", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Sync this week notes")]);

		typeQuery(dialog, "sync this week");

		expect(resultRows(dialog).filter((row) => row.value?.startsWith("filter") === true)).toStrictEqual([
			{
				value: "filter-value:date:week",
				text: "Filter by Date: Past week",
				icon: ["lucide-clock"],
			},
		]);
	});

	it("commits the suggested chip in place of the matched words", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Sync this week notes")]);
		typeQuery(dialog, "sync this week");

		fireEvent.click(dialog.querySelector('[cmdk-item][data-value="filter-value:date:week"]')!);

		expect(
			{
				value: within(dialog).getByRole<HTMLTextAreaElement>("combobox").value,
				chips: [...dialog.querySelectorAll("[role=group][data-filter]")].map((chip) =>
					chip.getAttribute("aria-label"),
				),
			},
		).toStrictEqual(
			{
				value: "sync this ",
				chips: ["Date Past week"],
			},
		);
	});

	it("lists every hint first, then the results, for filter by", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Filter by date bug")]);

		typeQuery(dialog, "filter by");

		expect(resultRows(dialog).map((row) => row.value)).toStrictEqual([
			"filter:date",
			"filter:repo",
			"filter:project",
			"filter:type",
			"filter:archived",
			"filter:actions",
			"session:sess-1",
		]);
	});

	it("replaces the filter by words with the chosen hint's token", async () =>
	{
		const dialog = await openPalette();
		typeQuery(dialog, "fix filter by re");

		fireEvent.click(dialog.querySelector('[cmdk-item][data-value="filter:date"]')!);

		expect(
			{
				value: within(dialog).getByRole<HTMLTextAreaElement>("combobox").value,
				groups: groupLabels(dialog),
			},
		).toStrictEqual(
			{
				value: "fix date:",
				groups: [["Date", ["Today", "Past week", "Past month"]]],
			},
		);
	});

	it("offers a single hint for a bare keyword, dropped when a value suggestion names the same filter", async () =>
	{
		const dialog = await openPalette();

		typeQuery(dialog, "rep");
		const filterRows = () =>
			resultRows(dialog)
				.map((row) => row.value)
				.filter((value) => value?.startsWith("filter") === true);
		const keyword = filterRows();
		typeQuery(dialog, "fix today");

		expect(
			{
				keyword,
				value: filterRows(),
			},
		).toStrictEqual(
			{
				keyword: ["filter:repo"],
				value: ["filter-value:date:today"],
			},
		);
	});
});

describe("CommandPalette committed filter chips", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		cleanup();
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	const CHIP_CLASSES =
		"inline-flex items-center gap-1 h-[22px] whitespace-nowrap rounded-[5.5px] px-2 text-xs leading-[15px] font-control min-w-0 max-w-[10rem] shrink-0 bg-upstream-tint-blue text-upstream-accent";
	const FOLD_CLASSES =
		"inline-flex items-center gap-1 h-[22px] whitespace-nowrap rounded-[5.5px] px-2 text-xs leading-[15px] font-control bg-upstream-tint-blue text-upstream-accent sm:hidden";

	function typeQuery(dialog: HTMLElement, value: string)
	{
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value,
				},
			},
		);
	}

	function chips(dialog: HTMLElement)
	{
		return [...dialog.querySelectorAll("[role=group][data-filter]")].map((chip) => (
		{
			filter: chip.getAttribute("data-filter"),
			label: chip.getAttribute("aria-label"),
			title: chip.getAttribute("title"),
			text: chip.textContent,
			classes: chip.className.split(" ").toSorted(),
			clear: chip.querySelector('button[aria-label="Clear filter"]')?.getAttribute("type") ?? null,
		}));
	}

	it.each([
		{
			parts: FIZZY_LAKE_PARTS,
			label: "min-w-0 overflow-x-clip pb-0 text-ellipsis whitespace-nowrap",
		},
		{
			parts: ["panels", "type"] as const,
			label: "min-w-0 overflow-x-clip pb-[0.05em] text-ellipsis whitespace-nowrap",
		},
	])("drops the chip label's 0.05em bottom pad under fizzy-lake color (parts $parts)", async ({parts, label}) =>
	{
		const dialog = await openPalette(undefined, undefined, undefined, parts);

		typeQuery(dialog, "date:today ");

		expect(dialog.querySelector('[role=group][data-filter="active"]')?.firstElementChild?.className).toStrictEqual(
			label,
		);
	});

	it("commits key:value words into a chip strip before the textarea", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");

		typeQuery(dialog, "date:today archived: ");

		const strip = dialog.querySelector("[role=presentation][data-palette-own-keys]");
		expect(
			{
				value: input.value,
				placeholder: input.getAttribute("placeholder"),
				stripBeforeInput: strip?.nextElementSibling === input,
				strip: strip?.className.split(" ").toSorted(),
				chips: chips(dialog),
			},
		).toStrictEqual(
			{
				value: "",
				placeholder: "Search",
				stripBeforeInput: true,
				strip: "-mx-1 flex h-8 min-w-0 shrink items-center gap-2 self-start overflow-x-auto overscroll-x-contain scroll-px-1 px-1 [scrollbar-width:none]"
					.split(" ")
					.toSorted(),
				chips: [
					{
						filter: "active",
						label: "Date Today",
						title: "Today",
						text: "Today",
						classes: `${CHIP_CLASSES} max-sm:hidden`.split(" ").toSorted(),
						clear: "button",
					},
					{
						filter: "archived",
						label: "Archived",
						title: "Archived",
						text: "Archived",
						classes: `${CHIP_CLASSES} max-sm:hidden`.split(" ").toSorted(),
						clear: "button",
					},
				],
			},
		);
	});

	it("folds two or more chips into one N filters chip at phone width", async () =>
	{
		const dialog = await openPalette();
		typeQuery(dialog, "type:code date:today archived: ");

		const fold = dialog.querySelector('[role=group][aria-label^="2 filters:"]');
		if (fold === null) throw new Error("missing fold chip");
		const before =
		{
			fold:
			{
				label: fold.getAttribute("aria-label"),
				text: fold.textContent,
				classes: fold.className.split(" ").toSorted(),
				clear: fold.querySelector('button[aria-label="Clear filters"]')?.getAttribute("type") ?? null,
				first: fold.parentElement?.firstElementChild === fold,
			},
			chips: chips(dialog).map((chip) => (
			{
				filter: chip.filter,
				classes: chip.classes,
			})),
		};
		const clear = fold.querySelector('button[aria-label="Clear filters"]');
		if (clear === null) throw new Error("missing Clear filters button");
		fireEvent.click(clear);

		expect(
			{
				before,
				after:
				{
					chips: chips(dialog),
					fold: dialog.querySelector('[role=group][aria-label*="filters:"]'),
					tab: within(dialog).getByRole(
						"tab",
						{
							selected: true,
						},
					).textContent,
				},
			},
		).toStrictEqual(
			{
				before:
				{
					fold:
					{
						label: "2 filters: Date Today, Archived",
						text: "2 filters",
						classes: FOLD_CLASSES.split(" ").toSorted(),
						clear: "button",
						first: true,
					},
					chips: [
						{
							filter: "active",
							classes: `${CHIP_CLASSES} max-sm:hidden`.split(" ").toSorted(),
						},
						{
							filter: "archived",
							classes: `${CHIP_CLASSES} max-sm:hidden`.split(" ").toSorted(),
						},
					],
				},
				after:
				{
					chips: [],
					fold: null,
					tab: "Code",
				},
			},
		);
	});

	it("switches the tab for type:code without leaving a chip", async () =>
	{
		const dialog = await openPalette();

		typeQuery(dialog, "fix type:code ");

		expect(
			{
				value: within(dialog).getByRole<HTMLTextAreaElement>("combobox").value,
				tab: within(dialog).getByRole(
					"tab",
					{
						selected: true,
					},
				).textContent,
				chips: chips(dialog),
			},
		).toStrictEqual(
			{
				value: "fix ",
				tab: "Code",
				chips: [],
			},
		);
	});

	it("clears one chip with its X while focus stays in the textarea", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");
		typeQuery(dialog, "date:today archived: ");
		input.focus();

		const clear = dialog.querySelector('[data-filter="active"] button[aria-label="Clear filter"]');
		if (clear === null) throw new Error("missing Date clear button");
		const mouseDownNotPrevented = fireEvent.mouseDown(clear);
		fireEvent.click(clear);

		expect(
			{
				mouseDownNotPrevented,
				focused: document.activeElement === input,
				chips: chips(dialog).map((chip) => chip.label),
			},
		).toStrictEqual(
			{
				mouseDownNotPrevented: false,
				focused: true,
				chips: ["Archived"],
			},
		);
	});

	it("pops Archived, then Date, then nothing on Backspace in an empty query", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole("combobox");
		typeQuery(dialog, "date:today archived: ");

		const steps = [1, 2, 3].map(() =>
		{
			const notPrevented = fireEvent.keyDown(
				input,
				{
					key: "Backspace",
					code: "Backspace",
				},
			);
			return {
				notPrevented,
				chips: chips(dialog).map((chip) => chip.label),
			};
		});

		expect(
			{
				steps,
				tab: within(dialog).getByRole(
					"tab",
					{
						selected: true,
					},
				).textContent,
			},
		).toStrictEqual(
			{
				steps: [
					{
						notPrevented: false,
						chips: ["Date Today"],
					},
					{
						notPrevented: false,
						chips: [],
					},
					{
						notPrevented: true,
						chips: [],
					},
				],
				tab: "All",
			},
		);
	});

	it("lists the chip-filtered recents when the query is empty on the All tab", async () =>
	{
		const now = new Date().toISOString();
		const dialog = await openPalette([
			recentSession(
				"sess-today",
				"Fix flaky test",
				"done",
				{
					mtime: now,
				},
			),
			recentSession("sess-old", "Old refactor"),
		]);

		typeQuery(dialog, "date:today ");

		expect(
			{
				rows: [...dialog.querySelectorAll('[aria-label="Search results"] [cmdk-item]')].map(
					(item) => item.querySelector("[data-palette-label]")?.textContent ?? "",
				),
				empty: dialog.textContent.includes("No results found"),
			},
		).toStrictEqual(
			{
				rows: ["Fix flaky test"],
				empty: false,
			},
		);
	});

	it("announces filter changes in upstream's own debounced, self-clearing status region", async () =>
	{
		const dialog = await openPalette();
		const input = within(dialog).getByRole<HTMLTextAreaElement>("combobox");
		const region = () => dialog.querySelector('[data-testid="palette-filter-spoken"]');
		const spoken = () => region()?.textContent ?? null;
		const advance = (ms: number) =>
		{
			act(() =>
			{
				vi.advanceTimersByTime(ms);
			});
		};
		const opened =
		{
			role: region()?.getAttribute("role"),
			live: region()?.getAttribute("aria-live"),
			atomic: region()?.getAttribute("aria-atomic"),
			className: region()?.className,
			text: spoken(),
		};
		vi.useFakeTimers();
		try
		{
			typeQuery(dialog, "date:today ");
			advance(499);
			const before = spoken();
			advance(1);
			const committed = spoken();
			advance(3000);
			const cleared = spoken();
			fireEvent.keyDown(
				input,
				{
					key: "Backspace",
					code: "Backspace",
				},
			);
			advance(500);
			const popped = spoken();
			advance(3000);
			fireEvent.click(
				within(dialog).getByRole(
					"tab",
					{
						name: "Code",
					},
				),
			);
			advance(500);
			const tabbed = spoken();
			const results = [...dialog.querySelectorAll("div.sr-only[aria-live]")]
				.filter((element) => element !== region())
				.some((element) => element.textContent.includes("Showing"));

			expect(
				{
					opened,
					before,
					committed,
					cleared,
					popped,
					tabbed,
					results,
				},
			).toStrictEqual(
				{
					opened:
					{
						role: "status",
						live: "polite",
						atomic: "true",
						className: "sr-only",
						text: "",
					},
					before: "",
					committed: "Showing All, Date Today",
					cleared: "",
					popped: "Showing All",
					tabbed: "Showing Code",
					results: false,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});
});

describe("CommandPalette pinned Jump to question row", () =>
{
	let uninstallFocusOrigin: (() => void) | undefined;

	beforeEach(() =>
	{
		uninstallFocusOrigin = installPaletteFocusOrigin(document);
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		vi.stubGlobal("fetch", async () => new Promise(() => {}));
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				observe()
				{
				}
				unobserve()
				{
				}
				disconnect()
				{
				}
			},
		);
		Element.prototype.scrollIntoView = () =>
		{
		};
	});

	afterEach(() =>
	{
		uninstallFocusOrigin?.();
		cleanup();
		document.querySelectorAll("[data-test-waiting-card]").forEach((card) =>
		{
			card.remove();
		});
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function addWaitingCard(): HTMLElement
	{
		const card = document.createElement("div");
		card.setAttribute("data-approval-card-root", "");
		card.setAttribute("data-test-waiting-card", "");
		card.setAttribute("role", "group");
		card.setAttribute("aria-label", "Pick one");
		card.tabIndex = -1;
		// Real card roots are `relative`, so the landing ring is the overlay one.
		card.style.position = "relative";
		document.body.append(card);
		return card;
	}

	function firstListChild(dialog: HTMLElement): Element | null
	{
		return dialog.querySelector("[cmdk-list-sizer] > :not([data-palette-scroll-shadow])");
	}

	it("pins a selected, headingless Jump to question row above Needs attention when a waiting card is on the page", async () =>
	{
		addWaitingCard();
		const dialog = await openPalette([
			recentSession("sess-1", "Refactor auth module", "blocked"),
			recentSession("sess-2", "Fix the flaky test"),
		]);
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const pinned = firstListChild(dialog);
		const row = pinned?.querySelector("[cmdk-item]");

		expect(
			{
				pinnedIsGroup: pinned?.hasAttribute("cmdk-group"),
				heading: pinned?.querySelector("[cmdk-group-heading]") ?? null,
				rows: [...(pinned?.querySelectorAll("[cmdk-item]") ?? [])].map((item) => item.textContent),
				value: row?.getAttribute("data-value"),
				selected: row?.getAttribute("data-selected"),
				icon: row?.querySelector("svg")?.getAttribute("class"),
				nextGroup: pinned?.nextElementSibling?.querySelector("[cmdk-group-heading]")?.textContent,
			},
		).toStrictEqual(
			{
				pinnedIsGroup: false,
				heading: null,
				rows: ["Jump to question"],
				value: "action:jump_to_question",
				selected: "true",
				icon: "lucide lucide-circle-question-mark lucide-help-circle lucide-circle-help",
				nextGroup: "Needs attention",
			},
		);
	});

	it("gives up a Recents row to fit the jump row beside 5 leads, as upstream's 1 + 5 + 1 + 1", async () =>
	{
		addWaitingCard();
		const dialog = await openPalette([
			...Array.from(
				{
					length: 9,
				},
				(_, index) => recentSession(`s-${index}`, `Waiting ${index}`, "blocked"),
			),
			...Array.from(
				{
					length: 5,
				},
				(_, index) => recentSession(`r-${index}`, `Recent ${index}`),
			),
		]);
		await within(dialog).findByRole(
			"option",
			{
				name: /Waiting 0/,
			},
		);

		expect(
			{
				first: firstListChild(dialog)?.textContent,
				groups: groupLabels(dialog).map(([heading, labels]) => [heading, labels.length]),
			},
		).toStrictEqual(
			{
				first: "Jump to question",
				groups: [
					["Needs attention", 5],
					["Recents", 1],
					["Actions", 1],
				],
			},
		);
	});

	it("offers no jump row without a waiting card", async () =>
	{
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);

		expect(
			within(dialog).queryByRole(
				"option",
				{
					name: "Jump to question",
				},
			),
		).toBeNull();
	});

	it("Enter closes the palette and lands on the waiting card instead of returning focus to the opener", async () =>
	{
		const card = addWaitingCard();
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Enter",
				code: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
		await waitFor(() =>
		{
			expect(
				{
					focused: document.activeElement === card,
					landing: card.getAttribute("data-focus-region-landing"),
				},
			).toStrictEqual(
				{
					focused: true,
					landing: "overlay",
				},
			);
		});
	});

	it("ignores ⌘Enter and Ctrl+Enter while the jump is offered, as upstream's modifiedEnterPicksNothing", async () =>
	{
		const card = addWaitingCard();
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		const input = within(dialog).getByRole("combobox");
		const meta = fireEvent.keyDown(
			input,
			{
				key: "Enter",
				code: "Enter",
				metaKey: true,
			},
		);
		const ctrl = fireEvent.keyDown(
			input,
			{
				key: "Enter",
				code: "Enter",
				ctrlKey: true,
			},
		);

		expect(
			{
				meta,
				ctrl,
				open:
					screen.queryByRole(
						"dialog",
						{
							name: "Search",
						},
					) !== null,
				focused: document.activeElement === input,
				landing: card.getAttribute("data-focus-region-landing"),
				selected: within(dialog)
					.getByRole(
						"option",
						{
							name: "Jump to question",
						},
					)
					.getAttribute("data-selected"),
			},
		).toStrictEqual(
			{
				meta: false,
				ctrl: false,
				open: true,
				focused: true,
				landing: null,
				selected: "true",
			},
		);
	});

	it("hides the pinned row once a query is typed, and in Compose", async () =>
	{
		addWaitingCard();
		const dialog = await openPalette();
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		const input = within(dialog).getByRole("combobox");
		fireEvent.change(
			input,
			{
				target:
				{
					value: "x",
				},
			},
		);
		const typed = within(dialog).queryByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "",
				},
			},
		);
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);
		await within(dialog).findByRole(
			"combobox",
			{
				name: "Write a message…",
			},
		);

		expect(
			{
				typed,
				compose: within(dialog).queryByRole(
					"option",
					{
						name: "Jump to question",
					},
				),
			},
		).toStrictEqual(
			{
				typed: null,
				compose: null,
			},
		);
	});

	it("decides the row once per open: a card removed while open keeps it, and Enter then just closes", async () =>
	{
		const card = addWaitingCard();
		const composer = await renderPalette();
		const dialog = await pressOpen(composer);
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		card.remove();
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "x",
				},
			},
		);
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "",
				},
			},
		);
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Enter",
				code: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
		expect(card.hasAttribute("data-focus-region-landing")).toBe(false);
	});

	it("shows no row for a card that arrives while open, until the palette is reopened", async () =>
	{
		const composer = await renderPalette();
		const dialog = await pressOpen(composer);
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		addWaitingCard();
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "x",
				},
			},
		);
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value: "",
				},
			},
		);
		await within(dialog).findByRole(
			"option",
			{
				name: /Refactor auth module/,
			},
		);
		const whileOpen = within(dialog).queryByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Escape",
				code: "Escape",
			},
		);
		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
		const reopened = await pressOpen(composer);

		expect(
			{
				whileOpen,
				reopened: (
					await within(reopened).findByRole(
						"option",
						{
							name: "Jump to question",
						},
					)
				).textContent,
			},
		).toStrictEqual(
			{
				whileOpen: null,
				reopened: "Jump to question",
			},
		);
	});

	function addOutsideButton(): HTMLElement
	{
		const button = document.createElement("button");
		button.textContent = "Elsewhere";
		button.setAttribute("data-test-waiting-card", "");
		document.body.append(button);
		return button;
	}

	async function runJumpFrom(
		from: HTMLElement,
		typed = false,
		whileOpen: () => void = () =>
		{
		},
	)
	{
		await renderPalette();
		from.focus();
		const dialog = await pressOpen(from);
		const input = within(dialog).getByRole("combobox");
		if (typed)
			fireEvent.change(
				input,
				{
					target:
					{
						value: "!jq",
					},
				},
			);
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		whileOpen();
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
				code: "Enter",
			},
		);
		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
	}

	async function landedOn(card: HTMLElement)
	{
		return waitFor(() =>
		{
			expect(
				{
					focused: document.activeElement === card,
					landing: card.getAttribute("data-focus-region-landing"),
				},
			).toStrictEqual(
				{
					focused: true,
					landing: "overlay",
				},
			);
		});
	}

	it("cycles to the next waiting card from the card that held focus, as upstream's Fe(state, question, from)", async () =>
	{
		const a = addWaitingCard();
		const b = addWaitingCard();
		await runJumpFrom(a);
		await landedOn(b);
	});

	it("wraps to the first waiting card from the last one", async () =>
	{
		const a = addWaitingCard();
		const b = addWaitingCard();
		await runJumpFrom(b);
		await landedOn(a);
	});

	it("returns focus to the pre-palette element when the card is gone by the time the row runs", async () =>
	{
		const card = addWaitingCard();
		const outside = addOutsideButton();
		await runJumpFrom(outside, false, () =>
		{
			card.remove();
		});
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(outside);
		});
	});

	it("lands on a card that replaced the one seen at open", async () =>
	{
		const card = addWaitingCard();
		const outside = addOutsideButton();
		let replacement: HTMLElement | undefined;
		await runJumpFrom(outside, false, () =>
		{
			card.remove();
			replacement = addWaitingCard();
		});
		if (replacement === undefined) throw new Error("No replacement card");
		await landedOn(replacement);
	});

	it("cycles and falls back the same way from the typed !jq action", async () =>
	{
		const a = addWaitingCard();
		const b = addWaitingCard();
		await runJumpFrom(a, true);
		await landedOn(b);
		cleanup();
		a.remove();
		b.remove();
		const card = addWaitingCard();
		const outside = addOutsideButton();
		await runJumpFrom(outside, true, () =>
		{
			card.remove();
		});
		await waitFor(() =>
		{
			expect(document.activeElement).toBe(outside);
		});
	});

	function searchResultLabels(dialog: HTMLElement): string[]
	{
		const results = within(dialog).queryByRole(
			"group",
			{
				name: "Search results",
			},
		);
		return [...(results?.querySelectorAll("[cmdk-item]") ?? [])].map(
			(item) => item.querySelector("[data-palette-label]")?.textContent ?? "",
		);
	}

	function typeQuery(dialog: HTMLElement, value: string)
	{
		fireEvent.change(
			within(dialog).getByRole("combobox"),
			{
				target:
				{
					value,
				},
			},
		);
	}

	it("lists a typed Jump to question action for its label, search hints and !jq bang while a waiting card is on the page", async () =>
	{
		addWaitingCard();
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor")]);
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		const matches: Record<string, string[]> = {};
		for (const query of ["question", "approval", "verification code", "!jq", "actions:true"])
		{
			typeQuery(dialog, query);
			matches[query] = searchResultLabels(dialog).filter((label) => label === "Jump to question");
		}

		expect(matches).toStrictEqual(
			{
				question: ["Jump to question"],
				approval: ["Jump to question"],
				"verification code": ["Jump to question"],
				"!jq": ["Jump to question"],
				"actions:true": ["Jump to question"],
			},
		);
	});

	it("lists no typed jump action without a waiting card", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor")]);
		await within(dialog).findByRole(
			"option",
			{
				name: /Settings refactor/,
			},
		);
		typeQuery(dialog, "!jq");
		const bang = searchResultLabels(dialog);
		typeQuery(dialog, "actions:true");

		expect(
			{
				bang,
				actions: searchResultLabels(dialog),
			},
		).toStrictEqual(
			{
				bang: [],
				actions: [
					"New session",
					"Search sessions",
					"Keyboard shortcuts",
					"Toggle sidebar",
					"Mark all sessions seen",
					"Jump to navigation",
					"Jump to main content",
					"Jump to input",
					...SETTINGS_COMMAND_LABELS,
				],
			},
		);
	});

	function jumpRows(dialog: HTMLElement)
	{
		return [...dialog.querySelectorAll("[cmdk-item]")].map((item) => (
		{
			label: item.querySelector("[data-palette-label]")?.textContent ?? item.textContent,
			icon: [...(item.querySelector("svg")?.classList ?? [])].filter((name) =>
				["lucide-panel-left", "lucide-book-text", "lucide-text-cursor-input"].includes(name),
			),
			selected: item.getAttribute("data-selected"),
		}));
	}

	it("lists exactly the three jump bangs for a bare !, with row 0 selected and no New session or empty state", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor!")]);
		await within(dialog).findByRole(
			"option",
			{
				name: /Settings refactor/,
			},
		);
		typeQuery(dialog, "!");

		await waitFor(() =>
		{
			expect(jumpRows(dialog)[0]?.selected).toBe("true");
		});
		expect(
			{
				rows: jumpRows(dialog),
				empty: within(dialog).queryByText("No results found"),
			},
		).toStrictEqual(
			{
				rows: [
					{
						label: "Jump to navigation",
						icon: ["lucide-panel-left"],
						selected: "true",
					},
					{
						label: "Jump to main content",
						icon: ["lucide-book-text"],
						selected: "false",
					},
					{
						label: "Jump to input",
						icon: ["lucide-text-cursor-input"],
						selected: "false",
					},
				],
				empty: null,
			},
		);
	});

	it("narrows the jump bangs by bang and finds them by their search hints", async () =>
	{
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor")]);
		await within(dialog).findByRole(
			"option",
			{
				name: /Settings refactor/,
			},
		);
		const matches: Record<string, string[]> = {};
		for (const query of ["!jm", "!jn", "!ji", "sidebar", "prompt", "conversation"])
		{
			typeQuery(dialog, query);
			matches[query] = searchResultLabels(dialog).filter((label) => label.startsWith("Jump to"));
		}

		expect(matches).toStrictEqual(
			{
				"!jm": ["Jump to main content"],
				"!jn": ["Jump to navigation"],
				"!ji": ["Jump to input"],
				sidebar: ["Jump to navigation"],
				prompt: ["Jump to input"],
				conversation: ["Jump to main content"],
			},
		);
	});

	it("searches only the jump actions for a bang query: no server search, sessions or See all row", async () =>
	{
		const fetchMock = vi.fn<() => Promise<never>>(async () => new Promise(() => {}));
		vi.stubGlobal("fetch", fetchMock);
		const dialog = await openPalette([recentSession("sess-1", "!jm notes")]);
		await within(dialog).findByRole(
			"option",
			{
				name: /!jm notes/,
			},
		);
		fetchMock.mockClear();
		typeQuery(dialog, "!jm");
		await new Promise<void>((resolve) =>
		{
			setTimeout(resolve, 300);
		});

		expect(
			{
				rows: jumpRows(dialog).map((row) => row.label),
				fetches: fetchMock.mock.calls.length,
			},
		).toStrictEqual(
			{
				rows: ["Jump to main content"],
				fetches: 0,
			},
		);
	});

	it("Enter on Jump to main content closes the palette and focuses the main region", async () =>
	{
		const main = document.createElement("main");
		main.setAttribute("data-focus-region", "main");
		main.setAttribute("data-test-waiting-card", "");
		main.tabIndex = -1;
		document.body.append(main);
		const opener = document.createElement("button");
		document.body.append(opener);
		opener.focus();
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor")]);
		await within(dialog).findByRole(
			"option",
			{
				name: /Settings refactor/,
			},
		);
		typeQuery(dialog, "!jm");
		await within(dialog).findByRole("option", byLabel("Jump to main content"));
		const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) =>
		{
			queueMicrotask(() =>
			{
				cb(0);
			});
			return 0;
		});
		fireEvent.keyDown(
			within(dialog).getByRole("combobox"),
			{
				key: "Enter",
				code: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 50);
		});
		raf.mockRestore();

		expect(document.activeElement).toBe(main);
		opener.remove();
	});

	it("choosing the typed jump action closes the palette and lands on the waiting card", async () =>
	{
		const card = addWaitingCard();
		const dialog = await openPalette([recentSession("sess-1", "Settings refactor")]);
		await within(dialog).findByRole(
			"option",
			{
				name: "Jump to question",
			},
		);
		typeQuery(dialog, "!jq");
		const results = within(dialog).getByRole(
			"group",
			{
				name: "Search results",
			},
		);
		fireEvent.click(
			within(results).getByRole(
				"option",
				{
					name: "Jump to question",
				},
			),
		);

		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search",
					},
				),
			).toBeNull();
		});
		await waitFor(() =>
		{
			expect(
				{
					focused: document.activeElement === card,
					landing: card.getAttribute("data-focus-region-landing"),
				},
			).toStrictEqual(
				{
					focused: true,
					landing: "overlay",
				},
			);
		});
	});
});
