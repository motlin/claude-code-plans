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
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {preloadCustomizeDialogPanel} from "../src/components/settings/customize-dialog-panel-loader";
import {SettingsDialog} from "../src/components/settings/settings-dialog";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToolbarSearch} from "../src/components/toolbar-search";
import {ThemeProvider} from "../src/components/theme-provider";
import {ToastProvider} from "../src/components/toast";
import {SettingsTabSchema} from "../src/lib/settings-hash";
import {SETTINGS_INDEX} from "../src/lib/settings-search";
import
{
	customizeClaudeAiConnectorsQueryOptions,
	customizeMcpServersQueryOptions,
	customizeSkillsQueryOptions,
	type SkillSummary,
} from "../src/lib/api/customize";
import {pluginsQueryOptions, userCommandsQueryOptions} from "../src/lib/api/plugins";
import type {StorageUsage} from "../src/lib/api/storage-usage";
import {SETTINGS_WIDE_QUERY} from "../src/lib/use-phone-sheet";
import {installLocalStorage} from "./fake-storage";

const APPLICATION_SETTINGS =
{
	terminalWritesEnabled: false,
	terminalHost: "auto",
	shellPaneEnabled: false,
	visibleNavSections: [],
	ignoredDirs: ["node_modules"],
};

const STORAGE_USAGE: StorageUsage =
{
	code:
	{
		transcriptsBytes: 1000,
		fileHistoryBytes: 0,
		todosBytes: 0,
		shellSnapshotsBytes: 0,
		sessionCount: 1,
	},
	runtime:
	{
		claudeCodeBytes: 3000,
		claudeCodeVersionCount: 1,
	},
	app:
	{
		indexBytes: 500,
		logsBytes: 50,
		otherCachesBytes: 0,
	},
	incomplete: false,
	computedAt: 1000,
};

class FakeResizeObserver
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
}

const RESPONSES: Readonly<Record<string, unknown>> =
{
	"/api/application-settings": APPLICATION_SETTINGS,
	"/api/storage-usage": STORAGE_USAGE,
};

function stubBrowser(matching: readonly string[] = [])
{
	installLocalStorage();
	vi.stubGlobal("matchMedia", (query: string) => (
	{
		matches: matching.includes(query),
		media: query,
		onchange: null,
		addEventListener: () =>
		{
		},
		removeEventListener: () =>
		{
		},
		dispatchEvent: () => false,
	}));
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("fetch", async (input: string) =>
		input in RESPONSES
			? Promise.resolve(
					new Response(
						JSON.stringify(RESPONSES[input]),
						{
							headers:
							{
								"Content-Type": "application/json",
							},
						},
					),
				)
			: new Promise(() => {}),
	);
}

function buildRouter(
	initialEntry: string,
	seed: (queryClient: QueryClient) => void = () =>
	{
	},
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
	seed(queryClient);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ThemeProvider>
						<SettingsProvider>
							<Outlet />
							{/* In a page container, since an open dialog marks its outside siblings aria-hidden, which would unname the button. */}
							<div>
								<ToolbarSearch
									label="Search page"
									placeholder="Search"
									search=""
									onSearch={() =>
									{
									}}
								/>
							</div>
							<ToastProvider>
								<SettingsDialog />
							</ToastProvider>
						</SettingsProvider>
					</ThemeProvider>
				</QueryClientProvider>
			),
		},
	);
	const indexRoute = createRoute(
		{
			getParentRoute: () => rootRoute,
			path: "/",
			component: () => <div>Page</div>,
		},
	);
	return createRouter(
		{
			routeTree: rootRoute.addChildren([indexRoute]),
			history: createMemoryHistory(
				{
					initialEntries: [initialEntry],
				},
			),
		},
	);
}

async function renderAt(
	initialEntry: string,
	seed: (queryClient: QueryClient) => void = () =>
	{
	},
)
{
	const router = buildRouter(initialEntry, seed);
	await router.load();
	render(<RouterProvider router={router} />);
	return router;
}

/** Every titled row rendered in the open tab, as [slug, title]. */
function renderedRows(dialog: HTMLElement): Array<[string, string]>
{
	return [...dialog.querySelectorAll<HTMLElement>("[data-settings-row][aria-labelledby]")].map((row) =>
	{
		const titleId = row.getAttribute("aria-labelledby") ?? "";
		return [row.dataset["settingsRow"] ?? "", row.querySelector(`[id="${titleId}"]`)?.textContent ?? ""];
	});
}

/** Each upstream-flashed row's slug and whether its title carries the wavy underline. */
function flashingRows():
{
	row: string;
	title: boolean;
}[]
{
	return [...document.querySelectorAll<HTMLElement>(".feature-anchor-row-fill")].map((row) => (
	{
		row: row.dataset["settingsRow"] ?? "",
		title: row.querySelector(".settings-row-title")?.classList.contains("feature-anchor-highlight") ?? false,
	}));
}

describe("settings search", () =>
{
	let scrolled: string[];
	let highlightScrolls: Array<
	{
		row: string;
		options: unknown;
	}>;

	beforeEach(() =>
	{
		stubBrowser();
		scrolled = [];
		highlightScrolls = [];
		Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: unknown)
		{
			if (this.hasAttribute("data-highlighted"))
			{
				highlightScrolls.push(
					{
						row: this.getAttribute("aria-label") ?? `hit: ${this.textContent}`,
						options,
					},
				);
				return;
			}
			scrolled.push(this.getAttribute("data-settings-row") ?? this.tagName);
		};
	});

	afterEach(() =>
	{
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		Reflect.deleteProperty(Element.prototype, "scrollIntoView");
	});

	it.each(SettingsTabSchema.options)("indexes exactly the rows the %s tab renders", async (tab) =>
	{
		await renderAt(`/#settings/${tab}`);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const expected = SETTINGS_INDEX.filter((entry) => entry.tab === tab).map((entry): [string, string] => [
			entry.rowSlug,
			entry.title,
		]);

		await waitFor(() =>
		{
			expect(renderedRows(dialog)).toStrictEqual(expected);
		});
	});

	it.each(SettingsTabSchema.options)("ids every %s row as setting-<tab>-<slug>", async (tab) =>
	{
		await renderAt(`/#settings/${tab}`);
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const expected = SETTINGS_INDEX.filter((entry) => entry.tab === tab).map((entry) => (
		{
			id: `setting-${tab}-${entry.rowSlug}`,
			item: "",
		}));

		await waitFor(() =>
		{
			expect(
				[...dialog.querySelectorAll<HTMLElement>("[data-settings-row][aria-labelledby]")].map((row) => (
				{
					id: row.id,
					item: row.getAttribute("data-settings-item"),
				})),
			).toStrictEqual(expected);
		});
	});

	it("deep links scroll at once, flash the row from 300ms for 1.95s, and collapse the hash", async () =>
	{
		const router = buildRouter("/#settings/general/code-font");
		await router.load();
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		act(() =>
		{
			render(<RouterProvider router={router} />);
		});

		expect(
			{
				hash: router.state.location.hash,
				flashing: flashingRows(),
				scrolled,
			},
		).toStrictEqual(
			{
				hash: "settings/general",
				flashing: [],
				scrolled: ["code-font"],
			},
		);

		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(299);
		});
		expect(flashingRows()).toStrictEqual([]);
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(1);
		});
		expect(flashingRows()).toStrictEqual([
			{
				row: "code-font",
				title: true,
			},
		]);
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(1949);
		});
		expect(flashingRows()).toStrictEqual([
			{
				row: "code-font",
				title: true,
			},
		]);
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(1);
		});
		expect(
			{
				flashing: flashingRows(),
				scrolled,
			},
		).toStrictEqual(
			{
				flashing: [],
				scrolled: ["code-font"],
			},
		);
	});

	it("deep links to Interface font on General, its new home, and flashes setting-general-interface-font", async () =>
	{
		const router = buildRouter("/#settings/general/interface-font");
		await router.load();
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		act(() =>
		{
			render(<RouterProvider router={router} />);
		});
		await act(async () =>
		{
			await vi.advanceTimersByTimeAsync(300);
		});

		expect(
			{
				hash: router.state.location.hash,
				flashing: flashingRows(),
				id: document.querySelector(".feature-anchor-row-fill")?.id,
				scrolled,
			},
		).toStrictEqual(
			{
				hash: "settings/general",
				flashing: [
					{
						row: "interface-font",
						title: true,
					},
				],
				id: "setting-general-interface-font",
				scrolled: ["interface-font"],
			},
		);
	});

	/** Each popover row's accessible name, or for hits (no aria-label) their visible text. */
	function popoverRows(popover: HTMLElement): string[]
	{
		return within(popover)
			.getAllByRole("button")
			.map((button) => button.getAttribute("aria-label") ?? `hit: ${button.textContent}`);
	}

	it("shows section hits with child rows and deep links to the selected child", async () =>
	{
		const router = await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);

		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Search settings",
				},
			),
			{
				target:
				{
					value: "view",
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		expect(popoverRows(popover)).toStrictEqual([
			"hit: CodeDefault transcript view",
			"hit: Sessions",
			"Default view in Sessions",
			"Offer to review uncommitted changes in Sessions",
			"hit: AI features",
			"Working-copy review in AI features",
			"Review behavior in AI features",
		]);
		expect([...popover.querySelectorAll(".text-upstream-accent")].map((match) => match.textContent)).toStrictEqual([
			"view",
			"view",
			"view",
			"view",
			"view",
		]);

		fireEvent.click(
			within(popover).getByRole(
				"button",
				{
					name: "Default view in Sessions",
				},
			),
		);

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe("settings/sessions");
		});
		expect(scrolled).toStrictEqual(["default-view"]);
		await waitFor(() =>
		{
			expect(flashingRows()).toStrictEqual([
				{
					row: "default-view",
					title: true,
				},
			]);
		});
		expect(
			screen.queryByRole(
				"dialog",
				{
					name: "Search results",
				},
			),
		).toBeNull();
	});

	it("renders a section hit as the tab icon, the highlighted name and an optional via line", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);

		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Search settings",
				},
			),
			{
				target:
				{
					value: "theme",
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const [hit] = within(popover).getAllByRole("button");
		const lines = hit.firstElementChild?.children ?? [];
		expect(
			{
				rows: popoverRows(popover),
				icon: lines[0]?.firstElementChild?.tagName.toLowerCase(),
				iconClass: lines[0]?.firstElementChild?.getAttribute("class"),
				name: lines[0]?.textContent,
				via: shape(lines[1]),
			},
		).toStrictEqual(
			{
				rows: ["hit: AppearanceTheme"],
				icon: "svg",
				iconClass: `lucide lucide-settings ${ICON}`,
				name: "Appearance",
				via:
				{
					tag: "span",
					className: "truncate ps-[32px] text-footnote text-[var(--settings-muted)]",
					children: [accent("Theme")],
				},
			},
		);
	});

	/** An element's tag, classes and children (text for leaves), for anatomy comparisons. */
	type Shape =
	{
		tag: string;
		className: string;
		children: Array<Shape | string>;
	};
	function shape(element: Element): Shape
	{
		return {
			tag: element.tagName.toLowerCase(),
			className: element.getAttribute("class") ?? "",
			children: [...element.childNodes].flatMap((node): Array<Shape | string> =>
			{
				if (node instanceof Element) return [node.tagName.toLowerCase() === "svg" ? "svg" : shape(node)];
				return node.textContent === "" ? [] : [node.textContent ?? ""];
			}),
		};
	}

	const ROW =
		"flex w-full items-center gap-2 rounded-r6 h-auto !px-1 py-1.5 text-start text-body font-normal text-primary select-none outline-none data-[highlighted]:bg-fill-ghost-hover";
	const ICON = "size-5 shrink-0 text-primary";
	const TRUNCATE = "min-w-0 flex-1 truncate";
	const INDENTED = "flex min-w-0 flex-1 items-center gap-3 ps-[32px]";
	const accent = (text: string): Shape => (
	{
		tag: "span",
		className: "text-upstream-accent",
		children: [text],
	});
	// Upstream wraps every non-empty unhighlighted part of a label in a bare span.
	const plain = (text: string): Shape => (
	{
		tag: "span",
		className: "",
		children: [text],
	});
	const BODY =
		"[display:inherit] [flex-direction:inherit] [flex-wrap:inherit] [align-items:inherit] [justify-content:inherit] [justify-items:inherit] [gap:inherit] [grid-template-columns:inherit] [grid-template-rows:inherit] [grid-auto-flow:inherit] [grid-auto-columns:inherit] [grid-auto-rows:inherit] col-span-full row-span-full self-stretch justify-self-stretch max-h-[inherit] min-h-0 min-w-0 flex-auto overflow-y-auto rounded-[inherit] outline-none focus-visible:outline-hidden scroll-fade-y p-0";

	it("renders upstream's comfortable hit, child and more anatomy in a text-body popup", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);

		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Search settings",
				},
			),
			{
				target:
				{
					value: "ho",
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const [body] = [...popover.children];
		const [status, scroller] = [...body.children];
		expect(
			{
				popupChildren: popover.children.length,
				body:
				{
					tabIndex: body.getAttribute("tabindex"),
					popoverBody: body.hasAttribute("data-cds-popover-body"),
					sheetScroll: body.hasAttribute("data-cds-sheet-scroll"),
					className: body.className,
					children: body.children.length,
				},
				popup: popover.className,
				status: shape(status),
				statusRole: status.getAttribute("role"),
				scroller: scroller.className,
				rows: within(popover)
					.getAllByRole("button")
					.slice(0, 5)
					.map((button) => (
					{
						label: button.getAttribute("aria-label"),
						...shape(button),
					})),
			},
		).toStrictEqual(
			{
				popupChildren: 1,
				body:
				{
					tabIndex: "-1",
					popoverBody: true,
					sheetScroll: true,
					className: BODY,
					children: 2,
				},
				popup: "w-[280px] rounded-card bg-[var(--menu-bg)] text-body font-normal text-primary shadow-[var(--menu-shadow)] outline-none",
				status:
				{
					tag: "p",
					className: "sr-only",
					children: [],
				},
				statusRole: "status",
				scroller: "max-h-[min(320px,var(--available-height))] overflow-y-auto p-1",
				rows: [
					{
						label: null,
						tag: "button",
						className: ROW,
						children: [
							{
								tag: "span",
								className: "flex min-w-0 flex-1 flex-col",
								children: [
									{
										tag: "span",
										className: "flex items-center gap-3",
										children: [
											"svg",
											{
												tag: "span",
												className: TRUNCATE,
												children: [plain("Transcript")],
											},
										],
									},
								],
							},
						],
					},
					...(
						[
							["Hook warnings", [accent("Ho"), plain("ok warnings")]],
							["Hook errors", [accent("Ho"), plain("ok errors")]],
							["Passed hooks", [plain("Passed "), accent("ho"), plain("oks")]],
						] satisfies Array<[string, Array<Shape | string>]>
					).map(([title, text]) => (
					{
						label: `${title} in Transcript`,
						tag: "button",
						className: ROW,
						children: [
							{
								tag: "span",
								className: INDENTED,
								children: [
									{
										tag: "span",
										className: TRUNCATE,
										children: text,
									},
								],
							},
						],
					})),
					{
						label: "2 more matches in Transcript",
						tag: "button",
						className: ROW,
						children: [
							{
								tag: "span",
								className: INDENTED,
								children: [
									{
										tag: "span",
										className: `${TRUNCATE} text-[var(--settings-muted)]`,
										children: ["+2 more"],
									},
								],
							},
						],
					},
				],
			},
		);
	});

	const HO_COLLAPSED = [
		"hit: Transcript",
		"Hook warnings in Transcript",
		"Hook errors in Transcript",
		"Passed hooks in Transcript",
		"2 more matches in Transcript",
		"hit: ApplicationTerminal host",
		"hit: Sessions",
		"Show AI titles in Sessions",
		"Show working-copy changes strip in Sessions",
	];
	const HO_EXPANDED = [
		"hit: Transcript",
		"Hook warnings in Transcript",
		"Hook errors in Transcript",
		"Passed hooks in Transcript",
		"Show compact summaries inline in Transcript",
		"Show transcript-only system records in Transcript",
		"hit: ApplicationTerminal host",
		"hit: Sessions",
		"Show AI titles in Sessions",
		"Show working-copy changes strip in Sessions",
	];

	/** The popover rows, the sr-only status text, and whether the field kept focus. */
	function moreState():
	{
		rows: string[];
		status: string;
		inputFocused: boolean;
	}
	{
		const popover = screen.getByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		return {
			rows: popoverRows(popover),
			status: within(popover).getByRole("status").textContent,
			inputFocused:
				document.activeElement ===
				screen.getByRole(
					"textbox",
					{
						name: "Search settings",
					},
				),
		};
	}

	it.each<[string, (input: HTMLElement) => void]>([
		[
			"click",
			() =>
			{
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name: "2 more matches in Transcript",
						},
					),
				);
			},
		],
		[
			"Enter",
			(input) =>
			{
				for (let i = 0; i < 4; i++)
					fireEvent.keyDown(
						input,
						{
							key: "ArrowDown",
						},
					);
				fireEvent.keyDown(
					input,
					{
						key: "Enter",
					},
				);
			},
		],
	])("%s on +N more expands the section in place and announces it", async (_how, expand) =>
	{
		const router = await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();

		fireEvent.change(
			input,
			{
				target:
				{
					value: "ho",
				},
			},
		);
		await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const before = moreState();
		expand(input);

		expect(
			{
				before,
				after: moreState(),
				hash: router.state.location.hash,
			},
		).toStrictEqual(
			{
				before:
				{
					rows: HO_COLLAPSED,
					status: "",
					inputFocused: true,
				},
				after:
				{
					rows: HO_EXPANDED,
					status: "Showing 2 more matches in Transcript",
					inputFocused: true,
				},
				hash: "settings/general",
			},
		);
	});

	it("renders upstream's comfortable empty state when nothing matches", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);

		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Search settings",
				},
			),
			{
				target:
				{
					value: "zzzq",
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const empty = popover.querySelector("[data-cds-popover-body] > div")?.firstElementChild ?? null;
		const icon = empty?.querySelector("svg");
		expect(
			{
				empty: empty === null ? null : shape(empty),
				icon:
				{
					ariaHidden: icon?.getAttribute("aria-hidden"),
					className: icon?.getAttribute("class"),
					cds: icon?.getAttribute("data-cds"),
					stroke: icon?.getAttribute("stroke-width"),
					fontSize: icon?.style.fontSize,
				},
				buttons: within(popover).queryAllByRole("button").length,
			},
		).toStrictEqual(
			{
				// gap-sm and px-md at comfortable density are both 12px.
				empty:
				{
					tag: "div",
					className:
						"flex min-h-[120px] flex-col items-center justify-center gap-3 px-3 text-center text-[var(--settings-muted)]",
					children: [
						"svg",
						{
							tag: "span",
							className: "text-body",
							children: ["No matching settings"],
						},
					],
				},
				// Upstream's xl Search glyph: 28px at a 1.6667px stroke (wght 407.9).
				icon:
				{
					ariaHidden: "true",
					className: "lucide lucide-search",
					cds: "Icon",
					stroke: String((1.6667 * 24) / 28),
					fontSize: "calc(1.75rem * var(--cds-rem-scale, 1))",
				},
				buttons: 0,
			},
		);
	});

	it("renders upstream's comfortable field: a Popover.Trigger div around a plain input, focused by a click anywhere", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		const field = input.parentElement;
		const trigger = field?.parentElement;
		const icon = field?.querySelector("svg");
		input.blur();
		if (field !== null) fireEvent.click(field);
		const focusedByClick = document.activeElement === input;

		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const space = fireEvent.keyDown(
			input,
			{
				key: " ",
			},
		);

		expect(
			{
				trigger:
				{
					tag: trigger?.tagName.toLowerCase(),
					role: trigger?.getAttribute("role"),
					hasPopup: trigger?.getAttribute("aria-haspopup"),
					expanded: trigger?.getAttribute("aria-expanded"),
					controls: trigger?.getAttribute("aria-controls") === popover.id,
				},
				field: field?.getAttribute("class"),
				icon:
				{
					ariaHidden: icon?.getAttribute("aria-hidden"),
					className: icon?.getAttribute("class"),
					cds: icon?.getAttribute("data-cds"),
					stroke: icon?.getAttribute("stroke-width"),
					fontSize: icon?.style.fontSize,
				},
				input:
				{
					type: input.getAttribute("type"),
					role: input.getAttribute("role"),
					expanded: input.getAttribute("aria-expanded"),
					autocomplete: input.getAttribute("aria-autocomplete"),
					className: input.className,
				},
				focusedByClick,
				spaceTypes: space,
			},
		).toStrictEqual(
			{
				trigger:
				{
					tag: "div",
					role: "button",
					hasPopup: "dialog",
					expanded: "true",
					controls: true,
				},
				// Upstream's own field shell (not the cds TextInput), on the density tokens: h-control, gap-sm, px-sm, rounded.
				field: "flex h-control w-full cursor-text items-center gap-sm rounded px-sm bg-fill-field shadow-field-ring field-fill transition duration-fast [&:hover:not(:focus-within)]:shadow-field-hover has-[:focus-visible]:shadow-focus contrast-more:focus-within:shadow-focus field-fill-hover",
				// Upstream's md Search glyph: 20px at a 1.25px stroke (wght 433.3).
				icon:
				{
					ariaHidden: "true",
					className: "lucide lucide-search shrink-0 text-muted-as-secondary",
					cds: "Icon",
					stroke: "1.5",
					fontSize: "calc(1.25rem * var(--cds-rem-scale, 1))",
				},
				input:
				{
					type: "text",
					role: null,
					expanded: null,
					autocomplete: null,
					className:
						"cds-input hide-focus-ring min-w-0 flex-1 border-0 bg-transparent p-0 text-body text-primary outline-none placeholder:text-ink-muted focus-visible:!shadow-none",
				},
				focusedByClick: true,
				spaceTypes: true,
			},
		);
	});

	it("collapses +N more when the normalised query changes, not on a whitespace-only edit", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();

		fireEvent.change(
			input,
			{
				target:
				{
					value: "ho",
				},
			},
		);
		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "2 more matches in Transcript",
				},
			),
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "ho ",
				},
			},
		);
		const sameQuery = moreState();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "h",
				},
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "ho",
				},
			},
		);

		expect(
			{
				sameQuery: sameQuery.rows,
				changed: moreState(),
			},
		).toStrictEqual(
			{
				sameQuery: HO_EXPANDED,
				changed:
				{
					rows: HO_COLLAPSED,
					status: "",
					inputFocused: true,
				},
			},
		);
	});

	it.each<[string, string, string]>([
		// Section-name-only and keyword-only hits get rows of their own and switch the tab only.
		["appearance", "hit: Appearance", "settings/general"],
		["tmux", "hit: Applicationtmux", "settings/application"],
	])("gives %j a hit row that opens its tab", async (query, row, hash) =>
	{
		const router = await renderAt("/#settings/claude-code");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);

		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Search settings",
				},
			),
			{
				target:
				{
					value: query,
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		expect(popoverRows(popover)).toStrictEqual([row]);
		fireEvent.click(within(popover).getByRole("button"));

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe(hash);
		});
		expect(
			{
				scrolled,
				flashing: flashingRows(),
			},
		).toStrictEqual(
			{
				scrolled: [],
				flashing: [],
			},
		);
	});

	it("renders an alias match as the renamed name over an accented alias via line, and Enter opens the member", async () =>
	{
		const router = await renderAt("/#settings/claude-code");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "general",
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const hits = within(popover).getAllByRole("button");
		const lines = hits[0]?.firstElementChild?.children ?? [];
		expect(
			{
				rows: popoverRows(popover),
				ariaLabel: hits[0]?.getAttribute("aria-label"),
				name: shape(lines[0]?.lastElementChild ?? document.body),
				via: shape(lines[1] ?? document.body),
			},
		).toStrictEqual(
			{
				rows: ["hit: AppearanceGeneral"],
				ariaLabel: null,
				name:
				{
					tag: "span",
					className: TRUNCATE,
					children: [plain("Appearance")],
				},
				via:
				{
					tag: "span",
					className: "truncate ps-[32px] text-footnote text-[var(--settings-muted)]",
					children: [accent("General")],
				},
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe("settings/general");
		});
		expect(
			{
				scrolled,
				flashing: flashingRows(),
			},
		).toStrictEqual(
			{
				scrolled: [],
				flashing: [],
			},
		);
	});

	it("deep links a via-hit to its matched row and flashes it", async () =>
	{
		const router = await renderAt("/#settings/claude-code");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);

		fireEvent.change(
			screen.getByRole(
				"textbox",
				{
					name: "Search settings",
				},
			),
			{
				target:
				{
					value: "theme",
				},
			},
		);

		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		expect(popoverRows(popover)).toStrictEqual(["hit: AppearanceTheme"]);
		fireEvent.click(within(popover).getByRole("button"));

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe("settings/general");
		});
		expect(scrolled).toStrictEqual(["theme"]);
		await waitFor(() =>
		{
			expect(flashingRows()).toStrictEqual([
				{
					row: "theme",
					title: true,
				},
			]);
		});
	});

	it("Enter picks the first row, even a keyword-only hit", async () =>
	{
		const router = await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "herdr",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe("settings/application");
		});
	});

	/** The popover rows, with the highlighted one marked. */
	function highlightedRows(): string[]
	{
		const popover = screen.getByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		return within(popover)
			.getAllByRole("button")
			.map((button) =>
			{
				const name = button.getAttribute("aria-label") ?? `hit: ${button.textContent}`;
				return button.getAttribute("data-highlighted") === "" ? `> ${name}` : name;
			});
	}

	const FONT_ROWS = [
		"hit: Appearance",
		"Interface font in Appearance",
		"Response font in Appearance",
		"Code font in Appearance",
		"2 more matches in Appearance",
	];
	const marked = (index: number) => FONT_ROWS.map((row, i) => (i === index ? `> ${row}` : row));

	it("highlights the first row, and the arrows move the highlight with wrap-around", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const seen = [highlightedRows()];
		for (const key of [
			"ArrowDown",
			"ArrowDown",
			"ArrowDown",
			"ArrowDown",
			"ArrowDown",
			"ArrowDown",
			"ArrowUp",
			"ArrowUp",
		])
		{
			fireEvent.keyDown(
				input,
				{
					key,
				},
			);
			seen.push(highlightedRows());
		}

		expect(seen).toStrictEqual([
			marked(0),
			marked(1),
			marked(2),
			marked(3),
			marked(4),
			marked(0),
			marked(1),
			marked(0),
			marked(4),
		]);
		expect(highlightScrolls.at(-1)).toStrictEqual(
			{
				row: "2 more matches in Appearance",
				options:
				{
					block: "nearest",
				},
			},
		);
	});

	it("resets the highlight to the first row whenever the query changes", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowDown",
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowDown",
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "font ",
				},
			},
		);

		expect(highlightedRows()).toStrictEqual(marked(0));
	});

	it("ignores keys while an IME is composing", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowDown",
				isComposing: true,
			},
		);

		expect(highlightedRows()).toStrictEqual(marked(0));
	});

	it("Enter picks the highlighted row and ignores key repeat", async () =>
	{
		const router = await renderAt("/#settings/claude-code");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowUp",
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
				repeat: true,
			},
		);
		expect(
			{
				hash: router.state.location.hash,
				rows: highlightedRows(),
			},
		).toStrictEqual(
			{
				hash: "settings/claude-code",
				rows: marked(4),
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "ArrowUp",
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe("settings/general");
		});
		expect(scrolled).toStrictEqual(["code-font"]);
	});

	it("moves the single highlight with the pointer and keeps focus in the input on mousedown", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();

		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		const second = within(popover).getByRole(
			"button",
			{
				name: "Code font in Appearance",
			},
		);
		fireEvent.mouseMove(second);
		const rows = highlightedRows();
		const notPrevented = fireEvent.mouseDown(second);

		expect(
			{
				rows,
				notPrevented,
				focused: document.activeElement === input,
			},
		).toStrictEqual(
			{
				rows: marked(3),
				notPrevented: false,
				focused: true,
			},
		);
	});

	/** The search field's value, whether it holds focus, and which dialogs are open. */
	function searchState(input: HTMLInputElement)
	{
		return {
			value: input.value,
			focused: document.activeElement === input,
			results:
				screen.queryByRole(
					"dialog",
					{
						name: "Search results",
					},
				) !== null,
			settings:
				screen.queryByRole(
					"dialog",
					{
						name: "Settings",
					},
				) !== null,
		};
	}

	it("Escape clears the query and blurs the field without closing Settings; a second Escape closes it", async () =>
	{
		const router = await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		const notPrevented = fireEvent.keyDown(
			input,
			{
				key: "Escape",
				code: "Escape",
			},
		);
		const afterFirst =
		{
			...searchState(input),
			notPrevented,
			hash: router.state.location.hash,
		};

		fireEvent.keyDown(
			document.activeElement ?? document.body,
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
						name: "Settings",
					},
				),
			).toBeNull();
		});

		expect(afterFirst).toStrictEqual(
			{
				value: "",
				focused: false,
				results: false,
				settings: true,
				notPrevented: false,
				hash: "settings/general",
			},
		);
	});

	it("Tab clears the query", async () =>
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "Tab",
				code: "Tab",
			},
		);

		expect(searchState(input)).toStrictEqual(
			{
				value: "",
				focused: true,
				results: false,
				settings: true,
			},
		);
	});

	it("an outside press closes and clears the results; a press in the field keeps them open", async () =>
	{
		await renderAt("/#settings/general");
		const dialog = await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		fireEvent.pointerDown(input);
		fireEvent.mouseDown(input);
		const afterInside = searchState(input);

		const heading = within(dialog).getAllByRole("heading")[0] ?? dialog;
		fireEvent.pointerDown(heading);
		fireEvent.mouseDown(heading);
		fireEvent.click(heading);
		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Search results",
					},
				),
			).toBeNull();
		});

		expect(
			{
				afterInside,
				afterOutside: searchState(input),
			},
		).toStrictEqual(
			{
				afterInside:
				{
					value: "font",
					focused: true,
					results: true,
					settings: true,
				},
				afterOutside:
				{
					value: "",
					focused: false,
					results: false,
					settings: true,
				},
			},
		);
	});

	it("selecting a result clears the query and blurs the field", async () =>
	{
		const router = await renderAt("/#settings/claude-code");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		input.focus();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "font",
				},
			},
		);
		await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe("settings/general");
		});

		expect(searchState(input)).toStrictEqual(
			{
				value: "",
				focused: false,
				results: false,
				settings: true,
			},
		);
	});

	const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";

	/** Fill the field, then blur it so focus is back on the body. */
	async function blurredQuery(value: string)
	{
		await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value,
				},
			},
		);
		input.blur();
		return input;
	}

	function findState(input: HTMLInputElement, notPrevented: boolean)
	{
		return {
			notPrevented,
			focused: document.activeElement === input,
			selection: [input.selectionStart, input.selectionEnd],
			pageSearchExpanded:
				screen.queryByRole(
					"button",
					{
						name: "Search page",
						hidden: true,
					},
				) === null,
		};
	}

	it("Ctrl+F from the body focuses and selects the field, and the page's ⌘F search stays closed", async () =>
	{
		const input = await blurredQuery("font");
		input.setSelectionRange(4, 4);

		const notPrevented = fireEvent.keyDown(
			document.body,
			{
				key: "f",
				code: "KeyF",
				ctrlKey: true,
			},
		);

		expect(findState(input, notPrevented)).toStrictEqual(
			{
				notPrevented: false,
				focused: true,
				selection: [0, 4],
				pageSearchExpanded: false,
			},
		);
	});

	it("⌘F focuses and selects the field on mac", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		const input = await blurredQuery("font");
		input.setSelectionRange(4, 4);

		const notPrevented = fireEvent.keyDown(
			document.body,
			{
				key: "f",
				code: "KeyF",
				metaKey: true,
			},
		);

		expect(findState(input, notPrevented)).toStrictEqual(
			{
				notPrevented: false,
				focused: true,
				selection: [0, 4],
				pageSearchExpanded: false,
			},
		);
	});

	it.each([
		{
			name: "⌘ and Ctrl together",
			modifiers:
			{
				metaKey: true,
				ctrlKey: true,
			},
		},
		{
			name: "Ctrl+Alt",
			modifiers:
			{
				ctrlKey: true,
				altKey: true,
			},
		},
		{
			name: "Ctrl+Shift",
			modifiers:
			{
				ctrlKey: true,
				shiftKey: true,
			},
		},
	])("leaves $name+F to the browser", async ({modifiers}) =>
	{
		const input = await blurredQuery("font");
		input.setSelectionRange(4, 4);

		const notPrevented = fireEvent.keyDown(
			document.body,
			{
				key: "f",
				code: "KeyF",
				...modifiers,
			},
		);

		expect(findState(input, notPrevented)).toStrictEqual(
			{
				notPrevented: true,
				focused: false,
				selection: [4, 4],
				pageSearchExpanded: false,
			},
		);
	});

	it("leaves Ctrl+F to the browser inside a nested dialog", async () =>
	{
		const input = await blurredQuery("font");
		input.setSelectionRange(4, 4);
		const nested = document.createElement("div");
		nested.setAttribute("role", "alertdialog");
		const confirm = document.createElement("button");
		nested.append(confirm);
		document.body.append(nested);
		confirm.focus();

		const notPrevented = fireEvent.keyDown(
			confirm,
			{
				key: "f",
				code: "KeyF",
				ctrlKey: true,
			},
		);
		nested.remove();

		expect(findState(input, notPrevented)).toStrictEqual(
			{
				notPrevented: true,
				focused: false,
				selection: [4, 4],
				pageSearchExpanded: false,
			},
		);
	});

	it("releases Ctrl+F once Settings closes, so the page's search claims it again", async () =>
	{
		const router = await renderAt("/#settings/general");
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		await act(async () =>
		{
			await router.navigate(
				{
					to: "/",
					hash: "",
				},
			);
		});
		await waitFor(() =>
		{
			expect(
				screen.queryByRole(
					"dialog",
					{
						name: "Settings",
					},
				),
			).toBeNull();
		});

		const notPrevented = fireEvent.keyDown(
			document.body,
			{
				key: "f",
				code: "KeyF",
				ctrlKey: true,
			},
		);

		expect(
			{
				notPrevented,
				pageSearch: screen.queryByRole("searchbox") !== null,
			},
		).toStrictEqual(
			{
				notPrevented: false,
				pageSearch: true,
			},
		);
	});

	it("returns focus to the page's Search button when Clear search or Escape collapses the box", async () =>
	{
		await renderAt("/");
		const toggle = () =>
			screen.getByRole(
				"button",
				{
					name: "Search page",
				},
			);

		fireEvent.click(
			await screen.findByRole(
				"button",
				{
					name: "Search page",
				},
			),
		);
		const box = screen.getByRole<HTMLInputElement>("searchbox");
		box.focus();
		fireEvent.change(
			box,
			{
				target:
				{
					value: "blo",
				},
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Clear search",
				},
			),
		);
		const afterClear = document.activeElement === toggle();

		fireEvent.click(toggle());
		const reopened = screen.getByRole<HTMLInputElement>("searchbox");
		reopened.focus();
		fireEvent.keyDown(
			reopened,
			{
				key: "Escape",
			},
		);

		expect(
			{
				afterClear,
				afterEscape: document.activeElement === toggle(),
			},
		).toStrictEqual(
			{
				afterClear: true,
				afterEscape: true,
			},
		);
	});
});

describe("settings search Customize rows", () =>
{
	const personalSkill = (name: string): SkillSummary => (
	{
		id: `personal:${name}`,
		name,
		description: "",
		source: "personal",
		sourceLabel: "Personal",
		dir: `/skills/${name}`,
		mtime: 0,
		enabled: true,
	});

	/** Every Customize source the search reads, resolved. */
	const seedCustomize = (skills: SkillSummary[]) => (queryClient: QueryClient) =>
	{
		queryClient.setQueryData(customizeSkillsQueryOptions.queryKey, skills);
		queryClient.setQueryData(userCommandsQueryOptions.queryKey, []);
		queryClient.setQueryData(customizeMcpServersQueryOptions.queryKey, [
			{
				id: "user:cloudflare",
				name: "cloudflare",
				scope: "user",
				transport: "http",
				urlOrCommand: "https://example.com/mcp",
				enabled: true,
				envKeys: [],
				headerKeys: [],
				needsAuth: false,
				offIn: [],
			},
		]);
		queryClient.setQueryData(customizeClaudeAiConnectorsQueryOptions.queryKey, [
			{
				key: "gmail",
				name: "Gmail",
				tools: [],
			},
			{
				key: "claude_ai_Google_Calendar",
				name: "Google Calendar",
				tools: [],
			},
			{
				key: "claude_ai_Google_Drive",
				name: "Google Drive",
				tools: [],
			},
		]);
		queryClient.setQueryData(pluginsQueryOptions.queryKey, []);
	};

	// The Customize panel loads on first open: without this, a worker that has not imported it yet pays for its module
	// graph (and React's Suspense reveal) inside findBy's window when a row opens Skills.
	beforeAll(async () =>
	{
		await preloadCustomizeDialogPanel();
	});

	beforeEach(() =>
	{
		stubBrowser([SETTINGS_WIDE_QUERY]);
	});

	afterEach(() =>
	{
		cleanup();
		vi.unstubAllGlobals();
	});

	async function typeQuery(value: string): Promise<HTMLInputElement>
	{
		await screen.findByRole(
			"dialog",
			{
				name: "Settings",
			},
		);
		const input = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Search settings",
			},
		);
		fireEvent.change(
			input,
			{
				target:
				{
					value,
				},
			},
		);
		return input;
	}

	it.each<[string, string, string]>([
		["deep", "enter", "customize/skills/yours/id/personal%3Adeep-research"],
		["cloud", "hit: Pluginscloudflare", "customize/connectors/yours/id/dXNlcjpjbG91ZGZsYXJl"],
		["Gmail", "enter", "settings/plugins/yours"],
		["skills", "hit: PluginsSkills", "settings/plugins/yours"],
	])("opens %j's Customize row (%s) at #%s", async (query, how, hash) =>
	{
		const router = await renderAt("/#settings/general", seedCustomize([personalSkill("deep-research")]));
		const input = await typeQuery(query);
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		if (how === "enter")
		{
			fireEvent.keyDown(
				input,
				{
					key: "Enter",
				},
			);
		}
		else
		{
			const row = within(popover)
				.getAllByRole("button")
				.find((button) => (button.getAttribute("aria-label") ?? `hit: ${button.textContent}`) === how);
			if (row === undefined) throw new Error(`no row ${how}`);
			fireEvent.click(row);
		}

		await waitFor(() =>
		{
			expect(router.state.location.hash).toBe(hash);
		});
	});

	it("leads a directory connector's rows with upstream's 20px tile and 14px icon, and a custom connector's with none", async () =>
	{
		// Re-querying re-runs the highlight's scrollIntoView, which jsdom lacks.
		Element.prototype.scrollIntoView = function scrollIntoView()
		{
		};
		onTestFinished(() =>
		{
			Reflect.deleteProperty(Element.prototype, "scrollIntoView");
		});
		await renderAt("/#settings/general", seedCustomize([]));
		const glyphs = async (query: string) =>
		{
			await typeQuery(query);
			const popover = await screen.findByRole(
				"dialog",
				{
					name: "Search results",
				},
			);
			return within(popover)
				.getAllByRole("button")
				.map((button) =>
				{
					const tile = button.querySelector(".bg-surface-popover");
					const img = tile?.querySelector("img");
					return {
						label: button.getAttribute("aria-label") ?? `hit: ${button.textContent}`,
						tile: tile?.className ?? null,
						img:
							img === null || img === undefined
								? null
								:
									{
										src: img.getAttribute("src"),
										width: img.getAttribute("width"),
										height: img.getAttribute("height"),
										className: img.className,
									},
					};
				});
		};
		const tile =
			"size-5 rounded-[5.4px] shrink-0 border border-border shadow-sm flex items-center justify-center bg-surface-popover";
		const icon = (domain: string) => (
		{
			src: `https://www.google.com/s2/favicons?domain=${domain}&sz=64`,
			width: "14",
			height: "14",
			className: "transition-opacity duration-500 opacity-100 object-contain",
		});

		expect(await glyphs("google")).toStrictEqual([
			{
				label: "hit: Plugins",
				tile: null,
				img: null,
			},
			{
				label: "Google Calendar in Plugins",
				tile,
				img: icon("calendar.google.com"),
			},
			{
				label: "Google Drive in Plugins",
				tile,
				img: icon("drive.google.com"),
			},
		]);
		expect(await glyphs("Gmail")).toStrictEqual([
			{
				label: "hit: PluginsGmail",
				tile,
				img: icon("mail.google.com"),
			},
		]);
		expect(await glyphs("cloud")).toStrictEqual([
			{
				label: "hit: Pluginscloudflare",
				tile: null,
				img: null,
			},
		]);
	});

	it("names a Customize child by its section", async () =>
	{
		await renderAt(
			"/#settings/general",
			seedCustomize(["deep-dive", "deep-research"].map((name) => personalSkill(name))),
		);
		await typeQuery("deep");
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		expect(
			within(popover)
				.getAllByRole("button")
				.map((button) => button.getAttribute("aria-label") ?? `hit: ${button.textContent}`),
		).toStrictEqual(["hit: Plugins", "deep-dive in Plugins", "deep-research in Plugins"]);
	});

	it("opens the unified Plugins page with its filter seeded from a Customize more row, once", async () =>
	{
		const router = await renderAt(
			"/#settings/general",
			seedCustomize(["rebase", "refactor", "release", "review", "revert"].map((name) => personalSkill(name))),
		);
		const input = await typeQuery("re");
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);
		fireEvent.click(
			within(popover).getByRole(
				"button",
				{
					name: "3 more matches in Plugins",
				},
			),
		);

		const filter = await screen.findByRole<HTMLInputElement>(
			"searchbox",
			{
				name: "Filter your plugins",
			},
		);
		expect(
			{
				hash: router.state.location.hash,
				filter: filter.value,
				settingsField: input.value,
			},
		).toStrictEqual(
			{
				hash: "settings/plugins/yours",
				filter: "re",
				settingsField: "",
			},
		);

		await act(async () =>
		{
			await router.navigate(
				{
					to: "/",
					hash: "settings/general",
				},
			);
		});
		await act(async () =>
		{
			await router.navigate(
				{
					to: "/",
					hash: "settings/plugins/yours",
				},
			);
		});
		expect(
			(
				await screen.findByRole<HTMLInputElement>(
					"searchbox",
					{
						name: "Filter your plugins",
					},
				)
			).value,
		).toBe("");
	});

	it("withholds the sr-only no-match status while skills and plugins load", async () =>
	{
		await renderAt("/#settings/general");
		await typeQuery("rezzq");
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		expect(
			{
				status: within(popover).getByRole("status").textContent,
				visual: within(popover).getAllByText("No matching settings").length,
			},
		).toStrictEqual(
			{
				status: "",
				visual: 1,
			},
		);
	});

	it("announces no match once the Customize data has loaded", async () =>
	{
		await renderAt("/#settings/general", seedCustomize([]));
		await typeQuery("rezzq");
		const popover = await screen.findByRole(
			"dialog",
			{
				name: "Search results",
			},
		);

		expect(within(popover).getByRole("status").textContent).toBe("No matching settings");
	});
});
