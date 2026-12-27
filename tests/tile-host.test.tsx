// @vitest-environment jsdom

import {readFileSync} from "node:fs";

import {type ReactNode, useContext, useEffect, useState} from "react";
import {createPortal} from "react-dom";

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render as renderBare, screen, waitFor, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ChatFileDropZone} from "../src/components/chat-file-drop-zone";
import {registerPane} from "../src/components/panes/pane-registry";
import
{
	BoxFileLabelContext,
	ShownPanesContext,
	useChatPanelAttributes,
	usePaneFilePublisher,
	usePaneHost,
} from "../src/components/panes/pane-host-context";
import {MovingMessageBox, TileHost} from "../src/components/panes/tile-host";
import {TileHiddenContext} from "../src/components/panes/tile-hidden-context";
import {useTileRowEnd} from "../src/components/panes/tile-row-end-context";
import {LiftedHeader} from "../src/components/panes/wide-title-row";
import {TITLE_START_CLASS} from "../src/components/titlebar-classes";
import {hookStatusQueryOptions} from "../src/lib/api/hooks";
import {generateHooksConfig, hookInstallStatus} from "../src/lib/hook-config";
import {saveChangesScope, saveSidePanelTabs} from "../src/lib/pane-layout";
import {TileContentHosts} from "../src/lib/tile-content-hosts";
import {PHONE_SCREENS_QUERY, PHONE_SHEET_QUERY} from "../src/lib/use-phone-sheet";
import {longhandStyle} from "./helpers/longhand-style";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

class FakeStorage implements Storage
{
	readonly values = new Map<string, string>();

	get length(): number
	{
		return this.values.size;
	}

	clear(): void
	{
		this.values.clear();
	}

	getItem(key: string): string | null
	{
		return this.values.get(key) ?? null;
	}

	key(index: number): string | null
	{
		return [...this.values.keys()][index] ?? null;
	}

	removeItem(key: string): void
	{
		this.values.delete(key);
	}

	setItem(key: string, value: string): void
	{
		this.values.set(key, value);
	}
}

let queryClient = new QueryClient();

function setHookStatus(hooks: Record<string, unknown>)
{
	queryClient.setQueryData(
		hookStatusQueryOptions.queryKey,
		{
			...hookInstallStatus(hooks),
			settingsPath: "/Users/test/.claude/settings.json",
		},
	);
}

/** Renders with every hook installed, unless the test changes `queryClient`. */
function render(ui: ReactNode)
{
	return renderBare(
		ui,
		{
			wrapper: ({children}: {children: ReactNode}) => (
				<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
			),
		},
	);
}

function ChatContent()
{
	const host = usePaneHost();
	return (
		<>
			<button
				type="button"
				onClick={() =>
				{
					host.openPane("plan");
				}}
			>
				Open test pane
			</button>
			{/* The composer editor stands in as the chat tile's focus target (upstream c2319b8e9). */}
			<MovingMessageBox>
				<textarea aria-label="Prompt" data-tile-focus-target="" />
			</MovingMessageBox>
		</>
	);
}

function prompt(): HTMLElement
{
	return screen.getByRole(
		"textbox",
		{
			name: "Prompt",
		},
	);
}

function renderHost(sessionId: string, onExpandWithoutPane = vi.fn<() => void>())
{
	return render(
		<TileHost sessionId={sessionId} onExpandWithoutPane={onExpandWithoutPane}>
			<ChatContent />
		</TileHost>,
	);
}

/** The expanded pane's toggle, upstream's c510245c9 face. */
function showSessionToggleState()
{
	const button = screen.getByRole(
		"button",
		{
			name: "Show session",
		},
	);
	return {
		label: button.getAttribute("aria-label"),
		text: button.textContent.trim(),
		keyshortcuts: button.getAttribute("aria-keyshortcuts"),
		haspopup: button.getAttribute("aria-haspopup"),
		iconFirst: button.firstChild === button.querySelector("[data-cds=Icon]"),
	};
}

function openTestPane()
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Open test pane",
			},
		),
	);
}

function press(init: KeyboardEventInit)
{
	act(() =>
	{
		document.dispatchEvent(
			new KeyboardEvent(
				"keydown",
				{
					bubbles: true,
					...init,
				},
			),
		);
	});
}

function separatorState()
{
	const separator = screen.getByRole("separator");
	return {
		label: separator.getAttribute("aria-label"),
		orientation: separator.getAttribute("aria-orientation"),
		now: separator.getAttribute("aria-valuenow"),
		min: separator.getAttribute("aria-valuemin"),
		max: separator.getAttribute("aria-valuemax"),
	};
}

function TerminalOpener()
{
	const host = usePaneHost();
	return (
		<button
			type="button"
			onClick={() =>
			{
				host.togglePane("terminal");
			}}
		>
			Toggle terminal
		</button>
	);
}

/** A Files pane whose open file the test sets through `onPublisher`'s callback. */
function PublishingFilesPane({onPublisher}: {onPublisher: (publish: (path: string | null) => void) => void})
{
	const publish = usePaneFilePublisher("files");
	useEffect(() =>
	{
		onPublisher(publish);
	}, [onPublisher, publish]);
	return <p>Files body</p>;
}

/** The animations one morph of the floating box's column starts, from `scale` and `radius` to its own shape. */
function boxMorph(scale: string, radius: string, ownRadius: string)
{
	const options =
	{
		duration: 300,
		easing: "ease-snap",
	};
	const hidden =
	{
		opacity: [0, 0],
		offset: [0, 0.6],
	};
	return [
		[
			"column",
			{
				scale: [scale, "1"],
				borderRadius: [radius, ownRadius],
			},
			options,
		],
		["textarea", hidden, options],
		["button", hidden, options],
	];
}

/** The composer's stand-in, showing the placeholder the floating box gives it. */
function LabelledPrompt()
{
	return <textarea aria-label="Prompt" data-tile-focus-target="" placeholder={useContext(BoxFileLabelContext)} />;
}

function FilesOpener()
{
	const host = usePaneHost();
	return (
		<>
			<button
				type="button"
				onClick={() =>
				{
					host.openPane("files");
				}}
			>
				Open files
			</button>
			<button
				type="button"
				onClick={() =>
				{
					host.togglePane("files");
				}}
			>
				Toggle files
			</button>
		</>
	);
}

interface StoredLayouts
{
	"session-fit"?:
	{
		root:
		{
			children: Array<
			{
				tileId?: string;
				flex: number;
			}>;
		};
	};
}

/** Opens Files with the tile root measuring `width` and returns the saved root row's tiles and flexes. */
function savedFlexesAfterOpeningFiles(width: number, button = "Open files"): unknown
{
	vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width,
				height: 800,
			},
		),
	);
	const unregisterFiles = registerPane(
		"files",
		{
			title: "Files",
			render: () => <p>Files body</p>,
		},
	);
	render(
		<TileHost sessionId="session-fit" onExpandWithoutPane={vi.fn<() => void>()}>
			<FilesOpener />
		</TileHost>,
	);
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: button,
			},
		),
	);
	const stored = JSON.parse(localStorage.getItem("ccb.paneLayout.v1") ?? "null") as StoredLayouts | null;
	unregisterFiles();
	return stored?.["session-fit"]?.root.children.map((child) => [child.tileId, child.flex]);
}

let unregister: () => void = () =>
{
};

/** jsdom implements no pointer capture. */
const UNIMPLEMENTED_POINTER_APIS = ["setPointerCapture", "releasePointerCapture"] as const;

beforeEach(() =>
{
	queryClient = new QueryClient(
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
	setHookStatus(generateHooksConfig().hooks);
	for (const name of UNIMPLEMENTED_POINTER_APIS)
	{
		Object.defineProperty(
			Element.prototype,
			name,
			{
				configurable: true,
				value: () =>
				{
				},
			},
		);
	}
	vi.stubGlobal("localStorage", new FakeStorage());
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: 0,
				width: 1200,
				height: 800,
			},
		),
	);
	unregister = registerPane(
		"plan",
		{
			title: "Test pane",
			render: () => <p>Test pane body</p>,
		},
	);
});

afterEach(() =>
{
	for (const name of UNIMPLEMENTED_POINTER_APIS) Reflect.deleteProperty(Element.prototype, name);
	unregister();
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("TileHost", () =>
{
	it("reads the shown panes: each tile's front tab with its file, and only the pane the box floats over once expanded", () =>
	{
		let publishFile: (path: string | null) => void = () =>
		{
		};
		const keepPublisher = (publish: (path: string | null) => void) =>
		{
			publishFile = publish;
		};
		const unregisterPanes = [
			registerPane(
				"files",
				{
					title: "Files",
					render: () => <PublishingFilesPane onPublisher={keepPublisher} />,
				},
			),
			...(["changes", "terminal", "launcher"] as const).map((kind) =>
				registerPane(
					kind,
					{
						title: kind,
						render: () => <p>{kind} body</p>,
					},
				),
			),
		];
		saveSidePanelTabs(
			"session-shown",
			{
				tabs: ["terminal", "changes"],
				order: [],
				active: "changes",
				hidden: false,
				groups: [],
			},
		);
		saveChangesScope("session-shown", "changes", "uncommitted");
		let readShownPanes: () => unknown = () => null;
		function ShownPanesProbe()
		{
			const host = usePaneHost();
			readShownPanes = useContext(ShownPanesContext);
			return (
				<>
					{(["launcher", "files"] as const).map((kind) => (
						<button
							key={kind}
							type="button"
							onClick={() =>
							{
								host.openPane(kind);
							}}
						>
							Open {kind}
						</button>
					))}
				</>
			);
		}
		render(
			<TileHost sessionId="session-shown" onExpandWithoutPane={vi.fn<() => void>()}>
				<ShownPanesProbe />
			</TileHost>,
		);
		const chatAlone = readShownPanes();
		for (const name of ["Open launcher", "Open files"])
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
		const noFileOpen = readShownPanes();
		act(() =>
		{
			publishFile("/repo/src/alice.ts");
		});
		const beside = readShownPanes();
		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		const expanded = readShownPanes();
		cleanup();
		for (const unregisterPane of unregisterPanes) unregisterPane();

		const changes =
		{
			kind: "changes",
			title: "changes",
			diffScope: "uncommitted",
		};
		const files =
		{
			kind: "files",
			title: "Files",
			path: "/repo/src/alice.ts",
		};
		expect(
			{
				chatAlone,
				noFileOpen,
				beside,
				expanded,
			},
		).toStrictEqual(
			{
				chatAlone: [],
				noFileOpen: [
					changes,
					{
						kind: "files",
						title: "Files",
					},
				],
				beside: [changes, files],
				expanded: [
					{
						...files,
						fullScreen: true,
					},
				],
			},
		);
	});

	it("marks an opened pane with the upstream side_pane region and its kind as the screen", () =>
	{
		renderHost("session-a");
		openTestPane();

		const root = screen.getByText("Test pane body").closest("[data-pane-root]");
		expect(
			{
				region: root?.getAttribute("data-perf-region"),
				screen: root?.getAttribute("data-perf-screen"),
			},
		).toStrictEqual(
			{
				region: "side_pane",
				screen: "plan",
			},
		);
	});

	it("sets the transcript surface and code-theme vars only on upstream's code-surface tiles", async () =>
	{
		const codeKinds = ["files", "changes", "terminal"] as const;
		const unregister = codeKinds.map((kind) =>
			registerPane(
				kind,
				{
					title: kind,
					render: () => <p>{kind} body</p>,
				},
			),
		);
		function CodeKindsOpener()
		{
			const host = usePaneHost();
			return (
				<button
					type="button"
					onClick={() =>
					{
						for (const kind of codeKinds) host.openPane(kind);
					}}
				>
					Open code panes
				</button>
			);
		}
		render(
			<TileHost sessionId="session-surface" onExpandWithoutPane={vi.fn<() => void>()}>
				<ChatContent />
				<CodeKindsOpener />
			</TileHost>,
		);
		openTestPane();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open code panes",
				},
			),
		);
		const tileStyle = (body: string) => screen.getByText(body).closest<HTMLElement>("[data-pane-root]")!.style;
		await waitFor(() =>
		{
			expect(tileStyle("files body").getPropertyValue("--code-theme-light-bg")).toBe("#ffffff");
		});
		const surfaces = (body: string) => (
		{
			surface1: screen.getByText(body).closest("[data-pane-root]")!.classList.contains("bg-surface-1"),
			transcriptSurface: tileStyle(body).getPropertyValue("--epitaxy-transcript-surface"),
			codeThemeBg: tileStyle(body).getPropertyValue("--code-theme-bg"),
		});
		const codeSurface =
		{
			surface1: true,
			transcriptSurface: "var(--code-theme-bg)",
			codeThemeBg: "light-dark(#ffffff, #191919)",
		};
		expect(
			{
				plan: surfaces("Test pane body"),
				files: surfaces("files body"),
				changes: surfaces("changes body"),
				terminal: surfaces("terminal body"),
			},
		).toStrictEqual(
			{
				plan:
				{
					surface1: true,
					transcriptSurface: "",
					codeThemeBg: "",
				},
				files: codeSurface,
				changes: codeSurface,
				terminal: codeSurface,
			},
		);
		for (const unregisterPane of unregister) unregisterPane();
	});

	it("is in upstream's flat line mode with the chat alone and keeps it once a pane opens: no radius or shadow, primary-ink header buttons", () =>
	{
		renderHost("session-a");
		openTestPane();

		const root = screen.getByText("Test pane body").closest("section[data-pane-root]");
		const classesOf = (name: string) =>
			screen
				.getByRole(
					"button",
					{
						name,
					},
				)
				.className.split(" ");
		expect(
			{
				radius: root?.classList.contains("rounded-r7"),
				shadow: root?.classList.contains("shadow-panel-sm"),
				card: root?.classList.contains("rounded-card"),
				expand:
				{
					primary: classesOf("Expand").includes("text-primary"),
					secondary: classesOf("Expand").includes("text-secondary"),
				},
				close:
				{
					primary: classesOf("Close").includes("text-primary"),
					secondary: classesOf("Close").includes("text-secondary"),
				},
			},
		).toStrictEqual(
			{
				radius: false,
				shadow: false,
				card: false,
				expand:
				{
					primary: true,
					secondary: false,
				},
				close:
				{
					primary: true,
					secondary: false,
				},
			},
		);
	});

	it("scrolls pane bodies in upstream's scroller with 10px scroll padding for scrollIntoView", () =>
	{
		renderHost("session-a");
		openTestPane();

		expect(screen.getByText("Test pane body").parentElement?.className.split(" ")).toStrictEqual([
			"h-full",
			"scroll-py-2.5",
			"overflow-y-auto",
			"[scrollbar-gutter:stable_both-edges]",
			"in-data-box-floats:pb-(--box-room)",
			"in-data-box-floats:scroll-pb-[var(--box-line-room,var(--box-room))]",
		]);

		cleanup();
		unregister();
		unregister = registerPane(
			"plan",
			{
				title: "Test pane",
				ownsScroll: true,
				render: () => <p>Test pane body</p>,
			},
		);
		renderHost("session-a");
		openTestPane();

		expect(screen.getByText("Test pane body").parentElement?.hasAttribute("data-pane-body")).toBe(true);
	});

	it("frames a pane's header as upstream's corner-row toolbar: actions, Expand and Close, then Move", () =>
	{
		unregister();
		unregister = registerPane(
			"plan",
			{
				title: "Test pane",
				headerActions: (
					<button type="button" aria-label="Pane action">
						A
					</button>
				),
				render: () => <p>Test pane body</p>,
			},
		);
		renderHost("session-a");
		openTestPane();

		const root = screen.getByText("Test pane body").closest("[data-pane-root]");
		const toolbar = root?.querySelector(":scope > [data-pane-corner-row] > [role=toolbar]");
		expect(
			{
				cornerRow: [
					...(root?.querySelector(":scope > [data-pane-corner-row]")?.querySelectorAll("button") ?? []),
				].map((button) => button.getAttribute("aria-label")),
				toolbar:
				{
					label: toolbar?.getAttribute("aria-label"),
					cds: toolbar?.getAttribute("data-cds"),
					classes: toolbar?.className.split(" "),
				},
				actions: [...(toolbar?.querySelectorAll("[data-pane-actions] button") ?? [])].map((button) =>
					button.getAttribute("aria-label"),
				),
				close: [...(toolbar?.querySelectorAll("[data-pane-actions] button[aria-label=Close]") ?? [])].map(
					cdsButtonAnatomy,
				),
				moveInToolbar: toolbar?.querySelector("[aria-label^=Move]") !== null,
				moveClasses: root
					?.querySelector(":scope > [data-pane-corner-row] [aria-describedby^=pane-move-hint]")
					?.className.split(" "),
				// Upstream's button.tiles-drag-handle sits straight in the corner row, right after the toolbar.
				moveSeat: (() =>
				{
					const move = root?.querySelector("[aria-describedby^=pane-move-hint]");
					return {
						parentIsCornerRow: move?.parentElement?.hasAttribute("data-pane-corner-row"),
						previousIsToolbar: move?.previousElementSibling === toolbar,
					};
				})(),
				tabStops: [...(toolbar?.querySelectorAll("button") ?? [])].map((button) => button.tabIndex),
				body: root?.querySelector("[data-pane-body]")?.textContent,
			},
		).toStrictEqual(
			{
				cornerRow: ["Pane action", "Expand", "Close", "Move Test pane"],
				toolbar:
				{
					label: "Test pane controls",
					cds: "Toolbar",
					classes: [
						"flex",
						"shrink-0",
						"items-center",
						"gap-xs",
						"px-[var(--cds-toolbar-pad-block)]",
						"pt-[var(--cds-toolbar-pad-block,0.5rem)]",
						"pb-[calc(var(--cds-toolbar-pad-block,0.5rem)+var(--cds-toolbar-strip,0px))]",
						"outline-none",
					],
				},
				actions: ["Pane action", "Expand", "Close"],
				close: [restingCdsButton("ghost", "", "default", "epitaxy-pane-close-control", true)],
				moveInToolbar: false,
				// Upstream's tiles-drag-handle: 44x9 with a 6px top pad, the grip pinned to the top.
				moveClasses: [
					"tiles-drag-handle",
					"group/move",
					"absolute",
					"top-0",
					"left-1/2",
					"z-10",
					"-translate-x-1/2",
					"flex",
					"h-[9px]",
					"w-11",
					"cursor-move",
					"touch-none",
					"items-start",
					"justify-center",
					"pt-1.5",
					"outline-none",
				],
				moveSeat:
				{
					parentIsCornerRow: true,
					previousIsToolbar: true,
				},
				tabStops: [0, -1, -1],
				body: "Test pane body",
			},
		);
	});

	it("renders an opened pane with its surface header", () =>
	{
		renderHost("session-a");
		expect(screen.queryByText("Test pane body")).toBeNull();

		openTestPane();

		const root = screen.getByText("Test pane body").closest("[data-pane-root]");
		expect(
			{
				title: root?.querySelector("[data-pane-title]")?.textContent,
				titleClasses: root?.querySelector("[data-pane-title]")?.className.split(" "),
				buttons: screen.getAllByRole("button").map((button) => (
				{
					name: button.getAttribute("aria-label") ?? button.textContent,
					keys: button.getAttribute("aria-keyshortcuts"),
				})),
				separator: separatorState(),
			},
		).toStrictEqual(
			{
				title: "Test pane",
				// Upstream `LV`, a plain string title (plan, tasks, subagent and the rest).
				titleClasses: [
					"block",
					"min-w-0",
					"truncate",
					"px-1",
					"text-body",
					"font-control-regular",
					"text-primary",
					"select-none",
				],
				buttons: [
					{
						name: "Move Chat",
						keys: null,
					},
					{
						name: "Open test pane",
						keys: null,
					},
					{
						name: "Expand",
						keys: "Shift+Meta+\\",
					},
					{
						name: "Close",
						keys: "Meta+\\",
					},
					{
						name: "Move Test pane",
						keys: null,
					},
				],
				separator:
				{
					label: "Resize Chat and Test pane",
					orientation: "vertical",
					now: "67",
					min: "27",
					max: "77",
				},
			},
		);
	});

	it("lights the line-mode divider like upstream: seam hairline, 1px accent line on hover or drag, a 3px full-length pill and focus strip on keyboard focus", () =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "plan",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "files",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "plan",
					},
				},
			),
		);
		renderHost("session-a");
		const separator = document.querySelector<HTMLElement>("[role=separator][aria-orientation=vertical]");
		if (separator === null) throw new Error("no vertical divider");
		const horizontal = document.querySelector("[role=separator][aria-orientation=horizontal]");
		const classesOf = (element: Element | null | undefined) => element?.className.split(" ") ?? [];
		const line = classesOf(separator.querySelector("[data-tile-divider-line]"));
		const focus = classesOf(separator.querySelector("[data-tile-divider-focus]"));
		const dragging = () => separator.hasAttribute("data-dragging");

		expect(
			{
				divider:
				{
					seam: classesOf(separator).includes("bg-seam"),
					border: classesOf(separator).includes("bg-border"),
					zIndex: separator.style.zIndex,
					startsAtDivider: separator.hasAttribute("data-starts-at-divider"),
					hitZone: classesOf(separator).filter((name) => name.includes("before:")),
				},
				dragging: [
					dragging(),
					(fireEvent.pointerDown(
						separator,
						{
							pointerId: 1,
						},
					),
					dragging()),
					(fireEvent.pointerUp(
						separator,
						{
							pointerId: 1,
						},
					),
					dragging()),
				],
				line: line.filter((name) => /opacity|bg-|w-|delay|duration|left|translate|rounded/.test(name)),
				grip: separator.querySelector("[data-tile-divider-grip]") !== null,
				focus,
				horizontal:
				{
					divider: classesOf(horizontal).filter((name) => /^(h-px|cursor-|bg-)/.test(name)),
					line: classesOf(horizontal?.querySelector("[data-tile-divider-line]")),
					focus: classesOf(horizontal?.querySelector("[data-tile-divider-focus]")),
				},
			},
		).toStrictEqual(
			{
				divider:
				{
					seam: true,
					border: false,
					zIndex: "4",
					startsAtDivider: false,
					hitZone: [
						"before:absolute",
						"before:inset-y-0",
						"before:-left-px",
						"before:-right-[7px]",
						"touch:before:-left-1",
						"before:content-['']",
					],
				},
				dragging: [false, true, false],
				line: [
					"left-1/2",
					"w-px",
					"-translate-x-1/2",
					"group-focus-visible/divider:w-[3px]",
					"bg-fill-accent",
					"opacity-0",
					"transition-opacity",
					"duration-[60ms]",
					"delay-[60ms]",
					"group-hover/divider:opacity-100",
					"group-data-dragging/divider:opacity-100",
					"group-data-dragging/divider:delay-0",
					"group-focus-visible/divider:opacity-100",
					"group-focus-visible/divider:rounded-full",
					"group-focus-visible/divider:delay-0",
				],
				grip: false,
				focus: [
					"pointer-events-none",
					"absolute",
					"hidden",
					"rounded-full",
					"shadow-focus",
					"group-focus-visible/divider:block",
					"inset-y-0",
					"left-1/2",
					"w-3",
					"-translate-x-1/2",
				],
				horizontal:
				{
					divider: ["h-px", "cursor-row-resize", "bg-border-line"],
					line: [
						"pointer-events-none",
						"absolute",
						"inset-x-0",
						"top-1/2",
						"h-px",
						"-translate-y-1/2",
						"group-focus-visible/divider:h-[3px]",
						"bg-fill-accent",
						"opacity-0",
						"transition-opacity",
						"duration-[60ms]",
						"delay-[60ms]",
						"group-hover/divider:opacity-100",
						"group-data-dragging/divider:opacity-100",
						"group-data-dragging/divider:delay-0",
						"group-focus-visible/divider:opacity-100",
						"group-focus-visible/divider:rounded-full",
						"group-focus-visible/divider:delay-0",
					],
					focus: [
						"pointer-events-none",
						"absolute",
						"hidden",
						"rounded-full",
						"shadow-focus",
						"group-focus-visible/divider:block",
						"inset-x-0",
						"top-1/2",
						"h-3",
						"-translate-y-1/2",
					],
				},
			},
		);
		unregisterFiles();
	});

	it("defines upstream's seam and border-line colours for light and dark", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8");
		expect(
			{
				seam: [...styles.matchAll(/--upstream-seam: (#[0-9a-f]+);/g)].map((match) => match[1]),
				line: [...styles.matchAll(/--upstream-border-line: (#[0-9a-f]+);/g)].map((match) => match[1]),
				seamColor: styles.includes("--color-seam: var(--upstream-seam);"),
				lineColor: styles.includes("--color-border-line: var(--upstream-border-line);"),
			},
		).toStrictEqual(
			{
				seam: ["#0000001a", "#ffffff1a"],
				line: ["#0000001f", "#ffffff1f"],
				seamColor: true,
				lineColor: true,
			},
		);
	});

	it("resizes a narrow pane (chat 2 : pane 1) with the keyboard and clamps to the minimum tile sizes", () =>
	{
		renderHost("session-a");
		openTestPane();
		const separator = screen.getByRole("separator");

		fireEvent.keyDown(
			separator,
			{
				key: "ArrowLeft",
			},
		);
		const afterOneLeft = separatorState().now;
		for (let i = 0; i < 40; i++)
			fireEvent.keyDown(
				separator,
				{
					key: "ArrowRight",
				},
			);
		const afterManyRight = separatorState().now;
		for (let i = 0; i < 80; i++)
			fireEvent.keyDown(
				separator,
				{
					key: "ArrowLeft",
				},
			);
		const afterManyLeft = separatorState().now;

		expect(
			{
				afterOneLeft,
				afterManyRight,
				afterManyLeft,
			},
		).toStrictEqual(
			{
				afterOneLeft: "65",
				afterManyRight: "77",
				afterManyLeft: "27",
			},
		);
	});

	it("remembers a resized pane's flex per kind and opens it at that split on another session (upstream lastPaneFlexByKind)", () =>
	{
		const first = renderHost("session-a");
		openTestPane();
		const before = separatorState().now;
		fireEvent.keyDown(
			screen.getByRole("separator"),
			{
				key: "ArrowLeft",
			},
		);
		const resized = separatorState().now;
		const stored: unknown = JSON.parse(localStorage.getItem("ccb.lastPaneFlexByKind.v1") ?? "null");
		first.unmount();

		renderHost("session-b");
		openTestPane();

		expect(
			{
				before,
				resized,
				stored,
				reopened: separatorState().now,
			},
		).toStrictEqual(
			{
				before: "67",
				resized: "65",
				stored:
				{
					plan: 1.061278,
				},
				reopened: "65",
			},
		);
	});

	it("closes the open pane with ⌘\\, with the pane or the chat focused, and leaves the key alone with none open", () =>
	{
		renderHost("session-a");
		const pressClose = () =>
		{
			const unclaimed = fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "\\",
					code: "Backslash",
					metaKey: true,
				},
			);
			return {
				claimed: !unclaimed,
				body: screen.queryByText("Test pane body"),
				separators: screen.queryAllByRole("separator").length,
				promptFocused: document.activeElement === prompt(),
			};
		};
		openTestPane();
		const paneFocused = pressClose();
		openTestPane();
		act(() =>
		{
			prompt().focus();
		});
		const chatFocused = pressClose();
		const noneOpen = pressClose();

		expect(
			{
				paneFocused,
				chatFocused,
				noneOpen,
			},
		).toStrictEqual(
			{
				paneFocused:
				{
					claimed: true,
					body: null,
					separators: 0,
					promptFocused: false,
				},
				chatFocused:
				{
					claimed: true,
					body: null,
					separators: 0,
					promptFocused: true,
				},
				noneOpen:
				{
					claimed: false,
					body: null,
					separators: 0,
					promptFocused: true,
				},
			},
		);
	});

	it("hands focus to the chat's focus target when the pane holding it closes (upstream ca67f2c9d retain effect)", () =>
	{
		const closeFocusedPane = (close: () => void, expandFirst = false) =>
		{
			const view = renderHost("session-a");
			openTestPane();
			if (expandFirst)
				fireEvent.click(
					screen.getByRole(
						"button",
						{
							name: "Expand",
						},
					),
				);
			screen
				.getByRole(
					"button",
					{
						name: "Close",
					},
				)
				.focus();
			close();
			const landed = document.activeElement === prompt() ? "Prompt" : document.activeElement?.tagName;
			view.unmount();
			return landed;
		};
		const closeButton = () =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: "Close",
					},
				),
			);
		};

		expect(
			{
				click: closeFocusedPane(closeButton),
				shortcut: closeFocusedPane(() =>
				{
					press(
						{
							key: "\\",
							code: "Backslash",
							metaKey: true,
						},
					);
				}),
				expanded: closeFocusedPane(closeButton, true),
			},
		).toStrictEqual(
			{
				click: "Prompt",
				shortcut: "Prompt",
				expanded: "Prompt",
			},
		);
	});

	it("leaves focus alone when a pane closes while focus is in another tile", () =>
	{
		renderHost("session-a");
		openTestPane();
		const opener = screen.getByRole(
			"button",
			{
				name: "Open test pane",
			},
		);
		opener.focus();

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);

		expect(document.activeElement).toBe(opener);
	});

	it("makes the closed pane's nearest neighbour the focused tile, so a second ⌘\\ closes it", () =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		render(
			<TileHost sessionId="session-a" onExpandWithoutPane={vi.fn<() => void>()}>
				<ChatContent />
				<FilesOpener />
			</TileHost>,
		);
		openTestPane();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open files",
				},
			),
		);
		const files = screen.getByText("Files body").closest<HTMLElement>("[data-pane-root]");
		if (files === null) throw new Error("Files pane missing");
		within(files)
			.getByRole(
				"button",
				{
					name: "Close",
				},
			)
			.focus();

		press(
			{
				key: "\\",
				code: "Backslash",
				metaKey: true,
			},
		);
		const afterFirst =
		{
			focus: document.activeElement === prompt(),
			panes: [...document.querySelectorAll("[data-pane-kind]")].map((pane) =>
				pane.getAttribute("data-pane-kind"),
			),
		};
		press(
			{
				key: "\\",
				code: "Backslash",
				metaKey: true,
			},
		);
		unregisterFiles();

		expect(
			{
				afterFirst,
				afterSecond: document.querySelectorAll("[data-pane-kind]").length,
			},
		).toStrictEqual(
			{
				afterFirst:
				{
					focus: true,
					panes: ["plan"],
				},
				afterSecond: 0,
			},
		);
	});

	it("toggles the expand overlay with ⇧⌘\\", () =>
	{
		const onExpandWithoutPane = vi.fn<() => void>();
		renderHost("session-a", onExpandWithoutPane);

		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		const callsWithoutPane = onExpandWithoutPane.mock.calls.length;

		openTestPane();
		const chatTile = document.querySelector<HTMLElement>("[data-tile-slot=chat]");
		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		const chatState = () => (
		{
			hidden: chatTile?.hidden,
			inert: chatTile?.hasAttribute("inert"),
			style: longhandStyle(chatTile),
		});
		const expanded =
		{
			chat: chatState(),
			overlay: document.querySelector("[data-pane-expanded]") !== null,
			paneOverlay: document.querySelector("[data-pane-overlay]") !== null,
			toggle:
				screen.queryByRole(
					"button",
					{
						name: "Show session",
					},
				) !== null,
		};
		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		const collapsed =
		{
			chat: chatState(),
			overlay: document.querySelector("[data-pane-expanded]") !== null,
			paneOverlay: document.querySelector("[data-pane-overlay]") !== null,
			toggle:
				screen.queryByRole(
					"button",
					{
						name: "Show session",
					},
				) !== null,
		};

		expect(
			{
				callsWithoutPane,
				expanded,
				collapsed,
				calls: onExpandWithoutPane.mock.calls.length,
			},
		).toStrictEqual(
			{
				callsWithoutPane: 1,
				expanded:
				{
					chat:
					{
						hidden: false,
						inert: true,
						style: "flex-grow: 2; flex-shrink: 1; flex-basis: 0px; min-width: 0px; min-height: 100px; --tiles-padding: 8px; --tile-shell-ground: var(--color-page); position: absolute; top: 0px; right: 0px; bottom: 0px; left: 0px; visibility: hidden; content-visibility: hidden; pointer-events: none;",
					},
					overlay: true,
					paneOverlay: false,
					toggle: true,
				},
				collapsed:
				{
					chat:
					{
						hidden: false,
						inert: false,
						style: "flex-grow: 1.33278; flex-shrink: 1; flex-basis: 0px; min-width: 100px; min-height: 100px; --tiles-padding: 8px; --tile-shell-ground: var(--color-page);",
					},
					overlay: false,
					paneOverlay: false,
					toggle: false,
				},
				calls: 1,
			},
		);
	});

	function expandedSlotState()
	{
		const section = screen.getByText("Test pane body").closest<HTMLElement>("[data-pane-root]");
		if (section === null) throw new Error("expanded pane missing");
		const slot = section.closest<HTMLElement>("[data-pane-expanded]");
		if (slot === null) throw new Error("expanded slot missing");
		return {
			fixed: slot.classList.contains("fixed"),
			inset9: slot.classList.contains("inset-[9px]"),
			z40: slot.classList.contains("z-40"),
			relative: slot.classList.contains("relative"),
			flex: slot.style.flex,
			radius: section.classList.contains("rounded-r7"),
			shadow: section.classList.contains("shadow-panel-sm"),
		};
	}

	it("renders the expanded pane in flow filling the tiles viewport, flat, as upstream cc43287c9 does", () =>
	{
		renderHost("session-a");
		openTestPane();

		const expand = screen.getByRole(
			"button",
			{
				name: "Expand",
			},
		);
		const haspopup = expand.getAttribute("aria-haspopup");
		const keyshortcuts = expand.getAttribute("aria-keyshortcuts");
		fireEvent.click(expand);

		expect(
			{
				haspopup,
				keyshortcuts,
				toggle: showSessionToggleState(),
				...expandedSlotState(),
			},
		).toStrictEqual(
			{
				haspopup: "dialog",
				keyshortcuts: "Shift+Meta+\\",
				toggle:
				{
					label: "Show session",
					text: "Show session",
					keyshortcuts: null,
					haspopup: "dialog",
					iconFirst: true,
				},
				fixed: false,
				inset9: false,
				z40: false,
				relative: true,
				flex: "1 1 0px",
				radius: false,
				shadow: false,
			},
		);
	});

	function HiddenProbe()
	{
		return <p data-testid="files-hidden">{String(useContext(TileHiddenContext))}</p>;
	}

	it("grows the column stack holding the expanded pane to flex 1 1 0px, and gives hidden wraps their stored weight until Collapse", () =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <HiddenProbe />,
			},
		);
		const unregisterTasks = registerPane(
			"background-tasks",
			{
				title: "Tasks",
				render: () => <p>Tasks body</p>,
			},
		);
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "stack",
									direction: "column",
									flex: 2,
									children: [
										{
											kind: "tile",
											tileId: "chat",
											flex: 2,
										},
										{
											kind: "tile",
											tileId: "files",
											flex: 3,
										},
									],
								},
								{
									kind: "stack",
									direction: "column",
									flex: 3,
									children: [
										{
											kind: "tile",
											tileId: "plan",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "background-tasks",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "plan",
					},
				},
			),
		);
		renderHost("session-a");
		const [hiddenColumn, column] = Array.from(document.querySelectorAll<HTMLElement>("[data-tile-stack=column]"));
		// Upstream's solo layout has no resolved sizes, so a hidden wrap falls back to the node's stored weight.
		const hiddenFlex = () => (
		{
			chat: document.querySelector<HTMLElement>("[data-tile-slot=chat]")?.style.flex,
			files: document.querySelector<HTMLElement>("[data-tile-slot=files]")?.style.flex,
			stack: hiddenColumn?.parentElement?.style.flex,
			toldHidden: screen.getByTestId("files-hidden").textContent,
		});
		const toggle = (name: "Expand" | "Show session") =>
			fireEvent.click(
				within(
					screen.getByRole(
						"region",
						{
							name: "Test pane",
						},
					),
				).getByRole(
					"button",
					{
						name,
					},
				),
			);
		toggle("Expand");
		const expanded =
		{
			column: column?.style.flex,
			wrapper: column?.parentElement?.style.flex,
			hidden: hiddenFlex(),
			slot: expandedSlotState(),
		};
		toggle("Show session");
		const collapsed = hiddenFlex();
		unregisterFiles();
		unregisterTasks();

		expect(
			{
				expanded,
				collapsed,
			},
		).toStrictEqual(
			{
				expanded:
				{
					column: "1 1 0px",
					wrapper: "1 1 0px",
					hidden:
					{
						chat: "2 1 0px",
						files: "3 1 0px",
						stack: "2 1 0px",
						toldHidden: "true",
					},
					slot:
					{
						fixed: false,
						inset9: false,
						z40: false,
						relative: true,
						flex: "1 1 0px",
						radius: false,
						shadow: false,
					},
				},
				collapsed:
				{
					chat: "0.801001 1 0px",
					files: "1.199 1 0px",
					stack: "0.800667 1 0px",
					toldHidden: "false",
				},
			},
		);
	});

	it.each([false, true])("preserves the pane reader and local state through expansion (nested: %s)", (nested) =>
	{
		unregister();
		unregister = registerPane(
			"plan",
			{
				title: "Test pane",
				render: () => (
					<div
						data-testid="pane-reader"
						style={
						{
							overflow: "auto",
							height: 100,
						}}
					>
						<input aria-label="Draft comment" defaultValue="" />
						<details>
							<summary>Example file</summary>
							<div
								style={
								{
									height: 1000,
								}}
							>
								Example lines
							</div>
						</details>
					</div>
				),
			},
		);
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: nested
								? [
										{
											kind: "stack",
											direction: "column",
											flex: 1,
											children: [
												{
													kind: "tile",
													tileId: "chat",
													flex: 1,
												},
												{
													kind: "tile",
													tileId: "plan",
													flex: 1,
												},
											],
										},
									]
								: [
										{
											kind: "tile",
											tileId: "chat",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "plan",
											flex: 1,
										},
									],
						},
						expanded: null,
						focused: "plan",
					},
				},
			),
		);
		renderHost("session-a");
		const reader = screen.getByTestId("pane-reader");
		const draft = screen.getByRole<HTMLInputElement>(
			"textbox",
			{
				name: "Draft comment",
			},
		);
		const disclosure = reader.querySelector("details")!;
		const chat = document.querySelector<HTMLElement>("[data-tile-slot=chat]")!;
		disclosure.open = true;
		fireEvent.change(
			draft,
			{
				target:
				{
					value: "Alice's draft",
				},
			},
		);
		reader.scrollTop = 300;
		reader.scrollLeft = 100;

		for (const toggle of ["Expand", "Show session", "Expand", "Show session"])
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: toggle,
					},
				),
			);
			expect(screen.getByTestId("pane-reader")).toBe(reader);
			expect(document.querySelector("[data-tile-slot=chat]")).toBe(chat);
			expect(
				{
					top: reader.scrollTop,
					left: reader.scrollLeft,
					draft: draft.value,
					open: disclosure.open,
					chatInert: chat.hasAttribute("inert"),
					readers: screen.getAllByTestId("pane-reader").length,
				},
			).toStrictEqual(
				{
					top: 300,
					left: 100,
					draft: "Alice's draft",
					open: true,
					chatInert: toggle === "Expand",
					readers: 1,
				},
			);
		}
	});

	it("returns focus to Expand after collapsing, or to the tile an expand took it from (upstream ca67f2c9d hide effect)", async () =>
	{
		const toggleShortcut = () =>
		{
			press(
				{
					key: "|",
					code: "Backslash",
					metaKey: true,
					shiftKey: true,
				},
			);
		};
		const focusName = () =>
		{
			const active = document.activeElement;
			if (active === null || active === document.body) return "body";
			if (active.classList.contains("tiles-drag-handle")) return "Move grip";
			const inPane = active.closest("[data-pane-root]") === null ? "chat" : "pane";
			return `${inPane}:${active.getAttribute("aria-label") ?? active.textContent}`;
		};
		/** Expands the pane with the composer focused, runs `between`, collapses, and names focus after each step. */
		const expandFromPrompt = (
			between: () => void = () =>
			{
			},
		) =>
		{
			const view = renderHost("session-a");
			openTestPane();
			prompt().focus();
			toggleShortcut();
			const expanded = focusName();
			between();
			toggleShortcut();
			const collapsed = focusName();
			view.unmount();
			return {
				expanded,
				collapsed,
			};
		};

		renderHost("session-a");
		openTestPane();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		const mouse = focusName();
		cleanup();

		// Upstream floats the composer over the expanded pane (box-over-pane), so a click Expand leaves focus in it.
		// Upstream's border-box observer on the floating slot sizes `--box-room` on the `data-box-floats` root.
		const boxSlotObservers:
		{
			target: Element;
			options: ResizeObserverOptions | undefined;
			disconnected: boolean;
			notify: () => void;
		}[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				readonly entry: (typeof boxSlotObservers)[number] =
				{
					target: document.body,
					options: undefined,
					disconnected: false,
					notify: () =>
					{
						this.callback([], this);
					},
				};
				constructor(private readonly callback: ResizeObserverCallback)
				{
				}

				observe(target: Element, options?: ResizeObserverOptions)
				{
					this.entry.target = target;
					this.entry.options = options;
					boxSlotObservers.push(this.entry);
					this.callback(
						[
							{
								target,
								borderBoxSize: [
									{
										blockSize: 120,
										inlineSize: 600,
									},
								],
							} as unknown as ResizeObserverEntry,
						],
						this,
					);
				}

				unobserve()
				{
				}

				disconnect()
				{
					this.entry.disconnected = true;
				}
			},
		);
		renderHost("session-a");
		openTestPane();
		const composer = prompt();
		composer.focus();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		const floatsRoot = composer.closest<HTMLElement>("[data-box-floats]");
		const floated =
		{
			same: document.activeElement === composer,
			inert: composer.closest("[inert]") !== null,
			overlay: composer.closest("[data-box-over]") !== null,
			boxOverPane: composer.closest("[data-box-slot]")?.classList.contains("box-over-pane"),
			clip: composer.closest("[data-box-slot]")?.parentElement?.className,
			clipBottom: composer.closest("[data-box-slot]")?.parentElement?.style.bottom,
			floatsRoot: floatsRoot?.getAttribute("data-tile-slot"),
			boxRoom: floatsRoot?.style.getPropertyValue("--box-room"),
			observed: boxSlotObservers
				.filter((observer) => observer.target.hasAttribute("data-box-slot"))
				.map((observer) => observer.options),
			paneScroller: floatsRoot?.querySelector("[data-pane-body] > div")?.className,
		};
		const boxOverPaneCss = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		const docked =
		{
			same: document.activeElement === composer,
			overlay: composer.closest("[data-box-over]") !== null,
			floats: document.querySelector("[data-box-floats]") !== null,
			boxRoom: floatsRoot?.style.getPropertyValue("--box-room"),
			disconnected: boxSlotObservers
				.filter((observer) => observer.target.hasAttribute("data-box-slot"))
				.map((observer) => observer.disconnected),
		};
		cleanup();
		let publishFile: (path: string | null) => void = () =>
		{
			throw new Error("No Files pane has rendered");
		};
		const keepPublisher = (publish: (path: string | null) => void) =>
		{
			publishFile = publish;
		};
		// Upstream's clip wrapper sits 0.75rem up over the file pane (style bottom: kind==="file"), local Files.
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <PublishingFilesPane onPublisher={keepPublisher} />,
			},
		);
		const filesHost = (busy: boolean, card = false, reply = "a1", sessionId = "session-files") => (
			<TileHost sessionId={sessionId} onExpandWithoutPane={vi.fn<() => void>()}>
				<FilesOpener />
				<MovingMessageBox busy={busy} reply={reply}>
					<div data-testid="box-column" data-box-column="">
						{card && <div data-approval-card-root="" />}
						<LabelledPrompt />
						<button type="button">Stop</button>
					</div>
					{createPortal(<button type="button">Menu row</button>, document.body)}
				</MovingMessageBox>
			</TileHost>
		);
		const filesView = render(filesHost(false));
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open files",
				},
			),
		);
		fireEvent.click(expandButton());
		const filesClipBottom = prompt().closest("[data-box-slot]")?.parentElement?.style.bottom;
		// Upstream's box states (caed25623 `_t`/`yt`): an idle box shrinks to a pill under its face.
		const boxState = () =>
		{
			const over = prompt().closest("[data-box-over]");
			const face = over?.querySelector("[data-box-face]");
			return {
				marks: ["rests", "idle", "holds"].filter((mark) => over?.hasAttribute(`data-box-${mark}`)),
				face: face?.textContent,
			};
		};
		const face = prompt().closest("[data-box-over]")?.querySelector("[data-box-face]");
		const faceMarkup =
		{
			hidden: face?.getAttribute("aria-hidden"),
			className: face?.className,
			icon: face?.firstElementChild?.getAttribute("data-cds"),
			label: face?.lastElementChild?.className,
		};
		const idleBox = boxState();
		// Upstream `St`: the box names the file its pane shows, a long name on its own, in a pill that is wide either way.
		const fileLabel = () => (
		{
			face: boxState().face,
			placeholder: prompt().getAttribute("placeholder"),
			wide: prompt().closest("[data-box-over]")?.getAttribute("data-box-wide"),
		});
		const fileLabels = ["justfile", "tile-host.test.tsx", "twelve-chars", "thirteen-char", null].map((name) =>
		{
			act(() =>
			{
				publishFile(name === null ? null : `/repo/${name}`);
			});
			return fileLabel();
		});
		// Only the panes-in-view hook tells Claude the file, so without it the box doesn't promise to.
		const labelWithHooks = async (hooks: Record<string, unknown>) =>
		{
			// React Query notifies its observers a tick later.
			await act(async () =>
			{
				publishFile("/repo/justfile");
				setHookStatus(hooks);
				await new Promise((resolve) =>
				{
					setTimeout(resolve, 0);
				});
			});
			return fileLabel();
		};
		const uninstalledLabel = await labelWithHooks({});
		const installedLabel = await labelWithHooks(generateHooksConfig().hooks);
		act(() =>
		{
			publishFile(null);
		});
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Stop",
				},
			),
		);
		const afterStop = boxState();
		fireEvent.click(screen.getByTestId("box-column"));
		const opened =
		{
			...boxState(),
			focused: document.activeElement === prompt(),
		};
		// Upstream's `ht` morph: a column that changes width grows from its old shape, its children hidden until 60%.
		const boxColumn = screen.getByTestId("box-column");
		const morphs: unknown[] = [];
		for (const element of [boxColumn, ...boxColumn.children])
		{
			const name = element === boxColumn ? "column" : element.tagName.toLowerCase();
			Object.defineProperty(
				element,
				"animate",
				{
					value: (keyframes: unknown, options: unknown) =>
					{
						morphs.push([name, keyframes, options]);
						return {
							cancel: () => morphs.push([name, "cancel"]),
						};
					},
				},
			);
		}
		boxColumn.style.setProperty("--cds-dur-sheet", "0.3s");
		boxColumn.style.setProperty("--cds-ease-snap", "ease-snap");
		const morphTo = (width: number, height: number, radius: string, clientWidth: number) =>
		{
			boxColumn.style.borderTopLeftRadius = radius;
			for (const [name, value] of Object.entries(
				{
					offsetWidth: width,
					offsetHeight: height,
					offsetParent:
					{
						clientWidth,
					},
				},
			))
				Object.defineProperty(
					boxColumn,
					name,
					{
						configurable: true,
						value,
					},
				);
			for (const observer of boxSlotObservers) if (observer.target === boxColumn) observer.notify();
			return morphs.splice(0);
		};
		const boxMorphs =
		{
			firstMeasure: morphTo(200, 40, "9999px", 1000),
			opens: morphTo(800, 80, "16px", 1000),
			taller: morphTo(800, 160, "16px", 1000),
			paneResized: morphTo(400, 160, "16px", 500),
			shrinks: morphTo(200, 40, "9999px", 500),
			reducedMotion: (() =>
			{
				document.documentElement.setAttribute("data-reduce-motion", "true");
				const reduced = morphTo(400, 80, "16px", 500);
				document.documentElement.removeAttribute("data-reduce-motion");
				return reduced;
			})(),
			observed: boxSlotObservers
				.filter((observer) => observer.target === boxColumn)
				.map(({options, disconnected}) => (
				{
					options,
					disconnected,
				})),
		};
		// A menu the composer portals to the body still counts as inside the box.
		act(() =>
		{
			screen
				.getByRole(
					"button",
					{
						name: "Menu row",
					},
				)
				.focus();
		});
		const inMenu = boxState();
		const setDraft = (value: string) =>
		{
			act(() =>
			{
				prompt().focus();
			});
			fireEvent.input(
				prompt(),
				{
					target:
					{
						value,
					},
				},
			);
			act(() =>
			{
				prompt().blur();
			});
		};
		setDraft("draft");
		const heldBox = boxState();
		setDraft("");
		const emptied = boxState();
		// Upstream's box tab (`yt`): the line handle under the box tucks it away, and remembers that per pane kind.
		const boxTab = () =>
			screen.getByRole(
				"button",
				{
					name: "Message box",
				},
			);
		const focusOn = (element: HTMLElement) =>
		{
			act(() =>
			{
				element.focus();
			});
		};
		const tuckState = () =>
		{
			const active = document.activeElement;
			return {
				tucked: prompt().closest("[data-box-over]")?.hasAttribute("data-box-tucked"),
				expanded: boxTab().getAttribute("aria-expanded"),
				focus: active === boxTab() ? "tab" : active === prompt() ? "editor" : "elsewhere",
				stored: localStorage.getItem("ccb.boxHidden.v1"),
				lineRoom: prompt().closest<HTMLElement>("[data-box-floats]")?.style.getPropertyValue("--box-line-room"),
			};
		};
		focusOn(boxTab());
		const tabFocused =
		{
			...tuckState(),
			marks: boxState().marks,
			width: boxTab().classList.contains("w-18"),
			line: boxTab().querySelector("[data-box-line]") !== null,
			tooltip: screen.getByRole("tooltip").textContent,
		};
		fireEvent.click(boxTab());
		const tucked = tuckState();
		focusOn(prompt());
		const tuckedEditorFocused = tuckState();
		act(() =>
		{
			prompt().blur();
		});
		const tuckedEditorLeft = tuckState();
		fireEvent.click(boxTab());
		const untuckedByKey = tuckState();
		fireEvent.click(boxTab());
		// jsdom matches `:focus-visible` on any focus; a real pointer click does not.
		const pointedTab = boxTab();
		const matches = vi.spyOn(pointedTab, "matches").mockReturnValue(false);
		fireEvent.click(pointedTab);
		matches.mockRestore();
		const untuckedByPointer = tuckState();
		focusOn(boxTab());
		fireEvent.keyDown(
			boxTab(),
			{
				key: "a",
				metaKey: true,
			},
		);
		const shortcutOnTab = tuckState().focus;
		fireEvent.keyDown(
			boxTab(),
			{
				key: "a",
			},
		);
		const typedOnTab = tuckState().focus;
		act(() =>
		{
			prompt().blur();
		});
		// Upstream's note (`At`): a reply that lands while the chat is hidden names the face and the tab once the turn ends.
		const replyNote = () => (
		{
			face: boxState().face,
			description: boxTab().getAttribute("aria-description"),
			dot: document.querySelector("[data-box-tab] .absolute.start-full")?.firstElementChild?.className,
		});
		filesView.rerender(filesHost(true, false, "a2"));
		const busyBox =
		{
			...boxState(),
			mark: document.querySelector("[data-box-face]")?.firstElementChild?.getAttribute("data-cds"),
		};
		const replyWhileWorking = replyNote();
		filesView.rerender(filesHost(false, false, "a2"));
		const newReply = replyNote();
		fireEvent.click(boxTab());
		const newReplyTucked = replyNote();
		fireEvent.click(boxTab());
		act(() =>
		{
			prompt().blur();
		});
		filesView.rerender(filesHost(false, false, "b1", "session-other"));
		filesView.rerender(filesHost(false, false, "a2"));
		const newReplyAfterOtherSession = replyNote();
		toggleShortcut();
		fireEvent.click(expandButton());
		const replySeen = replyNote();
		// A box that floats with a card already up never shrinks.
		press(
			{
				key: "|",
				code: "Backslash",
				metaKey: true,
				shiftKey: true,
			},
		);
		filesView.rerender(filesHost(true, true));
		fireEvent.click(expandButton());
		const cardBox =
		{
			...boxState(),
			tab: document.querySelector("[data-box-tab]"),
		};
		cleanup();
		queryClient.clear();
		let failStatusRequest: (error: Error) => void = () =>
		{
			throw new Error("No hook status request was made");
		};
		const statusResponse = new Promise<Response>((_resolve, reject) =>
		{
			failStatusRequest = reject;
		});
		const fetchStatus = vi.fn<typeof fetch>(async () => statusResponse);
		vi.stubGlobal("fetch", fetchStatus);
		render(filesHost(false));
		const requestsWithoutFile = fetchStatus.mock.calls.length;
		act(() =>
		{
			publishFile("/repo/justfile");
		});
		const loadingLabel = fileLabel();
		const requests = fetchStatus.mock.calls.map(([url]) => url);
		failStatusRequest(new Error("Test status failure"));
		await waitFor(() =>
		{
			expect(queryClient.getQueryState(hookStatusQueryOptions.queryKey)?.status).toBe("error");
		});
		const failedLabel = fileLabel();
		cleanup();
		setHookStatus(generateHooksConfig().hooks);
		unregisterFiles();
		// The box follows the pane the tile shows, in a tile of its own or as the side panel's shown tab: upstream's `kt`
		// starts a terminal's tucked, and its clip offset is the file pane's.
		const boxOverShownPane = (
			[
				["terminal", "terminal"],
				["terminal", "launcher"],
				["files", "launcher"],
			] as const
		).map(([pane, tileKind]) =>
		{
			const unregisterPanes = [...new Set([pane, tileKind])].map((kind) =>
				registerPane(
					kind,
					{
						title: kind,
						render: () =>
							pane === "files" ? <PublishingFilesPane onPublisher={keepPublisher} /> : <p>Pane body</p>,
					},
				),
			);
			render(
				<TileHost sessionId={`session-${pane}-${tileKind}`} onExpandWithoutPane={vi.fn<() => void>()}>
					<TerminalOpener />
					<FilesOpener />
					<MovingMessageBox>
						<LabelledPrompt />
					</MovingMessageBox>
				</TileHost>,
			);
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name: `Toggle ${pane}`,
					},
				),
			);
			if (pane === "files")
				act(() =>
				{
					publishFile("/repo/justfile");
				});
			const chatShownPlaceholder = prompt().getAttribute("placeholder");
			fireEvent.click(expandButton());
			const state =
			{
				chatShownPlaceholder,
				...fileLabel(),
				tile: prompt().closest("[data-tile-slot]")?.getAttribute("data-tile-slot"),
				clipBottom: prompt().closest("[data-box-slot]")?.parentElement?.style.bottom,
				...tuckState(),
			};
			cleanup();
			for (const unregisterPane of unregisterPanes) unregisterPane();
			return state;
		});
		vi.unstubAllGlobals();

		expect(
			{
				mouse,
				floated,
				filesClipBottom,
				faceMarkup,
				fileLabels,
				hookLabels:
				{
					uninstalledLabel,
					installedLabel,
					requestsWithoutFile,
					loadingLabel,
					requests,
					failedLabel,
				},
				boxMorphs,
				boxStates:
				{
					idleBox,
					afterStop,
					opened,
					inMenu,
					heldBox,
					emptied,
					busyBox,
					cardBox,
				},
				replyNotes:
				{
					replyWhileWorking,
					newReply,
					newReplyTucked,
					newReplyAfterOtherSession,
					replySeen,
				},
				boxTab:
				{
					tabFocused,
					tucked,
					tuckedEditorFocused,
					tuckedEditorLeft,
					untuckedByKey,
					untuckedByPointer,
					shortcutOnTab,
					typedOnTab,
				},
				boxOverShownPane,
				boxOverPaneRules: [
					".box-over-pane { --box-gap: calc(var(--spacing) * 5); --box-pad: calc(var(--spacing) * 1.5); padding-inline: calc(var(--spacing) * 3); padding-bottom: var(--box-gap); }",
					".box-over-pane [data-epitaxy-chat-column] { padding-inline: 0; }",
					"[data-box-over] { --pill: calc(var(--spacing) * 40); }",
					"[data-box-over]:where(:not(:lang(en), :lang(zh))) { --pill: min(calc(var(--spacing) * 60), 100cqw); }",
					"[data-box-wide] { --pill: min(calc(var(--spacing) * 72), 100cqw); }",
					"[data-box-over] [data-box-column] { margin-inline: auto; width: 100%; max-width: var(--max-content-width, 768px); transform-origin: bottom; pointer-events: auto; border-radius: calc(var(--upstream-radius-composer) + var(--spacing)); background-color: var(--color-surface-popover); box-shadow: inset 0 0 0 var(--ring-inner) var(--color-border), 0 0 0 var(--ring-outer) var(--color-border), var(--shadow-popover); transition: translate var(--cds-dur-sheet) var(--cds-ease-snap); }",
					"[data-box-over]:not([data-box-idle]) [data-box-column] { padding: var(--box-pad); }",
					'[data-box-over] [data-cds-part="composer-card"] { background-color: transparent; box-shadow: none; transition: none; }',
					"[data-box-over][data-box-idle] [data-box-column] { box-sizing: content-box; display: grid; grid-auto-rows: max-content; grid-template-columns: calc(min(var(--max-content-width, 768px), 100cqw) - 2 * var(--box-pad, 0px)); place-content: end; width: calc(var(--pill) - var(--spacing) * 3); height: var(--cds-h-control); padding: calc(var(--spacing) * 1.5); overflow: clip; cursor: text; border-radius: 9999px; }",
					'[data-box-idle] [data-box-column] > :not(:has([data-cds="ChatComposer"]), [data-cds="ChatComposer"]), [data-box-idle] [data-cds="ChatComposerChin"], [data-box-idle] [data-testid="composer-placeholder"], [data-box-idle] [data-cds="ChatComposer"] button:not([data-testid^="code-prompt-stop"]) { visibility: hidden; }',
					"[data-box-face] { position: absolute; inset-inline: 0; bottom: var(--box-gap); z-index: 2; width: var(--pill); height: calc(var(--cds-h-control) + var(--spacing) * 3); margin-inline: auto; pointer-events: none; transition: translate var(--cds-dur-sheet) var(--cds-ease-snap); animation: box-face-in var(--cds-dur-sheet) both; }",
					"@media (forced-colors: active) { [data-box-over] [data-box-column] { outline: 1px solid canvastext; } [data-box-line] { background-color: buttontext; } }",
					'@media (prefers-reduced-motion: reduce) { [data-box-over] [data-box-column], [data-box-face], [data-box-line] { transition: none; animation: none; } } :root[data-reduce-motion="true"] :is([data-box-over] [data-box-column], [data-box-face], [data-box-line]) { transition: none; animation: none; }',
					"[data-floats] [data-box-tucked] :is([data-box-column], [data-box-face]) { translate: 0 calc(100% + var(--box-gap) * 2); }",
					"[data-box-tucked] [data-column-overflows] { pointer-events: none; }",
					"[data-box-tab] { position: absolute; inset-inline: 0; bottom: 0; width: fit-content; margin-inline: auto; pointer-events: auto; }",
					'[data-box-tab] [data-cds-part="paint"] { background: none !important; }',
					"[data-box-line] { flex: none; width: calc(var(--spacing) * 9); height: var(--spacing); border-radius: 9999px; background-color: var(--color-primary); box-shadow: 0 0 0 1px var(--color-surface-popover); opacity: 0; transition: opacity var(--cds-dur-snap), scale var(--cds-dur-sheet) var(--cds-ease-snap); }",
					"[data-box-tab]:hover [data-box-line] { scale: 1.3 1; }",
					"[data-box-over]:hover [data-box-line], [data-box-tucked] [data-box-line], [data-box-tab]:focus-within [data-box-line] { opacity: 1; }",
					"@media (hover: none) { [data-box-line] { opacity: 1; } }",
					'[data-box-idle] [data-cds-part="composer-card"] { padding: 0; }',
					'[data-box-idle] [data-cds="ChatComposerChin"] > div { grid-template-rows: 0fr; }',
					"[data-box-holds] { --box-text-cap: calc(25svh - 4rem); }",
					"@keyframes box-face-in { 0%, 60% { opacity: 0; } }",
				].map((rule) => boxOverPaneCss.includes(rule)),
				docked,
				keyboard: expandFromPrompt(),
				pointerCancels: expandFromPrompt(() =>
				{
					fireEvent.pointerDown(document.body);
				}),
				typingCancels: expandFromPrompt(() =>
				{
					press(
						{
							key: "a",
						},
					);
				}),
			},
		).toStrictEqual(
			{
				mouse: "pane:Expand",
				floated:
				{
					same: true,
					inert: false,
					overlay: true,
					boxOverPane: true,
					clip: "pointer-events-none absolute inset-0 z-10 overflow-clip",
					clipBottom: "",
					floatsRoot: "plan",
					boxRoom: "calc(max(5.75rem, 120px + 0.75rem) + 0px)",
					observed: [
						{
							box: "border-box",
						},
					],
					paneScroller:
						"h-full scroll-py-2.5 overflow-y-auto [scrollbar-gutter:stable_both-edges] in-data-box-floats:pb-(--box-room) in-data-box-floats:scroll-pb-[var(--box-line-room,var(--box-room))]",
				},
				filesClipBottom: "0.75rem",
				faceMarkup:
				{
					hidden: "true",
					className:
						"flex items-center gap-2.5 ps-3.5 pe-[calc(var(--cds-h-control)+--spacing(2))] text-body text-secondary",
					icon: "Icon",
					label: "truncate",
				},
				fileLabels: [
					{
						face: "Ask Claude about justfile",
						placeholder: "Ask Claude about justfile",
						wide: "",
					},
					{
						face: "tile-host.test.tsx",
						placeholder: "Ask Claude about tile-host.test.tsx",
						wide: "",
					},
					{
						face: "Ask Claude about twelve-chars",
						placeholder: "Ask Claude about twelve-chars",
						wide: "",
					},
					{
						face: "thirteen-char",
						placeholder: "Ask Claude about thirteen-char",
						wide: "",
					},
					{
						face: "Ask Claude",
						placeholder: null,
						wide: "",
					},
				],
				hookLabels:
				{
					uninstalledLabel:
					{
						face: "Ask Claude",
						placeholder: null,
						wide: "",
					},
					installedLabel:
					{
						face: "Ask Claude about justfile",
						placeholder: "Ask Claude about justfile",
						wide: "",
					},
					requestsWithoutFile: 0,
					loadingLabel:
					{
						face: "Ask Claude",
						placeholder: null,
						wide: "",
					},
					requests: ["/api/hooks/status"],
					failedLabel:
					{
						face: "Ask Claude",
						placeholder: null,
						wide: "",
					},
				},
				boxMorphs:
				{
					firstMeasure: [],
					opens: boxMorph("0.25 0.5", "80px / 40px", "16px"),
					taller: [],
					paneResized: [],
					shrinks: [
						["column", "cancel"],
						["textarea", "cancel"],
						["button", "cancel"],
						...boxMorph("2 4", "8px / 4px", "20px"),
					],
					reducedMotion: [
						["column", "cancel"],
						["textarea", "cancel"],
						["button", "cancel"],
					],
					observed: [
						{
							options:
							{
								box: "border-box",
							},
							disconnected: false,
						},
					],
				},
				boxStates:
				{
					idleBox:
					{
						marks: ["rests", "idle"],
						face: "Ask Claude",
					},
					afterStop:
					{
						marks: ["rests", "idle"],
						face: "Ask Claude",
					},
					opened:
					{
						marks: [],
						face: undefined,
						focused: true,
					},
					inMenu:
					{
						marks: [],
						face: undefined,
					},
					heldBox:
					{
						marks: ["holds"],
						face: undefined,
					},
					emptied:
					{
						marks: ["rests", "idle"],
						face: "Ask Claude",
					},
					busyBox:
					{
						marks: ["rests", "idle"],
						face: "Working…",
						mark: "WorkingMark",
					},
					cardBox:
					{
						marks: [],
						face: undefined,
						tab: null,
					},
				},
				replyNotes:
				{
					replyWhileWorking:
					{
						face: "Working…",
						description: null,
						dot: undefined,
					},
					newReply:
					{
						face: "New reply",
						description: "New reply",
						dot: undefined,
					},
					newReplyTucked:
					{
						face: "New reply",
						description: "New reply",
						dot: "size-1.5 rounded-full bg-fill-accent",
					},
					newReplyAfterOtherSession:
					{
						face: "New reply",
						description: "New reply",
						dot: undefined,
					},
					replySeen:
					{
						face: "Ask Claude",
						description: null,
						dot: undefined,
					},
				},
				boxTab:
				{
					tabFocused:
					{
						tucked: false,
						expanded: "true",
						focus: "tab",
						stored: null,
						lineRoom: "",
						marks: ["rests", "idle"],
						width: true,
						line: true,
						tooltip: "Message box",
					},
					tucked:
					{
						tucked: true,
						expanded: "false",
						focus: "tab",
						stored: '{"files":true}',
						lineRoom: "2rem",
					},
					tuckedEditorFocused:
					{
						tucked: false,
						expanded: "true",
						focus: "editor",
						stored: '{"files":true}',
						lineRoom: "",
					},
					tuckedEditorLeft:
					{
						tucked: true,
						expanded: "false",
						focus: "elsewhere",
						stored: '{"files":true}',
						lineRoom: "2rem",
					},
					untuckedByKey:
					{
						tucked: false,
						expanded: "true",
						focus: "tab",
						stored: '{"files":false}',
						lineRoom: "",
					},
					untuckedByPointer:
					{
						tucked: false,
						expanded: "true",
						focus: "editor",
						stored: '{"files":false}',
						lineRoom: "",
					},
					shortcutOnTab: "tab",
					typedOnTab: "editor",
				},
				boxOverShownPane: [
					...["terminal", "launcher"].map((tile) => (
					{
						chatShownPlaceholder: null,
						face: "Ask Claude",
						placeholder: null,
						wide: null,
						tile,
						clipBottom: "",
						tucked: true,
						expanded: "false",
						focus: "elsewhere",
						stored: '{"files":false}',
						lineRoom: "2rem",
					})),
					{
						chatShownPlaceholder: null,
						face: "Ask Claude about justfile",
						placeholder: "Ask Claude about justfile",
						wide: "",
						tile: "launcher",
						clipBottom: "0.75rem",
						tucked: false,
						expanded: "true",
						focus: "elsewhere",
						stored: '{"files":false}',
						lineRoom: "",
					},
				],
				boxOverPaneRules: Array.from(
					{
						length: 25,
					},
					() => true,
				),
				docked:
				{
					same: true,
					overlay: false,
					floats: false,
					boxRoom: "",
					disconnected: [true],
				},
				keyboard:
				{
					expanded: "pane:Show session",
					collapsed: "chat:Prompt",
				},
				pointerCancels:
				{
					expanded: "pane:Show session",
					collapsed: "pane:Expand",
				},
				typingCancels:
				{
					expanded: "pane:Show session",
					collapsed: "pane:Expand",
				},
			},
		);
	});

	function expandButton(): HTMLElement
	{
		return screen.getByRole(
			"button",
			{
				name: "Expand",
			},
		);
	}

	function tileOrder(): (string | null)[]
	{
		return [...document.querySelectorAll("[data-tile-slot]")].map((slot) => slot.getAttribute("data-tile-slot"));
	}

	/** The popover's Expand / Collapse row: its text and its ⇧⌘\\ `aria-keyshortcuts`. */
	function layoutRow(dialog: HTMLElement)
	{
		const row = within(dialog)
			.getAllByRole("button")
			.find((button) => button.getAttribute("aria-label") === null);
		return {
			text: row?.querySelector("span.truncate")?.textContent,
			ariaKeyShortcuts: row?.getAttribute("aria-keyshortcuts"),
		};
	}

	it("opens upstream's Layout popover, Move to edges plus an Expand row, from the Expand button on right-click (c4db265df q/zt/Xn)", async () =>
	{
		renderHost("session-a");
		openTestPane();
		const expand = expandButton();
		// A real right-click: the mouse press precedes the contextmenu event.
		fireEvent.pointerDown(
			expand,
			{
				pointerId: 1,
				pointerType: "mouse",
				button: 2,
			},
		);
		// Chrome's contextmenu is a PointerEvent with detail 0 even for a mouse right-click.
		const prevented = !fireEvent(
			expand,
			new PointerEvent(
				"contextmenu",
				{
					bubbles: true,
					cancelable: true,
					pointerType: "mouse",
					button: 2,
				},
			),
		);
		// Base UI moves the initial focus a frame after the open.
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				requestAnimationFrame(resolve);
			});
		});
		const dialog = screen.getByRole(
			"dialog",
			{
				name: "Layout",
			},
		);

		expect(
			{
				prevented,
				// Upstream Kn: a mouse right-click focuses the first edge button.
				focused: document.activeElement?.getAttribute("aria-label"),
				popupOpenAttr: expand.hasAttribute("data-pane-layout-popup-open"),
				groups: within(dialog)
					.getAllByRole("group")
					.map((group) => group.getAttribute("aria-label")),
				pressed: within(dialog)
					.getAllByRole("button")
					.filter((button) => button.getAttribute("aria-pressed") === "true")
					.map((button) => button.getAttribute("aria-label")),
				labels: within(dialog)
					.getAllByRole("group")
					.flatMap((group) => within(group).getAllByRole("button"))
					.map((button) => button.getAttribute("aria-label")),
				// Upstream's cds ButtonGroup wraps each button in its own `div[data-cds-segment].contents`.
				segments: [
					...within(dialog).getByRole(
						"group",
						{
							name: "Move to",
						},
					).children,
				].map((child) => [
					child.localName,
					child.className,
					(child as HTMLElement).dataset["cdsSegment"],
					child.firstElementChild?.localName,
				]),
				separators: within(dialog).getAllByRole("separator").length,
				row: layoutRow(dialog),
				// Upstream's popup: bg-surface-popover with calc(--cds-radius + --cds-pad-xs) = 14px corners.
				popupSurface: ["bg-surface-popover", "rounded-menu-comfortable", "rounded-card", "bg-surface-3"].map(
					(name) => dialog.classList.contains(name),
				),
				// The pressed edge's paint span fills with the ghost-button hover token, not the selected one.
				pressedFill: [
					"group-aria-pressed/btn:bg-fill-button-ghost-hover",
					"group-aria-pressed/btn:bg-fill-ghost-selected",
				].map((name) =>
					within(dialog)
						.getByRole(
							"button",
							{
								name: "Move to right",
							},
						)
						.querySelector("span[aria-hidden]")
						?.classList.contains(name),
				),
			},
		).toStrictEqual(
			{
				popupSurface: [true, true, false, false],
				pressedFill: [true, false],
				prevented: true,
				focused: "Move to left",
				popupOpenAttr: true,
				groups: ["Move to"],
				pressed: ["Move to right"],
				labels: ["Move to left", "Move to right", "Move to top", "Move to bottom"],
				segments: [
					["div", "contents", "", "button"],
					["div", "contents", "", "button"],
					["div", "contents", "", "button"],
					["div", "contents", "", "button"],
				],
				separators: 1,
				row:
				{
					text: "Expand",
					ariaKeyShortcuts: "Shift+Meta+\\",
				},
			},
		);
	});

	it("moves the pane to the left edge from the popover and closes it", () =>
	{
		renderHost("session-a");
		openTestPane();
		fireEvent.contextMenu(expandButton());
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole(
				"button",
				{
					name: "Move to left",
				},
			),
		);

		expect(
			{
				order: tileOrder(),
				dialog: screen.queryByRole("dialog"),
			},
		).toStrictEqual(
			{
				order: ["plan", "chat"],
				dialog: null,
			},
		);
	});

	it("keeps a left click on Expand as the expand toggle, and the popover's Collapse row toggles it back", () =>
	{
		renderHost("session-a");
		openTestPane();
		fireEvent.click(expandButton());
		const clicked =
		{
			expanded: document.querySelector("[data-pane-expanded]") !== null,
			dialog: screen.queryByRole("dialog"),
		};
		fireEvent.contextMenu(
			screen.getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		const dialog = screen.getByRole("dialog");
		const expandedPressed = within(dialog)
			.getAllByRole("button")
			.filter((button) => button.getAttribute("aria-pressed") === "true")
			.map((button) => button.getAttribute("aria-label"));
		const expandedRow = layoutRow(dialog);
		fireEvent.click(
			within(dialog).getByRole(
				"button",
				{
					name: "Collapse",
				},
			),
		);

		expect(
			{
				clicked,
				expandedPressed,
				expandedRow,
				tiled:
				{
					expanded: document.querySelector("[data-pane-expanded]") !== null,
					dialog: screen.queryByRole("dialog"),
				},
			},
		).toStrictEqual(
			{
				clicked:
				{
					expanded: true,
					dialog: null,
				},
				expandedPressed: [],
				expandedRow:
				{
					text: "Collapse",
					ariaKeyShortcuts: "Shift+Meta+\\",
				},
				tiled:
				{
					expanded: false,
					dialog: null,
				},
			},
		);
	});

	it("opens the layout popover after a 500 ms touch long-press on Expand, unless the finger strays over 10 px (c4db265df Ot/K)", async () =>
	{
		vi.useFakeTimers();
		try
		{
			renderHost("session-a");
			openTestPane();
			const expand = expandButton();
			const touch = (type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number) =>
			{
				fireEvent[type](
					expand,
					{
						pointerId: 1,
						pointerType: "touch",
						clientX: x,
						clientY: y,
					},
				);
			};
			const advance = (ms: number) =>
			{
				act(() =>
				{
					vi.advanceTimersByTime(ms);
				});
			};
			const dialogOpen = () => screen.queryByRole("dialog") !== null;

			touch("pointerDown", 10, 10);
			touch("pointerMove", 20, 20);
			advance(499);
			const held499 = dialogOpen();
			advance(1);
			const held500 = dialogOpen();
			// Upstream Kn: a touch open focuses the popup itself, not its first button.
			// Base UI picks the initial focus in a microtask and moves it a frame later.
			await act(async () =>
			{
				await vi.advanceTimersByTimeAsync(16);
			});
			const touchFocusOnPopup = document.activeElement === screen.queryByRole("dialog");
			const clickAfterRelease = (() =>
			{
				touch("pointerUp", 20, 20);
				fireEvent.click(
					expand,
					{
						detail: 1,
					},
				);
				return {
					dialog: dialogOpen(),
					expanded: document.querySelector("[data-pane-expanded]") !== null,
				};
			})();
			fireEvent.keyDown(
				screen.getByRole("dialog"),
				{
					key: "Escape",
				},
			);
			advance(0);

			touch("pointerDown", 10, 10);
			touch("pointerMove", 21, 10);
			advance(500);
			const strayed = dialogOpen();
			touch("pointerUp", 21, 10);

			expect(
				{
					held499,
					held500,
					touchFocusOnPopup,
					clickAfterRelease,
					strayed,
				},
			).toStrictEqual(
				{
					held499: false,
					held500: true,
					touchFocusOnPopup: true,
					clickAfterRelease:
					{
						dialog: true,
						expanded: false,
					},
					strayed: false,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("opens the layout popover on hover after Base UI's default 300 ms rest delay and keeps the Expand tooltip away while it is open (c4db265df q)", () =>
	{
		vi.useFakeTimers();
		try
		{
			renderHost("session-a");
			openTestPane();
			const expand = expandButton();
			fireEvent.pointerEnter(
				expand,
				{
					pointerType: "mouse",
				},
			);
			fireEvent.mouseEnter(expand);
			fireEvent.mouseMove(expand);
			act(() =>
			{
				vi.advanceTimersByTime(299);
			});
			const dialogBeforeDelay = screen.queryByRole("dialog") !== null;
			act(() =>
			{
				vi.advanceTimersByTime(1);
			});
			const dialogAtDelay = screen.queryByRole("dialog") !== null;
			act(() =>
			{
				vi.advanceTimersByTime(700);
			});

			expect(
				{
					dialogBeforeDelay,
					dialogAtDelay,
					tooltip: screen.queryByRole("tooltip"),
				},
			).toStrictEqual(
				{
					dialogBeforeDelay: false,
					dialogAtDelay: true,
					tooltip: null,
				},
			);
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("flags the pane's corner row data-top-left / data-top-right where its tile meets the tiles' top corner (upstream Hn Zn)", () =>
	{
		renderHost("session-a");
		openTestPane();
		const corners = () =>
		{
			const row = document.querySelector("[data-pane-root] > [data-pane-corner-row]");
			return {
				topLeft: row?.getAttribute("data-top-left"),
				topRight: row?.getAttribute("data-top-right"),
				clearsToggle: row?.classList.contains(TITLE_START_CLASS),
			};
		};
		const atEnd = corners();
		fireEvent.contextMenu(expandButton());
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole(
				"button",
				{
					name: "Move to left",
				},
			),
		);
		const atStart = corners();
		fireEvent.contextMenu(expandButton());
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole(
				"button",
				{
					name: "Move to bottom",
				},
			),
		);
		const atBottom = corners();
		// An expanded pane covers the main area, so it touches both top corners.
		fireEvent.click(expandButton());
		const expanded = corners();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);

		expect(
			{
				atEnd,
				atStart,
				atBottom,
				expanded,
				collapsed: corners(),
			},
		).toStrictEqual(
			{
				atEnd:
				{
					topLeft: null,
					topRight: "true",
					clearsToggle: false,
				},
				atStart:
				{
					topLeft: "true",
					topRight: null,
					clearsToggle: true,
				},
				atBottom:
				{
					topLeft: null,
					topRight: null,
					clearsToggle: false,
				},
				expanded:
				{
					topLeft: "true",
					topRight: "true",
					clearsToggle: true,
				},
				collapsed:
				{
					topLeft: null,
					topRight: null,
					clearsToggle: false,
				},
			},
		);
	});

	function focusedName(): string | undefined
	{
		const active = document.activeElement;
		if (active?.hasAttribute("data-pane-body") === true) return "pane body";
		return active?.getAttribute("aria-label") ?? active?.tagName;
	}

	/** Right-clicks the layout trigger, moves focus into the popup as a pointer open leaves it, and picks `name`. */
	async function pickFromLayoutPopover(name: string)
	{
		const trigger = screen.getByRole(
			"button",
			{
				name: /^(Expand|Collapse)$/,
			},
		);
		fireEvent.pointerDown(
			trigger,
			{
				pointerType: "mouse",
				button: 2,
			},
		);
		fireEvent.contextMenu(trigger);
		const dialog = screen.getByRole("dialog");
		act(() =>
		{
			within(dialog).getAllByRole("button")[0]?.focus();
		});
		const inPopup = focusedName();
		const target = within(dialog).getByRole(
			"button",
			{
				name,
			},
		);
		// A real mouse rests on the trigger, then presses, focuses and clicks the popup button.
		fireEvent.mouseMove(trigger);
		fireEvent.pointerDown(
			target,
			{
				pointerType: "mouse",
				button: 0,
			},
		);
		fireEvent.mouseDown(target);
		act(() =>
		{
			target.focus();
		});
		fireEvent.pointerUp(
			target,
			{
				pointerType: "mouse",
				button: 0,
			},
		);
		fireEvent.mouseUp(target);
		// In a browser, Base UI's hover close for the pointer that left the trigger lands before the pick commits, and a
		// trigger-hover close blocks Base UI's own return focus.
		act(() =>
		{
			fireEvent.click(target);
			fireEvent.mouseLeave(trigger);
		});
		// Base UI hands focus back in a microtask after the popup closes.
		await act(async () =>
		{
			await Promise.resolve();
		});
		return {
			inPopup,
			after: focusedName(),
			dialog: screen.queryByRole("dialog"),
		};
	}

	it("returns focus into the pane body after a popover pick, to what held it before the open (c4db265df pressFocus body)", async () =>
	{
		unregister();
		unregister = registerPane(
			"plan",
			{
				title: "Test pane",
				render: () => <input aria-label="Pane field" />,
			},
		);
		renderHost("session-a");
		openTestPane();
		act(() =>
		{
			screen
				.getByRole(
					"textbox",
					{
						name: "Pane field",
					},
				)
				.focus();
		});
		const move = await pickFromLayoutPopover("Move to left");
		const fill = await pickFromLayoutPopover("Expand");

		expect(
			{
				move,
				fill,
			},
		).toStrictEqual(
			{
				move:
				{
					inPopup: "Move to left",
					after: "Pane field",
					dialog: null,
				},
				fill:
				{
					inPopup: "Move to left",
					after: "Pane field",
					dialog: null,
				},
			},
		);
	});

	it("focuses the pane body itself after a popover pick when nothing in it held focus (c4db265df dt)", async () =>
	{
		renderHost("session-a");
		openTestPane();

		expect(await pickFromLayoutPopover("Move to left")).toStrictEqual(
			{
				inPopup: "Move to left",
				after: "pane body",
				dialog: null,
			},
		);
	});

	function paneMoveButton(): HTMLElement
	{
		const pane = screen.getByText("Test pane body").closest<HTMLElement>("[data-pane-root]");
		if (pane === null) throw new Error("pane missing");
		return within(pane).getByRole(
			"button",
			{
				name: "Move Test pane",
			},
		);
	}

	function layoutShape()
	{
		return {
			columns: document.querySelectorAll("[data-tile-stack=column]").length,
			tiles: [...document.querySelectorAll("[data-tile-slot]")].map((tile) =>
				tile.getAttribute("data-tile-slot"),
			),
			indicators: dropIndicators(),
		};
	}

	/** Each drop indicator's edge and the tile it sits on ("stack" for a stack edge). */
	function dropIndicators(): string[]
	{
		return [...document.querySelectorAll("[data-tile-drop-indicator]")].map(
			(indicator) =>
				`${indicator.getAttribute("data-tile-drop-indicator")}@${
					indicator.closest("[data-tile-slot]")?.getAttribute("data-tile-slot") ?? "stack"
				}`,
		);
	}

	function moveStatus(): string | null
	{
		return screen.getByRole("status").textContent;
	}

	function slotOf(tileId: string): HTMLElement
	{
		const slot = document.querySelector<HTMLElement>(`[data-tile-slot="${tileId}"]`);
		if (slot === null) throw new Error(`${tileId} slot missing`);
		return slot;
	}

	/**
	 * Lays the tiles out as upstream's 984x806 probes measured them, by slot id, `root` and `column`; a lifted slot's
	 * rect follows its drag translation as a browser's would.
	 */
	function stubTileRects(rects: Readonly<Record<string, readonly [number, number, number, number]>>)
	{
		vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement)
		{
			const key =
				this.dataset["tileSlot"] ??
				(this.hasAttribute("data-tiles-viewport") ? "root" : (this.dataset["tileStack"] ?? ""));
			const [x, y, width, height] = rects[key] ?? [0, 0, 1200, 800];
			const shift = (name: string) => Number.parseFloat(this.style.getPropertyValue(name) || "0");
			return DOMRect.fromRect(
				{
					x: x + shift("--tile-drag-x"),
					y: y + shift("--tile-drag-y"),
					width,
					height,
				},
			);
		});
	}

	const CHAT_PLAN_RECTS =
	{
		root: [0, 0, 984, 806],
		chat: [0, 0, 656, 806],
		plan: [656, 0, 328, 806],
	} as const;

	function pointer(type: "pointerDown" | "pointerMove" | "pointerUp", target: Element | Window, x: number, y: number)
	{
		fireEvent[type](
			target,
			{
				pointerId: 1,
				clientX: x,
				clientY: y,
			},
		);
	}

	it("shows upstream's Move tooltip on the move grip", () =>
	{
		vi.useFakeTimers();
		try
		{
			renderHost("session-a");
			openTestPane();
			fireEvent.pointerEnter(paneMoveButton());
			act(() =>
			{
				vi.advanceTimersByTime(400);
			});

			expect(screen.queryByRole("tooltip")?.textContent ?? null).toBe("Move");
		}
		finally
		{
			vi.useRealTimers();
		}
	});

	it("gives the chat tile a Move grip once a side tile exists", () =>
	{
		renderHost("session-a");
		const chatMoves = () =>
			within(document.querySelector<HTMLElement>("[data-tile-slot=chat]") ?? document.body).queryAllByRole(
				"button",
				{
					name: "Move Chat",
				},
			).length;
		const before = chatMoves();
		openTestPane();

		expect(
			{
				before,
				after: chatMoves(),
			},
		).toStrictEqual(
			{
				before: 0,
				after: 1,
			},
		);
	});

	it("describes the move keys with upstream's full hint", () =>
	{
		renderHost("session-a");
		openTestPane();
		const hintId = paneMoveButton().getAttribute("aria-describedby") ?? "";

		expect(document.getElementById(hintId)?.textContent).toBe(
			"Arrow keys move the tile. Perpendicular arrows preview a split; press Enter to commit or Escape to cancel.",
		);
	});

	it("moves along the row immediately and announces upstream's new position", () =>
	{
		renderHost("session-a");
		openTestPane();

		fireEvent.keyDown(
			paneMoveButton(),
			{
				key: "ArrowLeft",
			},
		);

		expect(
			{
				shape: layoutShape(),
				status: moveStatus(),
			},
		).toStrictEqual(
			{
				shape:
				{
					columns: 0,
					tiles: ["plan", "chat"],
					indicators: [],
				},
				status: "Tile moved to position 1 of 2",
			},
		);
	});

	it("previews a perpendicular split on the parent stack's edge with upstream's label, tooltip and status, and commits it with Enter", () =>
	{
		renderHost("session-a");
		openTestPane();

		fireEvent.keyDown(
			paneMoveButton(),
			{
				key: "ArrowDown",
			},
		);
		const grip = screen.getByRole(
			"button",
			{
				name: "Move down",
			},
		);
		const previewing =
		{
			shape: layoutShape(),
			status: moveStatus(),
			tooltip: screen.queryByRole("tooltip")?.textContent ?? null,
			editor: grip.hasAttribute("data-pane-editor"),
		};
		fireEvent.keyDown(
			grip,
			{
				key: "Enter",
			},
		);

		expect(
			{
				previewing,
				committed: layoutShape(),
			},
		).toStrictEqual(
			{
				previewing:
				{
					shape:
					{
						columns: 0,
						tiles: ["chat", "plan"],
						indicators: ["bottom@stack"],
					},
					status: "Press Enter to move down, or Escape to cancel.",
					tooltip: "Move down⏎Enter",
					editor: true,
				},
				committed:
				{
					columns: 1,
					tiles: ["chat", "plan"],
					indicators: [],
				},
			},
		);
	});

	it("cancels a split preview with Escape, restoring the Move label", () =>
	{
		renderHost("session-a");
		openTestPane();

		fireEvent.keyDown(
			paneMoveButton(),
			{
				key: "ArrowDown",
			},
		);
		fireEvent.keyDown(
			screen.getByRole(
				"button",
				{
					name: "Move down",
				},
			),
			{
				key: "Escape",
			},
		);

		expect(
			{
				shape: layoutShape(),
				label: paneMoveButton().getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				shape:
				{
					columns: 0,
					tiles: ["chat", "plan"],
					indicators: [],
				},
				label: "Move Test pane",
			},
		);
	});

	it("drags the Move grip over the chat's bottom third to show the root's bottom bar and commit the split", () =>
	{
		renderHost("session-a");
		openTestPane();
		stubTileRects(CHAT_PLAN_RECTS);
		const grip = paneMoveButton();

		pointer("pointerDown", grip, 800, 5);
		pointer("pointerMove", grip, 600, 700);
		const previewing = layoutShape();
		pointer("pointerUp", grip, 600, 700);

		expect(
			{
				previewing,
				committed: layoutShape(),
			},
		).toStrictEqual(
			{
				previewing:
				{
					columns: 0,
					tiles: ["chat", "plan"],
					indicators: ["bottom@stack"],
				},
				committed:
				{
					columns: 1,
					tiles: ["chat", "plan"],
					indicators: [],
				},
			},
		);
	});

	it("lifts the dragged tile from pointerdown, follows the pointer, waits 16px for feedback and settles back after a cancel", () =>
	{
		renderHost("session-a");
		openTestPane();
		stubTileRects(CHAT_PLAN_RECTS);
		const grip = paneMoveButton();
		const state = () =>
		{
			const plan = slotOf("plan");
			const root = document.querySelector("[data-tile-stack]");
			return {
				rootMoving: root?.hasAttribute("data-tiles-moving") ?? false,
				dragging: root?.classList.contains("tiles-dragging") ?? false,
				lifted: plan.hasAttribute("data-tile-moving"),
				active: grip.hasAttribute("data-active"),
				x: plan.style.getPropertyValue("--tile-drag-x"),
				y: plan.style.getPropertyValue("--tile-drag-y"),
				indicators: dropIndicators(),
			};
		};

		const states = [state()];
		pointer("pointerDown", grip, 800, 5);
		states.push(state());
		pointer("pointerMove", grip, 810, 5);
		states.push(state());
		pointer("pointerMove", grip, 600, 700);
		const lift =
		{
			transform: slotOf("plan").style.transform,
			zIndex: slotOf("plan").style.zIndex,
		};
		states.push(state());
		fireEvent.pointerCancel(
			grip,
			{
				pointerId: 1,
			},
		);
		states.push(state());
		fireEvent.transitionEnd(slotOf("plan"));
		states.push(state());

		const idle =
		{
			rootMoving: false,
			dragging: false,
			lifted: false,
			active: false,
			x: "",
			y: "",
			indicators: [],
		};
		const down =
		{
			...idle,
			rootMoving: true,
			dragging: true,
			lifted: true,
			active: true,
		};
		expect(
			{
				states,
				lift,
			},
		).toStrictEqual(
			{
				states: [
					idle,
					down,
					{
						...down,
						x: "10px",
						y: "0px",
					},
					{
						...down,
						x: "-200px",
						y: "695px",
						indicators: ["bottom@stack"],
					},
					{
						...idle,
						rootMoving: true,
						lifted: true,
						x: "0px",
						y: "0px",
					},
					idle,
				],
				lift:
				{
					transform: "translate3d(var(--tile-drag-x, 0px), var(--tile-drag-y, 0px), 24px)",
					zIndex: "30",
				},
			},
		);
	});

	it("reorders the source stack live past a sibling's midpoint, and Escape or pointercancel restores the start layout", () =>
	{
		renderHost("session-a");
		openTestPane();
		stubTileRects(CHAT_PLAN_RECTS);

		pointer("pointerDown", paneMoveButton(), 800, 5);
		pointer("pointerMove", paneMoveButton(), 100, 400);
		const live = layoutShape().tiles;
		fireEvent.keyDown(
			window,
			{
				key: "Escape",
			},
		);
		const escaped = layoutShape().tiles;
		fireEvent.transitionEnd(slotOf("plan"));
		pointer("pointerDown", paneMoveButton(), 800, 5);
		pointer("pointerMove", paneMoveButton(), 100, 400);
		fireEvent.pointerCancel(
			paneMoveButton(),
			{
				pointerId: 1,
			},
		);

		expect(
			{
				live,
				escaped,
				cancelled: layoutShape().tiles,
			},
		).toStrictEqual(
			{
				live: ["plan", "chat"],
				escaped: ["chat", "plan"],
				cancelled: ["chat", "plan"],
			},
		);
	});

	it("lights the root divider full length for an insert between tiles, and draws a wrap bar on the chat's top edge", () =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-drop":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "plan",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "files",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "files",
					},
				},
			),
		);
		renderHost("session-drop");
		stubTileRects(
			{
				root: [0, 0, 984, 806],
				column: [656, 0, 328, 806],
				chat: [0, 0, 656, 806],
				plan: [656, 0, 328, 403],
				files: [656, 403, 328, 403],
			},
		);
		const grip = within(slotOf("files")).getByRole(
			"button",
			{
				name: "Move Files",
			},
		);
		const rootDivider = () =>
		{
			const divider = document.querySelector("[data-tile-stack=row] > [role=separator]");
			const affordance = divider?.querySelector("[data-tile-divider-grip]");
			return {
				target: affordance?.hasAttribute("data-tile-divider-drop-target") ?? false,
				line: divider?.querySelector("[data-tile-divider-line]") !== null,
				bar: ["h-full", "w-[3px]", "opacity-100", "bg-fill-accent"].every(
					(name) => affordance?.classList.contains(name) ?? false,
				),
			};
		};

		pointer("pointerDown", grip, 820, 405);
		pointer("pointerMove", grip, 512, 400);
		const insert =
		{
			divider: rootDivider(),
			indicators: dropIndicators(),
		};
		pointer("pointerMove", grip, 212, 10);
		const wrap =
		{
			divider: rootDivider(),
			indicators: dropIndicators(),
			top: document.querySelector<HTMLElement>("[data-tile-drop-indicator]")?.style.top,
		};
		fireEvent.pointerCancel(
			grip,
			{
				pointerId: 1,
			},
		);
		unregisterFiles();

		expect(
			{
				insert,
				wrap,
			},
		).toStrictEqual(
			{
				insert:
				{
					divider:
					{
						target: true,
						line: false,
						bar: true,
					},
					indicators: [],
				},
				wrap:
				{
					divider:
					{
						target: false,
						line: true,
						bar: false,
					},
					indicators: ["top@chat"],
					top: "0px",
				},
			},
		);
	});

	it("marks the tiles root data-tiles-moving from pointerdown until the dragged tile has landed, hiding the divider hairline as upstream", () =>
	{
		renderHost("session-a");
		openTestPane();
		stubTileRects(CHAT_PLAN_RECTS);
		const moving = () => document.querySelector("[data-tile-stack]")?.hasAttribute("data-tiles-moving");

		const states = [moving()];
		pointer("pointerDown", paneMoveButton(), 800, 5);
		states.push(moving());
		pointer("pointerMove", paneMoveButton(), 600, 700);
		states.push(moving());
		pointer("pointerUp", paneMoveButton(), 600, 700);
		states.push(moving());
		pointer("pointerDown", paneMoveButton(), 800, 5);
		pointer("pointerMove", paneMoveButton(), 600, 300);
		states.push(moving());
		fireEvent.pointerCancel(
			paneMoveButton(),
			{
				pointerId: 1,
			},
		);
		states.push(moving());
		fireEvent.transitionEnd(slotOf("plan"));
		states.push(moving());

		expect(
			{
				states,
				gapPainted: screen
					.getByRole("separator")
					.className.split(" ")
					.includes("[[data-tiles-viewport][data-tiles-moving]_&]:bg-surface-2"),
			},
		).toStrictEqual(
			{
				states: [false, true, true, false, true, true, false],
				gapPainted: true,
			},
		);
	});

	it("disables the dividers during a Move drag as upstream's isDisabled: isDraggingTile does", () =>
	{
		renderHost("session-a");
		openTestPane();
		const grip = paneMoveButton();
		const state = () =>
		{
			const separator = screen.getByRole("separator");
			return {
				tabIndex: separator.tabIndex,
				disabled: separator.getAttribute("aria-disabled"),
				pointerEvents: separator.style.pointerEvents,
			};
		};

		fireEvent.pointerDown(
			grip,
			{
				pointerId: 1,
				clientX: 900,
				clientY: 10,
			},
		);
		fireEvent.pointerMove(
			grip,
			{
				pointerId: 1,
				clientX: 600,
				clientY: 700,
			},
		);
		const during = state();
		const before = screen.getByRole("separator").getAttribute("aria-valuenow");
		fireEvent.keyDown(
			screen.getByRole("separator"),
			{
				key: "ArrowLeft",
			},
		);
		fireEvent.pointerDown(
			screen.getByRole("separator"),
			{
				pointerId: 2,
			},
		);
		const ignored =
		{
			now: screen.getByRole("separator").getAttribute("aria-valuenow") === before,
			dragging: screen.getByRole("separator").hasAttribute("data-dragging"),
		};
		fireEvent.pointerUp(
			grip,
			{
				pointerId: 1,
				clientX: 900,
				clientY: 10,
			},
		);

		expect(
			{
				during,
				ignored,
				after: state(),
			},
		).toStrictEqual(
			{
				during:
				{
					tabIndex: -1,
					disabled: "true",
					pointerEvents: "none",
				},
				ignored:
				{
					now: true,
					dragging: false,
				},
				after:
				{
					tabIndex: 0,
					disabled: null,
					pointerEvents: "",
				},
			},
		);
	});

	it("marks only the dragged tile data-tile-moving from pointerdown until it settles, for upstream's is-moving ring", () =>
	{
		renderHost("session-a");
		openTestPane();
		stubTileRects(CHAT_PLAN_RECTS);
		const marked = () =>
			[...document.querySelectorAll<HTMLElement>("[data-tile-moving]")].map((el) => el.dataset["tileSlot"]);

		const states = [marked()];
		pointer("pointerDown", paneMoveButton(), 800, 5);
		states.push(marked());
		pointer("pointerMove", paneMoveButton(), 600, 300);
		states.push(marked());
		pointer("pointerUp", paneMoveButton(), 800, 5);
		states.push(marked());
		fireEvent.transitionEnd(slotOf("plan"));
		states.push(marked());

		expect(states).toStrictEqual([[], ["plan"], ["plan"], ["plan"], []]);
	});

	it("rings the moving tile with upstream's border-strong, shell-ground and shadow-md, and CanvasText in forced colours", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8");
		expect(
			{
				ring: css.includes(
					"[data-tiles-viewport] [data-tile-moving]\n{\n\tbox-shadow:\n\t\t0 0 0 1px var(--upstream-border-strong),\n\t\t0 0 0 1px var(--tile-shell-ground, transparent),\n\t\tvar(--cds-shadow-md);\n}",
				),
				forced: css.includes(
					"@media (forced-colors: active)\n{\n\t[data-tiles-viewport] [data-tile-moving]\n\t{\n\t\toutline: 1px solid CanvasText;\n\t}\n}",
				),
				paneGround: css.includes("[data-tile-slot]\n{\n\t--tile-shell-ground: var(--color-surface-2);\n}"),
				chatGround: css.includes(
					'[data-tile-slot="chat"]\n{\n\t--tile-shell-ground: var(--color-surface-1);\n}',
				),
				moveCursor: css.includes(".tiles-dragging,\n.tiles-dragging *\n{\n\tcursor: move !important;\n}"),
			},
		).toStrictEqual(
			{
				ring: true,
				forced: true,
				paneGround: true,
				chatGround: true,
				moveCursor: true,
			},
		);
	});

	it("drops nothing for a Move grip press that stays within 16px", () =>
	{
		renderHost("session-a");
		openTestPane();
		stubTileRects(CHAT_PLAN_RECTS);

		pointer("pointerDown", paneMoveButton(), 800, 5);
		pointer("pointerMove", paneMoveButton(), 790, 15);
		pointer("pointerUp", paneMoveButton(), 790, 15);

		expect(layoutShape()).toStrictEqual(
			{
				columns: 0,
				tiles: ["chat", "plan"],
				indicators: [],
			},
		);
	});

	it("fits an opened pane so the chat reaches 320px on a 700px tile root (upstream withRoomForChat)", () =>
	{
		expect(savedFlexesAfterOpeningFiles(700)).toStrictEqual([
			["chat", 0.915594],
			["files", 1.084406],
		]);
	});

	it("fits a pane opened through togglePane too", () =>
	{
		expect(savedFlexesAfterOpeningFiles(700, "Toggle files")).toStrictEqual([
			["chat", 0.915594],
			["files", 1.084406],
		]);
	});

	it("un-expands the other pane instead of closing the toggled one, as upstream toggleSidePane", () =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		render(
			<TileHost sessionId="session-toggle" onExpandWithoutPane={vi.fn<() => void>()}>
				<ChatContent />
				<FilesOpener />
			</TileHost>,
		);
		// The chat tile is inert and unnamed under the overlay; ⌃⇧D and the titlebar reach togglePane from outside it.
		const toggleFiles = screen.getByRole(
			"button",
			{
				name: "Toggle files",
			},
		);
		fireEvent.click(toggleFiles);
		openTestPane();
		fireEvent.click(
			within(
				screen.getByRole(
					"region",
					{
						name: "Test pane",
					},
				),
			).getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		const expanded = document.querySelector("[data-pane-expanded] [data-pane-root]")?.getAttribute("aria-label");
		fireEvent.click(toggleFiles);
		const panes = [...document.querySelectorAll("[data-pane-root]")].map((pane) => pane.getAttribute("aria-label"));
		const overlay = document.querySelector("[data-pane-expanded]") !== null;
		unregisterFiles();

		expect(
			{
				expanded,
				panes,
				overlay,
			},
		).toStrictEqual(
			{
				expanded: "Test pane",
				panes: ["Files", "Test pane"],
				overlay: false,
			},
		);
	});

	it("keeps the default 2:3 split when the chat already has 320px at 1272", () =>
	{
		expect(savedFlexesAfterOpeningFiles(1272)).toStrictEqual([
			["chat", 2],
			["files", 3],
		]);
	});

	it("persists the layout per session id across remounts", () =>
	{
		const first = renderHost("session-a");
		openTestPane();
		first.unmount();

		const sameSession = renderHost("session-a");
		const restored = screen.queryByText("Test pane body") !== null;
		sameSession.unmount();

		renderHost("session-b");
		const otherSession = screen.queryByText("Test pane body") !== null;

		expect(
			{
				restored,
				otherSession,
			},
		).toStrictEqual(
			{
				restored: true,
				otherSession: false,
			},
		);
	});

	it("keeps a saved pane whose renderer registers after the chat tile mounts", () =>
	{
		// The chat tile's focus-in reports an interaction before the session page registers its panes.
		const saved = JSON.stringify(
			{
				"session-a":
				{
					root:
					{
						kind: "stack",
						direction: "row",
						flex: 1,
						children: [
							{
								kind: "tile",
								tileId: "files",
								flex: 1,
							},
							{
								kind: "stack",
								direction: "column",
								flex: 1,
								children: [
									{
										kind: "tile",
										tileId: "plan",
										flex: 1,
									},
									{
										kind: "tile",
										tileId: "chat",
										flex: 1,
									},
								],
							},
						],
					},
					expanded: null,
					focused: "chat",
				},
			},
		);
		localStorage.setItem("ccb.paneLayout.v1", saved);
		renderHost("session-a");
		fireEvent.focusIn(prompt());
		let unregisterFiles = () =>
		{
		};
		act(() =>
		{
			unregisterFiles = registerPane(
				"files",
				{
					title: "Files",
					render: () => <p>Files body</p>,
				},
			);
		});
		const shown = screen.queryByText("Files body") !== null;
		unregisterFiles();

		expect(
			{
				stored: localStorage.getItem("ccb.paneLayout.v1"),
				shown,
			},
		).toStrictEqual(
			{
				stored: saved,
				shown: true,
			},
		);
	});
});

describe("TileHost on a phone", () =>
{
	function mockViewport(width: number)
	{
		vi.stubGlobal(
			"matchMedia",
			vi.fn((query: string) => (
			{
				matches: (query === PHONE_SHEET_QUERY && width < 640) || (query === PHONE_SCREENS_QUERY && width < 600),
				media: query,
				onchange: null,
				addEventListener: () => undefined,
				removeEventListener: () => undefined,
				addListener: () => undefined,
				removeListener: () => undefined,
				dispatchEvent: () => false,
			})),
		);
	}

	function paneSlotState()
	{
		const slot = screen.getByText("Test pane body").closest("[data-tile-slot]");
		if (slot === null) throw new Error("pane slot missing");
		return {
			phone: slot.hasAttribute("data-pane-phone"),
			// Upstream cc43287c9 at 390px keeps the expanded pane in flow: no fixed sheet, no h-dvh.
			fixed: ["fixed", "h-dvh"].some((name) => slot.classList.contains(name)),
			paneMin: slot.classList.contains("min-w-[280px]"),
			sticky: slot.classList.contains("sticky"),
			// The chat title row's inset past the fixed Show sidebar button; its variable is 0px while the sidebar is docked.
			clearsToggle: slot.querySelector("[data-pane-corner-row]")?.classList.contains(TITLE_START_CLASS),
			layer: [...slot.classList].filter((name) => name.startsWith("z-")),
			separators: screen.queryAllByRole("separator").map((separator) => (
			{
				hairline: separator.classList.contains("w-px"),
				ruled: separator.classList.contains("bg-seam"),
				gap: separator.classList.contains("w-3"),
			})),
		};
	}

	function chatSlotState()
	{
		const slot = document.querySelector("[data-tile-slot=chat]");
		if (slot === null) throw new Error("chat slot missing");
		return {
			fixed: slot.classList.contains("fixed"),
			chatMin: slot.classList.contains("min-w-[100px]"),
			container: slot.classList.contains("@container/tile-slot"),
			layer: [...slot.classList].filter((name) => name.startsWith("z-")),
			shell: chatShellState(slot),
		};
	}

	/** Upstream's `.tiles-shell[data-tile-overflow-anchor]`, whose text rules carry no width or pointer condition. */
	function chatShellState(slot: Element)
	{
		const shell = slot.querySelector<HTMLElement>(":scope > .tiles-shell");
		if (shell === null) throw new Error("chat shell missing");
		return {
			className: shell.className,
			anchor: shell.getAttribute("data-tile-overflow-anchor"),
			left: shell.style.left,
			right: shell.style.right,
			overflowMin: shell.style.getPropertyValue("--tile-overflow-min"),
		};
	}

	const LEFT_CHAT_SHELL =
	{
		className: "tiles-shell absolute inset-y-0 w-full min-w-[320px] bg-[var(--tile-shell-ground)]",
		anchor: "left",
		left: "0px",
		right: "",
		overflowMin: "320px",
	};

	/** The scroller of full-height screens, or its `display: contents` stand-in while the tiles share one row. */
	function screensState()
	{
		const viewport = document.querySelector<HTMLElement>("[data-tiles-viewport]");
		const box = viewport?.parentElement;
		return {
			scroller: box?.parentElement?.className,
			box: box?.className,
			height: box?.style.height,
			direction: viewport?.getAttribute("data-tile-stack"),
			tiles: Array.from(viewport?.children ?? []).map((child) =>
				child instanceof HTMLElement && !child.matches("[role=separator]")
					? [child.getAttribute("data-tile-slot") ?? "stack", child.style.flex]
					: "divider",
			),
			moveGrips: document.querySelectorAll(".tiles-drag-handle").length,
		};
	}

	const SCREENS =
	{
		scroller: "h-full overflow-y-auto [&_[data-tile-divider]]:invisible",
		box: "relative",
		height: "200%",
		direction: "column",
		tiles: [["chat", "1 1 0px"], "divider", ["plan", "1 1 0px"]],
		moveGrips: 0,
	};

	it("stacks the chat and the pane as equal full-height screens below 600px, with no divider or Move grip", () =>
	{
		mockViewport(390);
		renderHost("session-phone");
		const alone = screensState();
		openTestPane();
		const stacked =
		{
			screens: screensState(),
			pane: paneSlotState(),
			chat: chatSlotState(),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		const {scroller, height} = screensState();

		expect(
			{
				alone,
				stacked,
				expanded:
				{
					scroller,
					height,
				},
			},
		).toStrictEqual(
			{
				alone:
				{
					scroller: "contents",
					box: "contents",
					height: "",
					direction: "row",
					tiles: [["chat", "1 1 0px"]],
					moveGrips: 0,
				},
				stacked:
				{
					screens: SCREENS,
					pane:
					{
						phone: true,
						fixed: false,
						paneMin: false,
						sticky: false,
						clearsToggle: true,
						layer: ["z-[1]"],
						separators: [
							{
								hairline: false,
								ruled: false,
								gap: false,
							},
						],
					},
					chat:
					{
						fixed: false,
						chatMin: false,
						container: true,
						layer: ["z-0"],
						shell: LEFT_CHAT_SHELL,
					},
				},
				expanded:
				{
					scroller: "contents",
					height: "",
				},
			},
		);
	});

	it("scrolls to an opened pane, and back to a chat that needs input by its button, Escape or typing", async () =>
	{
		mockViewport(390);
		const screenHeight = 700;
		vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement)
		{
			const slots = Array.from(document.querySelectorAll("[data-tile-slot]"));
			const index = slots.indexOf(this);
			const scroller = document.querySelector("[data-tiles-viewport]")?.parentElement?.parentElement;
			return DOMRect.fromRect(
				{
					x: 0,
					y: index === -1 ? 0 : index * screenHeight - (scroller?.scrollTop ?? 0),
					width: 390,
					height: screenHeight,
				},
			);
		});
		render(
			<TileHost sessionId="session-phone" needsInput>
				<ChatContent />
			</TileHost>,
		);
		const scroller = document.querySelector("[data-tiles-viewport]")!.parentElement!.parentElement!;
		const jump = () =>
			document.querySelector<HTMLElement>('[aria-label="Needs your input. Scroll to the request"]');
		const state = () => (
		{
			top: scroller.scrollTop,
			jump: jump()?.hasAttribute("inert") === false,
			pointsUp: jump()?.querySelector(".lucide-chevron-up") !== null,
		});
		const showPane = async () =>
		{
			openTestPane();
			await vi.waitFor(() =>
			{
				expect(state()).toStrictEqual(
					{
						top: screenHeight,
						jump: true,
						pointsUp: true,
					},
				);
			});
		};
		const chatShown =
		{
			top: 0,
			jump: false,
			pointsUp: true,
		};

		await showPane();
		fireEvent.click(jump()!);
		const byButton = state();

		// Opening a pane that is already open scrolls to it again.
		await showPane();
		const stopped = vi.fn<() => void>();
		document.addEventListener("keydown", stopped);
		fireEvent.keyDown(
			document.body,
			{
				key: "Escape",
			},
		);
		document.removeEventListener("keydown", stopped);
		const byEscape = state();

		await showPane();
		// A send from an unseen composer only shows it.
		prompt().focus();
		scroller.scrollTop = screenHeight;
		const sent = fireEvent.keyDown(
			prompt(),
			{
				key: "Enter",
			},
		);
		const byEnter = state();
		scroller.scrollTop = screenHeight;
		const typed = fireEvent.keyDown(
			prompt(),
			{
				key: "a",
			},
		);

		expect(
			{
				byButton,
				byEscape,
				escapeReachedThePage: stopped.mock.calls.length,
				byEnter,
				enterDelivered: sent,
				byTyping: state(),
				typedDelivered: typed,
			},
		).toStrictEqual(
			{
				byButton: chatShown,
				byEscape: chatShown,
				escapeReachedThePage: 0,
				byEnter: chatShown,
				enterDelivered: false,
				byTyping: chatShown,
				typedDelivered: true,
			},
		);

		// The key that only scrolled does nothing more until it is let go.
		const heldAfterScroll = (target: HTMLElement, key: string, letGo: () => void) =>
		{
			const reached: string[] = [];
			const listener = () => reached.push("page");
			const press = (repeat: boolean) =>
			{
				reached.length = 0;
				const delivered = fireEvent.keyDown(
					target,
					{
						key,
						repeat,
					},
				);
				return {
					delivered,
					reached: [...reached],
				};
			};
			target.focus();
			scroller.scrollTop = screenHeight;
			document.addEventListener("keydown", listener);
			const scrolled = press(false);
			const shown = state();
			const repeats = [press(true), press(true)];
			letGo();
			const fresh = [press(false), press(true)];
			document.removeEventListener("keydown", listener);
			return {
				scrolled,
				shown,
				repeats,
				fresh,
			};
		};
		const swallowed =
		{
			delivered: false,
			reached: [],
		};
		const passed =
		{
			delivered: true,
			reached: ["page"],
		};
		const swallowedUntilLetGo =
		{
			scrolled: swallowed,
			shown: chatShown,
			repeats: [swallowed, swallowed],
			fresh: [passed, passed],
		};
		const keyUp = (key: string) => () =>
			fireEvent.keyUp(
				document.body,
				{
					key,
				},
			);
		const button = screen.getByRole(
			"button",
			{
				name: "Open test pane",
			},
		);

		expect(
			{
				enter: heldAfterScroll(prompt(), "Enter", keyUp("Enter")),
				enterUntilBlur: heldAfterScroll(prompt(), "Enter", () => fireEvent.blur(window)),
				space: heldAfterScroll(button, " ", keyUp(" ")),
				escape: heldAfterScroll(button, "Escape", keyUp("Escape")),
			},
		).toStrictEqual(
			{
				enter: swallowedUntilLetGo,
				enterUntilBlur: swallowedUntilLetGo,
				space: swallowedUntilLetGo,
				escape: swallowedUntilLetGo,
			},
		);
	});

	it("keeps the pane beside the chat at its 280px minimum from 600px to 640px, with the 320px chat sliding under it", () =>
	{
		mockViewport(620);
		renderHost("session-phone");
		openTestPane();

		expect(
			{
				pane: paneSlotState(),
				chat: chatSlotState(),
			},
		).toStrictEqual(
			{
				pane:
				{
					phone: true,
					fixed: false,
					paneMin: true,
					sticky: false,
					clearsToggle: false,
					layer: ["z-[1]"],
					separators: [
						{
							hairline: true,
							ruled: true,
							gap: false,
						},
					],
				},
				chat:
				{
					fixed: false,
					chatMin: true,
					container: true,
					layer: ["z-0"],
					shell: LEFT_CHAT_SHELL,
				},
			},
		);
	});

	it("skips the open fit on a phone, where edits keep the saved desktop columns", () =>
	{
		mockViewport(390);
		expect(savedFlexesAfterOpeningFiles(700)).toStrictEqual([
			["chat", 2],
			["files", 3],
		]);
	});

	it("keeps the phone's unpadded chat shell, without upstream's 8px foot, until a live 390px read confirms it", () =>
	{
		mockViewport(390);
		renderHost("session-phone");
		openTestPane();

		const slot = document.querySelector<HTMLElement>("[data-tile-slot=chat]");
		expect(
			{
				padding: slot?.querySelector<HTMLElement>(":scope > .tiles-shell")?.style.padding,
				tilesPadding: slot?.style.getPropertyValue("--tiles-padding"),
				ground: slot?.style.getPropertyValue("--tile-shell-ground"),
			},
		).toStrictEqual(
			{
				padding: "",
				tilesPadding: "",
				ground: "",
			},
		);
	});

	it("hides non-owning stack wrappers with upstream rt, never inert, while a nested phone pane is expanded", () =>
	{
		mockViewport(390);
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		const unregisterTasks = registerPane(
			"background-tasks",
			{
				title: "Tasks",
				render: () => <p>Tasks body</p>,
			},
		);
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-phone":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "chat",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "plan",
											flex: 1,
										},
									],
								},
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "files",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "background-tasks",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "plan",
					},
				},
			),
		);
		renderHost("session-phone");
		const pane = screen.getByRole(
			"region",
			{
				name: "Test pane",
			},
		);
		const wrappers = Array.from(
			document.querySelectorAll<HTMLElement>("[data-tiles-viewport] [data-tile-stack=column]"),
		).map((stack) => stack.parentElement!);
		// Upstream ft: a fully hidden stack merges rt into its style but never takes `inert`; its tiles carry their own.
		const wrapperState = (wrapper: HTMLElement) => (
		{
			fixed: wrapper.classList.contains("fixed"),
			hidden: wrapper.hidden,
			inert: wrapper.hasAttribute("inert"),
			hiddenStyle:
				wrapper.style.position === "absolute" &&
				wrapper.style.visibility === "hidden" &&
				wrapper.style.contentVisibility === "hidden" &&
				wrapper.style.pointerEvents === "none",
		});
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		expect(
			{
				wrappers: wrappers.map(wrapperState),
				filesInert: document.querySelector("[data-tile-slot=files]")?.hasAttribute("inert"),
			},
		).toStrictEqual(
			{
				wrappers: [
					{
						fixed: false,
						hidden: false,
						inert: false,
						hiddenStyle: false,
					},
					{
						fixed: false,
						hidden: false,
						inert: false,
						hiddenStyle: true,
					},
				],
				filesInert: true,
			},
		);
		expect(
			screen.getByRole(
				"region",
				{
					name: "Test pane",
				},
			),
		).toBe(pane);
		expect(paneSlotState()).toStrictEqual(
			{
				phone: true,
				fixed: false,
				paneMin: false,
				sticky: false,
				clearsToggle: true,
				layer: [],
				separators: [],
			},
		);
		expect(showSessionToggleState()).toStrictEqual(
			{
				label: "Show session",
				text: "",
				keyshortcuts: "Shift+Meta+\\",
				haspopup: "dialog",
				iconFirst: true,
			},
		);
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		expect(wrappers.map(wrapperState)).toStrictEqual([
			{
				fixed: false,
				hidden: false,
				inert: false,
				hiddenStyle: false,
			},
			{
				fixed: false,
				hidden: false,
				inert: false,
				hiddenStyle: false,
			},
		]);
		unregisterFiles();
		unregisterTasks();
	});

	it("drops the session card's inset at every width while a side pane shares the row, as upstream's line tiles run edge to edge", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		const lastShellRule = styles.lastIndexOf("[data-route-tile-shell] {");
		const lineRule = styles.indexOf(
			'[data-route-tile-shell="session"]:has([data-tiles-viewport]) { border-width: 0; padding: 0;',
		);

		expect(
			{
				lineRule: lineRule !== -1,
				afterDesktopShell: lineRule > lastShellRule,
				phoneOnlyRule: styles.includes("[data-pane-phone])"),
			},
		).toStrictEqual(
			{
				lineRule: true,
				afterDesktopShell: true,
				phoneOnlyRule: false,
			},
		);
	});

	it("flattens the pane surface below 640px, as upstream's phone pane has no radius or card shadow", () =>
	{
		mockViewport(390);
		renderHost("session-phone");
		openTestPane();

		const classes = screen
			.getByRole(
				"region",
				{
					name: "Test pane",
				},
			)
			.className.split(" ");
		expect(
			{
				radius: classes.includes("rounded-r7"),
				shadow: classes.includes("shadow-panel-sm"),
			},
		).toStrictEqual(
			{
				radius: false,
				shadow: false,
			},
		);
	});

	it("splits one screen between a second pane and the first, Changes included", () =>
	{
		mockViewport(390);
		const unregisterChanges = registerPane(
			"changes",
			{
				title: "Changes",
				render: () => <p>Changes body</p>,
			},
		);
		function TwoPaneChat()
		{
			const host = usePaneHost();
			return (
				<>
					<button
						type="button"
						onClick={() =>
						{
							host.openPane("plan");
						}}
					>
						Open test pane
					</button>
					<button
						type="button"
						onClick={() =>
						{
							host.openPane("changes");
						}}
					>
						Open changes
					</button>
				</>
			);
		}
		render(
			<TileHost sessionId="session-phone">
				<TwoPaneChat />
			</TileHost>,
		);
		openTestPane();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Open changes",
				},
			),
		);

		const root = document.querySelector("[data-tiles-viewport]");
		const column = root?.querySelector("[data-tile-stack=column]");
		expect(
			{
				rootChildren: Array.from(root?.children ?? []).map((child) =>
					child.matches("[role=separator]") ? "divider" : (child.getAttribute("data-tile-slot") ?? "stack"),
				),
				column: Array.from(column?.children ?? []).map((child) =>
					child.matches("[role=separator]")
						?
							{
								divider: child.classList.contains("h-px") && !child.classList.contains("h-3"),
								ruled: child.classList.contains("bg-border-line"),
							}
						: child.getAttribute("data-tile-slot"),
				),
				columnPhone: column?.parentElement?.hasAttribute("data-pane-phone"),
				columnMin: column?.parentElement?.classList.contains("min-w-[280px]"),
			},
		).toStrictEqual(
			{
				rootChildren: ["chat", "divider", "stack"],
				column: [
					"plan",
					{
						divider: true,
						ruled: true,
					},
					"changes",
				],
				columnPhone: true,
				columnMin: false,
			},
		);
		unregisterChanges();
	});

	it.each([
		{
			shape: "one screen per saved column below 600px",
			width: 390,
			rootChildren: ["chat", "divider", "stack", "divider", "changes"],
			column: ["files", "divider", "plan"],
		},
		{
			shape: "one stacked side column from 600px to 640px",
			width: 620,
			rootChildren: ["chat", "divider", "stack"],
			column: ["files", "divider", "plan", "divider", "changes"],
		},
	])("shows a saved three-column layout as $shape without overwriting it", ({width, rootChildren, column: tiles}) =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		const unregisterChanges = registerPane(
			"changes",
			{
				title: "Changes",
				render: () => <p>Changes body</p>,
			},
		);
		const saved = JSON.stringify(
			{
				"session-phone":
				{
					root:
					{
						kind: "stack",
						direction: "row",
						flex: 1,
						children: [
							{
								kind: "tile",
								tileId: "chat",
								flex: 2,
							},
							{
								kind: "stack",
								direction: "column",
								flex: 1,
								children: [
									{
										kind: "tile",
										tileId: "files",
										flex: 1,
									},
									{
										kind: "tile",
										tileId: "plan",
										flex: 1,
									},
								],
							},
							{
								kind: "tile",
								tileId: "changes",
								flex: 1,
							},
						],
					},
					expanded: null,
					focused: "changes",
				},
			},
		);
		localStorage.setItem("ccb.paneLayout.v1", saved);
		mockViewport(width);
		renderHost("session-phone");
		fireEvent.pointerDown(screen.getByText("Files body"));

		const root = document.querySelector("[data-tiles-viewport]");
		const column = root?.querySelector("[data-tile-stack=column]");
		expect(
			{
				rootChildren: Array.from(root?.children ?? []).map((child) =>
					child.matches("[role=separator]") ? "divider" : (child.getAttribute("data-tile-slot") ?? "stack"),
				),
				column: Array.from(column?.children ?? []).map((child) =>
					child.matches("[role=separator]") ? "divider" : child.getAttribute("data-tile-slot"),
				),
				stored: JSON.parse(localStorage.getItem("ccb.paneLayout.v1") ?? "null"),
			},
		).toStrictEqual(
			{
				rootChildren,
				column: tiles,
				stored:
				{
					"session-phone":
					{
						...JSON.parse(saved)["session-phone"],
						focused: "files",
					},
				},
			},
		);
		unregisterFiles();
		unregisterChanges();
	});

	it("flattens the chat card at every width while a side pane shares the row, as upstream's line tiles are square-cornered", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		const tileFrame = readFileSync("src/components/session-tile-frame.tsx", "utf8");
		const skeleton = readFileSync("src/components/session-skeleton.tsx", "utf8");

		expect(
			{
				rule: styles.includes(
					'[data-route-tile-shell="session"]:has([data-tiles-viewport]) [data-session-tile] { border-radius: 0; box-shadow: none; }',
				),
				frameMarked: tileFrame.includes("data-session-tile"),
				skeletonMarked: skeleton.includes("data-session-tile"),
			},
		).toStrictEqual(
			{
				rule: true,
				frameMarked: true,
				skeletonMarked: true,
			},
		);
	});

	it("keeps the side-by-side tile with a hairline resize handle at 640px and up, as upstream's line mode does", () =>
	{
		mockViewport(640);
		renderHost("session-wide");
		openTestPane();

		expect(
			{
				pane: paneSlotState(),
				chat: chatSlotState(),
			},
		).toStrictEqual(
			{
				pane:
				{
					phone: false,
					fixed: false,
					paneMin: false,
					sticky: false,
					clearsToggle: false,
					layer: ["z-[1]"],
					separators: [
						{
							hairline: true,
							ruled: true,
							gap: false,
						},
					],
				},
				chat:
				{
					fixed: false,
					chatMin: false,
					container: true,
					layer: ["z-0"],
					shell: LEFT_CHAT_SHELL,
				},
			},
		);
	});
});

describe("TileHost corner handle", () =>
{
	let unregisterStacked: Array<() => void> = [];

	beforeEach(() =>
	{
		unregisterStacked = [
			registerPane(
				"files",
				{
					title: "Files",
					render: () => <p>Files body</p>,
				},
			),
			registerPane(
				"background-tasks",
				{
					title: "Background tasks",
					render: () => <p>Tasks body</p>,
				},
			),
		];
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "files",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "background-tasks",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "files",
					},
				},
			),
		);
	});

	afterEach(() =>
	{
		for (const fn of unregisterStacked) fn();
	});

	function flexes()
	{
		const flexOf = (selector: string) =>
			document.querySelector<HTMLElement>(selector)?.closest<HTMLElement>("[style]")?.style.flex ?? null;
		return {
			chat: flexOf("[data-tile-slot=chat]"),
			column: document.querySelector<HTMLElement>("[data-tile-stack=column]")?.parentElement?.style.flex ?? null,
			files: flexOf("[data-tile-slot=files]"),
			tasks: flexOf("[data-tile-slot=background-tasks]"),
		};
	}

	it("unmounts inactive pane contents while retaining the expanded sibling", () =>
	{
		renderHost("session-a");
		const files = screen.getByRole(
			"region",
			{
				name: "Files",
			},
		);
		const tasks = screen.getByRole(
			"region",
			{
				name: "Background tasks",
			},
		);
		fireEvent.click(
			within(files).getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		expect(
			screen.getByRole(
				"region",
				{
					name: "Files",
				},
			),
		).toBe(files);
		expect(
			screen.queryByRole(
				"region",
				{
					name: "Background tasks",
				},
			),
		).toBe(null);
		expect(
			{
				connected: tasks.isConnected,
				overlays: document.querySelectorAll("[data-pane-expanded]").length,
			},
		).toStrictEqual(
			{
				connected: false,
				overlays: 1,
			},
		);
		fireEvent.click(
			within(files).getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		expect(
			screen.getByRole(
				"region",
				{
					name: "Background tasks",
				},
			),
		).not.toBe(tasks);
		expect(
			screen.getByRole(
				"region",
				{
					name: "Files",
				},
			),
		).toBe(files);

		// Upstream q9 keeps Files mounted, inert and hidden, while another pane is expanded.
		const tasksAgain = screen.getByRole(
			"region",
			{
				name: "Background tasks",
			},
		);
		fireEvent.click(
			within(tasksAgain).getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		const filesSlot = document.querySelector<HTMLElement>("[data-tile-slot=files]");
		expect(
			{
				// Inert content has no accessible name, so find the same section through its slot.
				files: filesSlot?.querySelector("[data-pane-root]") === files,
				inert: filesSlot?.hasAttribute("inert"),
				hidden: filesSlot?.hidden,
				overlays: document.querySelectorAll("[data-pane-expanded]").length,
			},
		).toStrictEqual(
			{
				files: true,
				inert: true,
				hidden: false,
				overlays: 1,
			},
		);
		fireEvent.click(
			within(tasksAgain).getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		expect(
			{
				files:
					screen.getByRole(
						"region",
						{
							name: "Files",
						},
					) === files,
				inert: filesSlot?.hasAttribute("inert"),
			},
		).toStrictEqual(
			{
				files: true,
				inert: false,
			},
		);
	});

	it("stacks a column divider one z-index above the root divider, marked data-starts-at-divider, with upstream's 7px upward hit zone and a 9px (-1px/+7px) row hit zone", () =>
	{
		renderHost("session-a");
		const describe = (orientation: string) =>
		{
			const separator = document.querySelector<HTMLElement>(`[role=separator][aria-orientation=${orientation}]`);
			return {
				zIndex: separator?.style.zIndex,
				startsAtDivider: separator?.hasAttribute("data-starts-at-divider"),
				hitZone: separator?.className.split(" ").filter((name) => name.includes("before:")),
			};
		};

		expect(
			{
				vertical: describe("vertical"),
				horizontal: describe("horizontal"),
			},
		).toStrictEqual(
			{
				vertical:
				{
					zIndex: "4",
					startsAtDivider: false,
					hitZone: [
						"before:absolute",
						"before:inset-y-0",
						"before:-left-px",
						"before:-right-[7px]",
						"touch:before:-left-1",
						"before:content-['']",
					],
				},
				horizontal:
				{
					zIndex: "5",
					startsAtDivider: true,
					hitZone: [
						"before:absolute",
						"before:inset-x-0",
						"before:-top-1.5",
						"before:bottom-0",
						"before:content-['']",
					],
				},
			},
		);
	});

	it("resizes the row and the column together from the corner", () =>
	{
		renderHost("session-a");
		const corner = document.querySelector<HTMLElement>("[data-tile-corner]");
		if (corner === null) throw new Error("corner missing");
		const before = flexes();

		fireEvent.pointerDown(
			corner,
			{
				pointerId: 1,
				clientX: 800,
				clientY: 400,
			},
		);
		fireEvent.pointerMove(
			corner,
			{
				pointerId: 1,
				clientX: 700,
				clientY: 300,
			},
		);
		fireEvent.pointerUp(
			corner,
			{
				pointerId: 1,
				clientX: 700,
				clientY: 300,
			},
		);

		expect(
			{
				before,
				after: flexes(),
				cursor: corner.classList.contains("cursor-all-scroll"),
			},
		).toStrictEqual(
			{
				// Rendered (resolved) flexes: [chat 2, column 1] at 1199px is 799/400, [files 1, tasks 1] at 799px is 400/399.
				before:
				{
					chat: "1.33278 1 0px",
					column: "0.667223 1 0px",
					files: "1.00125 1 0px",
					tasks: "0.998748 1 0px",
				},
				// Both boundaries move 100px from their rendered spots: chat 699 / column 500, files 299 / tasks 500.
				after:
				{
					chat: "1.16597 1 0px",
					column: "0.834028 1 0px",
					files: "0.748436 1 0px",
					tasks: "1.25156 1 0px",
				},
				cursor: true,
			},
		);
	});
});

describe("TileHost line-mode chat shell inset (upstream shared-20 it / cc43287c9 tileStyle)", () =>
{
	function PanelProbe()
	{
		return <output data-testid="panel-probe">{JSON.stringify(useChatPanelAttributes())}</output>;
	}

	function seed(children: unknown[])
	{
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-inset":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children,
						},
						expanded: null,
						focused: "chat",
					},
				},
			),
		);
	}

	const chatTile =
	{
		kind: "tile",
		tileId: "chat",
		flex: 1,
	};
	const planTile =
	{
		kind: "tile",
		tileId: "plan",
		flex: 1,
	};

	function shellState()
	{
		const slot = document.querySelector<HTMLElement>("[data-tile-slot=chat]");
		if (slot === null) throw new Error("chat slot missing");
		// The inset and the ground sit on the overflow-anchored shell inside the slot (upstream .tiles-shell).
		const shell = slot.querySelector<HTMLElement>(":scope > [data-tile-overflow-anchor]") ?? slot;
		// jsdom collapses the shorthand ("0px 0px 8px"), so read the four longhands back in upstream's order.
		const {paddingTop, paddingRight, paddingBottom, paddingLeft} = shell.style;
		return {
			padding: shell.style.padding === "" ? "" : `${paddingTop} ${paddingRight} ${paddingBottom} ${paddingLeft}`,
			gutterAttributes: slot.getAttributeNames().filter((name) => name.startsWith("data-chat-gutter")),
			tilesPadding: slot.style.getPropertyValue("--tiles-padding"),
			ground: slot.style.getPropertyValue("--tile-shell-ground"),
			groundFill: shell.classList.contains("bg-[var(--tile-shell-ground)]"),
			panel: screen.getByTestId("panel-probe").textContent,
			pane: document.querySelector<HTMLElement>("[data-tile-slot=plan]")?.style.padding,
		};
	}

	function renderInset()
	{
		render(
			<TileHost sessionId="session-inset">
				<ChatContent />
				<PanelProbe />
			</TileHost>,
		);
	}

	const besidePane = JSON.stringify(
		{
			"data-chat-beside-pane": "",
		},
	);

	it("insets the chat 8px from the bottom only, flush with the sidebar and its end, when a pane sits to its right", () =>
	{
		renderInset();
		openTestPane();

		expect(shellState()).toStrictEqual(
			{
				padding: "0px 0px 8px 0px",
				gutterAttributes: [],
				tilesPadding: "8px",
				ground: "var(--color-page)",
				groundFill: true,
				panel: besidePane,
				pane: "",
			},
		);
	});

	it("keeps the chat flush on both sides when it is the top-right tile", () =>
	{
		seed([planTile, chatTile]);
		renderInset();

		expect(shellState()).toMatchObject(
			{
				padding: "0px 0px 8px 0px",
				gutterAttributes: [],
				panel: besidePane,
			},
		);
	});

	it("keeps the end flush when the chat sits under a pane in the right column", () =>
	{
		const unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
		seed([
			{
				kind: "tile",
				tileId: "files",
				flex: 1,
			},
			{
				kind: "stack",
				direction: "column",
				flex: 1,
				children: [planTile, chatTile],
			},
		]);
		renderInset();

		expect(shellState()).toMatchObject(
			{
				padding: "0px 0px 8px 0px",
				gutterAttributes: [],
				panel: besidePane,
			},
		);
		unregisterFiles();
	});

	it("insets the chat alone 8px from the bottom only, flush with the sidebar and its end, like upstream's Zy(8, !0)", () =>
	{
		renderInset();

		expect(shellState()).toStrictEqual(
			{
				padding: "0px 0px 8px 0px",
				gutterAttributes: [],
				tilesPadding: "8px",
				ground: "var(--color-page)",
				groundFill: true,
				panel: "{}",
				pane: undefined,
			},
		);
	});

	it("keeps the route shell's line-mode rule at padding 0, so the 8px comes only from the chat shell", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		const rule = styles.indexOf(
			'[data-route-tile-shell="session"]:has([data-tiles-viewport]) { border-width: 0; padding: 0;',
		);
		const comment = styles.lastIndexOf("/*", rule);
		expect(
			{
				rule: rule !== -1,
				// Home renders inside the tiles host too, so upstream's bare /code chat panel sits at 0,0 like a session's.
				homeShares: styles.includes(
					'[data-route-tile-shell="home"], [data-route-tile-shell="session"]:has([data-tiles-viewport]) { border-width: 0; padding: 0;',
				),
				commentNamesChatShell: styles.slice(comment, rule).includes("chat shell"),
				chatSlotRule: styles.includes('[data-tile-slot="chat"] { padding'),
			},
		).toStrictEqual(
			{
				rule: true,
				homeShares: true,
				commentNamesChatShell: true,
				chatSlotRule: false,
			},
		);
	});

	it("makes the inset chat slot upstream's tile-slot container, so a <=560px slot drops --chat-gutter to 16px", () =>
	{
		renderInset();
		openTestPane();
		const before = document.querySelector("[data-tile-slot=chat]")?.classList.contains("@container/tile-slot");
		cleanup();
		localStorage.clear();
		renderInset();
		expect(
			{
				lineMode: before,
				alone: document.querySelector("[data-tile-slot=chat]")?.classList.contains("@container/tile-slot"),
			},
		).toStrictEqual(
			{
				lineMode: true,
				alone: true,
			},
		);
	});

	it("derives the chat column gutters from upstream's code-column-gutters: the end mirrors the start, beside a pane the start falls back to gutter + 8px, and a chat spanning the row centres in every mode", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		const tile = "[data-tiles-viewport] [data-session-tile]";
		const room =
			"(100% - (var(--max-content-width, 768px) + var(--chat-column-start) + var(--chat-column-end))) / 2";
		expect(
			{
				missing: [
					'[data-tiles-viewport] [data-tile-slot="chat"] { --chat-gutter: 32px; --session-rail-g: var(--session-rail-gutter, 24px); --chat-gutter-start: 32px; }',
					`@container tile-slot (max-width: 560px) { ${tile} { --chat-gutter: 16px; } }`,
					`${tile} { --chat-column-start: var(--chat-gutter-start, var(--chat-gutter)); --chat-column-end: var(--chat-gutter-end, var(--chat-column-start)); --chat-column-extra: calc(var(--chat-column-start) + var(--chat-column-end)); }`,
					`${tile}[data-chat-beside-pane] { --chat-column-start: var(--chat-gutter-start, calc(var(--chat-gutter) + 8px)); }`,
					`@container tile-slot (max-width: 560px) { ${tile}[data-chat-beside-pane] { --chat-column-start: var(--chat-gutter-start, 24px); } }`,
					".chat-list-column { padding-inline-start: calc(var(--chat-column-start, 16px) + var(--chat-list-inset, 1rem)); padding-inline-end: calc(var(--chat-column-end, 16px) + var(--chat-list-inset, 1rem)); }",
					".chat-list-column { padding-inline-start: calc(var(--chat-column-start, 32px) + var(--chat-list-inset, 1rem)); padding-inline-end: calc(var(--chat-column-end, 32px) + var(--chat-list-inset, 1rem)); }",
					`${tile}:not([data-chat-beside-pane]) { --chat-column-start: var( --chat-gutter-end, clamp(0.75rem, (100% - var(--max-content-width, 768px)) / 2, var(--chat-gutter-start, var(--chat-gutter) + 8px)) ); }`,
					`${tile}[data-chat-beside-pane] .chat-list-column { padding-inline-start: calc( var(--chat-column-start) + clamp( 0px, ${room} + var(--chat-list-inset, 1rem), var(--chat-list-inset, 1rem) ) ); padding-inline-end: calc( var(--chat-column-end) + clamp( 0px, ${room} + var(--chat-list-inset, 1rem), var(--chat-list-inset, 1rem) ) ); }`,
				].filter((rule) => !styles.includes(rule)),
				gutterAttributeRules: styles.includes("data-chat-gutter"),
				lineModeOnlyCentring: styles.includes("[data-tile-overflow-anchor] [data-session-tile]"),
			},
		).toStrictEqual(
			{
				missing: [],
				gutterAttributeRules: false,
				lineModeOnlyCentring: false,
			},
		);
	});

	it("docks the line-mode rail 20rem wide and flush with the chat's unpadded end edge, as upstream's flat rail does", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		expect(
			[
				"[data-tiles-viewport] [data-session-rail-docked] { --session-rail-w: 20rem; --session-rail-end: 0px; }",
				"[data-session-rail-docked] { --session-rail-w: 17.5rem; --session-rail-gutter: 24px;",
			].filter((rule) => !styles.includes(rule)),
		).toStrictEqual([]);
		expect(
			["--session-rail-end: 7px;", "--session-rail-end: 4px;"].filter((rule) => styles.includes(rule)),
		).toStrictEqual([]);
	});
});

describe("TileHost line-mode sticky header and docked rail columns", () =>
{
	const tile = "[data-tiles-viewport] [data-session-tile]";
	const header = `${tile} [data-transcript-sticky-header]`;

	it("spans the header and its ground across the unpadded panel, with no titlebar bleed", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		expect(
			{
				missing: [
					`${tile} { overflow: visible; }`,
					`${header} { --session-header-end: var(--rail-row-lane, 0px); background: transparent; }`,
					`${header}::before { content: ""; position: absolute; inset: 0; z-index: -1; background: var(--color-surface-1); }`,
				].filter((rule) => !styles.includes(rule)),
				bleed: styles.includes("margin-inline-end: calc(-1 * var(--tiles-padding"),
			},
		).toStrictEqual(
			{
				missing: [],
				bleed: false,
			},
		);
	});

	it("sizes the line-mode transcript and dock columns beside a docked rail with upstream's 2026-12-20 wrapper vars (end gutter mirrors the 32px start) and O9's margins", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		const rail = "[data-tiles-viewport] [data-session-rail-docked]";
		expect(
			[
				`${rail} { --chat-gutter-end: var(--chat-gutter-start); --session-rail-measure: var(--max-content-width, 768px); --session-rail-column-start: max( var(--chat-gutter-start), calc((100cqw - var(--session-rail-w) - var(--session-rail-measure)) / 2) ); --epitaxy-overlay-column-shift: calc( max( var(--chat-gutter-start), calc( ( 100cqw - var(--session-rail-w) - var(--session-rail-measure) + var(--epitaxy-overlay-titlebar-shift) ) / 2 ) ) - var(--session-rail-column-start) ); }`,
				`${rail} .chat-column, ${rail} .chat-dock-column { width: auto; max-width: none; margin-inline-start: max( 0px, calc(var(--session-rail-column-start) - var(--session-rail-g) - var(--scroll-gutter, 0px)) ); margin-inline-end: max( 0px, calc( max( var(--session-rail-w), calc( 100cqw - var(--session-rail-column-start) - var(--session-rail-measure) - var(--session-rail-g) ) ) - var(--scroll-gutter, 0px) ) ); }`,
			].filter((rule) => !styles.includes(rule)),
		).toStrictEqual([]);
		expect(styles.includes(`${rail} { --session-rail-closed-end`)).toBe(false);
	});
});

describe("TileHost min-floor resolver (upstream ca67f2c9d walkResolvedFlexes / tile Q)", () =>
{
	const unregisterExtra: Array<() => void> = [];

	beforeEach(() =>
	{
		unregisterExtra.push(
			registerPane(
				"changes",
				{
					title: "Changes",
					render: () => <p>Changes body</p>,
				},
			),
			registerPane(
				"files",
				{
					title: "Files",
					render: () => <p>Files body</p>,
				},
			),
		);
	});

	afterEach(() =>
	{
		for (const fn of unregisterExtra.splice(0)) fn();
	});

	function seed(children: unknown[])
	{
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-floor":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children,
						},
						expanded: null,
						focused: "chat",
					},
				},
			),
		);
	}

	function measure(width: number, height: number)
	{
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
			DOMRect.fromRect(
				{
					x: 0,
					y: 0,
					width,
					height,
				},
			),
		);
	}

	function renderFloor()
	{
		render(
			<TileHost sessionId="session-floor">
				<ChatContent />
			</TileHost>,
		);
	}

	function wrap(tileId: string)
	{
		const element = document.querySelector<HTMLElement>(`[data-tile-slot=${tileId}]`);
		if (element === null) throw new Error(`${tileId} slot missing`);
		return {
			flex: element.style.flex,
			minWidth: element.style.minWidth,
			minHeight: element.style.minHeight,
		};
	}

	function columnWrap()
	{
		const element = document.querySelector<HTMLElement>("[data-tile-stack=column]")?.parentElement;
		if (element === null || element === undefined) throw new Error("column wrapper missing");
		return {
			flex: element.style.flex,
			minWidth: element.style.minWidth,
			minHeight: element.style.minHeight,
		};
	}

	const tile = (tileId: string, flex: number) => (
	{
		kind: "tile",
		tileId,
		flex,
	});

	it("renders resolved flexes and floors for a third root column at 984px", () =>
	{
		measure(984, 800);
		seed([
			tile("chat", 2),
			{
				kind: "stack",
				direction: "column",
				flex: 3,
				children: [tile("changes", 1), tile("files", 1)],
			},
			tile("plan", 1),
		]);
		renderFloor();

		expect(
			{
				chat: wrap("chat"),
				column: columnWrap(),
				changes: wrap("changes"),
				files: wrap("files"),
				plan: wrap("plan"),
			},
		).toStrictEqual(
			{
				chat:
				{
					flex: "0.858452 1 0px",
					minWidth: "100px",
					minHeight: "100px",
				},
				column:
				{
					flex: "1.28615 1 0px",
					minWidth: "280px",
					minHeight: "",
				},
				changes:
				{
					flex: "1.00125 1 0px",
					minWidth: "280px",
					minHeight: "100px",
				},
				files:
				{
					flex: "0.998748 1 0px",
					minWidth: "280px",
					minHeight: "100px",
				},
				plan:
				{
					flex: "0.855397 1 0px",
					minWidth: "280px",
					minHeight: "100px",
				},
			},
		);
	});

	it("floors the pane at 280px and shrinks the chat at 450px", () =>
	{
		measure(450, 800);
		seed([tile("chat", 2), tile("plan", 1)]);
		renderFloor();

		expect(
			{
				chat: wrap("chat").flex,
				plan: wrap("plan").flex,
			},
		).toStrictEqual(
			{
				chat: "0.752784 1 0px",
				plan: "1.24722 1 0px",
			},
		);
	});

	it("keeps raw flexes with the bare floors as min-width before the first measurement (upstream Ve)", () =>
	{
		measure(0, 0);
		seed([tile("chat", 2), tile("plan", 1)]);
		renderFloor();

		expect(
			{
				chat: wrap("chat"),
				plan: wrap("plan"),
			},
		).toStrictEqual(
			{
				chat:
				{
					flex: "2 1 0px",
					minWidth: "100px",
					minHeight: "100px",
				},
				plan:
				{
					flex: "1 1 0px",
					minWidth: "280px",
					minHeight: "100px",
				},
			},
		);
	});

	function shell()
	{
		const element = document.querySelector<HTMLElement>("[data-tile-slot=chat] [data-tile-overflow-anchor]");
		if (element === null) return null;
		return {
			anchor: element.getAttribute("data-tile-overflow-anchor"),
			classes: ["absolute", "inset-y-0", "w-full", "min-w-[320px]"].filter((name) =>
				element.classList.contains(name),
			),
			left: element.style.left,
			right: element.style.right,
			overflowMin: element.style.getPropertyValue("--tile-overflow-min"),
		};
	}

	function layers()
	{
		const classesOf = (tileId: string) =>
			document.querySelector(`[data-tile-slot=${tileId}]`)?.className.split(" ") ?? [];
		return {
			chat: classesOf("chat").filter((name) => name.startsWith("z-") || name.includes("container")),
			files: classesOf("files").filter((name) => name.startsWith("z-")),
		};
	}

	it("anchors the chat's 320px overflow shell left when the chat leads the row, under a z-[1] pane", () =>
	{
		seed([tile("chat", 2), tile("files", 3)]);
		renderFloor();

		expect(
			{
				shell: shell(),
				layers: layers(),
			},
		).toStrictEqual(
			{
				shell:
				{
					anchor: "left",
					classes: ["absolute", "inset-y-0", "w-full", "min-w-[320px]"],
					left: "0px",
					right: "",
					overflowMin: "320px",
				},
				layers:
				{
					chat: ["@container/tile-slot", "z-0"],
					files: ["z-[1]"],
				},
			},
		);
	});

	it("anchors the shell right when a pane sits left of the chat", () =>
	{
		seed([tile("files", 3), tile("chat", 2)]);
		renderFloor();

		expect(shell()).toMatchObject(
			{
				anchor: "right",
				left: "",
				right: "0px",
			},
		);
	});

	it("anchors the chat alone's overflow shell left, as upstream's line-mode viewport does", () =>
	{
		renderFloor();

		expect(
			{
				shell: shell(),
				layers: layers(),
			},
		).toStrictEqual(
			{
				shell:
				{
					anchor: "left",
					classes: ["absolute", "inset-y-0", "w-full", "min-w-[320px]"],
					left: "0px",
					right: "",
					overflowMin: "320px",
				},
				layers:
				{
					chat: ["@container/tile-slot", "z-0"],
					files: [],
				},
			},
		);
	});
});

/** A stateful pane body: its node and counter survive only if the tile's content never remounts. */
function Probe({label}: {label: string})
{
	const [count, setCount] = useState(0);
	return (
		<button
			type="button"
			data-testid={label}
			onClick={() =>
			{
				setCount((n) => n + 1);
			}}
		>
			{count}
		</button>
	);
}

describe("TileHost persistent content hosts (upstream c9bc99274 data-tile-host / tiles-shell adopt)", () =>
{
	let unregisterProbes: Array<() => void> = [];

	beforeEach(() =>
	{
		unregisterProbes = [
			registerPane(
				"files",
				{
					title: "Files",
					render: () => <Probe label="files-probe" />,
				},
			),
			registerPane(
				"changes",
				{
					title: "Changes",
					render: () => <p>Changes body</p>,
				},
			),
		];
	});

	afterEach(() =>
	{
		for (const fn of unregisterProbes) fn();
	});

	function hostShape(tileId: string)
	{
		const host = document.querySelector<HTMLElement>(`[data-tile-host=${tileId}]`);
		return {
			style: host?.getAttribute("style") ?? null,
			shell: host?.parentElement?.classList.contains("tiles-shell") ?? false,
			slot: host?.closest("[data-tile-slot]")?.getAttribute("data-tile-slot") ?? null,
		};
	}

	it("keeps a pane's content and state when its tile leaves a column for the row", () =>
	{
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "files",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "changes",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "changes",
					},
				},
			),
		);
		renderHost("session-a");
		const probe = screen.getByTestId("files-probe");
		fireEvent.click(probe);
		const before = hostShape("files");
		fireEvent.click(
			within(
				screen.getByRole(
					"region",
					{
						name: "Changes",
					},
				),
			).getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);
		expect(
			{
				before,
				after: hostShape("files"),
				same: screen.getByTestId("files-probe") === probe,
				count: probe.textContent,
				columns: document.querySelectorAll("[data-tile-stack=column]").length,
				changesHost: document.querySelector("[data-tile-host=changes]"),
			},
		).toStrictEqual(
			{
				before:
				{
					style: "display:contents",
					shell: true,
					slot: "files",
				},
				after:
				{
					style: "display:contents",
					shell: true,
					slot: "files",
				},
				same: true,
				count: "1",
				columns: 0,
				changesHost: null,
			},
		);
	});

	it("renders upstream's bare clipped viewport and marks each line-mode shell with upstream's edge attributes", () =>
	{
		const shellAttributes = [
			"data-after-line-x",
			"data-after-line-y",
			"data-strip-over-start",
			"data-strip-over-foot",
			"data-strip-over-end",
		];
		function viewportState()
		{
			const viewport = document.querySelector<HTMLElement>("[data-tiles-viewport]");
			return {
				viewport: viewport?.getAttribute("data-tiles-viewport") ?? null,
				// Upstream's viewport carries neither `data-tiles-mounted` nor `data-tiles-line` (bcb2865eb1).
				attributes:
					viewport === null ? [] : Array.from(viewport.attributes, (attribute) => attribute.name).toSorted(),
				style: viewport?.getAttribute("style") ?? null,
				shells: Object.fromEntries(
					Array.from(document.querySelectorAll<HTMLElement>(".tiles-shell")).map((shell) => [
						shell.closest("[data-tile-slot]")?.getAttribute("data-tile-slot"),
						shellAttributes.filter((name) => shell.getAttribute(name) === ""),
					]),
				),
			};
		}
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-edges":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "stack",
									direction: "column",
									flex: 1,
									children: [
										{
											kind: "tile",
											tileId: "files",
											flex: 1,
										},
										{
											kind: "tile",
											tileId: "changes",
											flex: 1,
										},
									],
								},
							],
						},
						expanded: null,
						focused: "changes",
					},
				},
			),
		);
		renderHost("session-edges");
		const resting = viewportState();
		const changes = screen.getByRole(
			"region",
			{
				name: "Changes",
			},
		);
		fireEvent.click(
			within(changes).getByRole(
				"button",
				{
					name: "Expand",
				},
			),
		);
		const expanded = viewportState();
		fireEvent.click(
			within(changes).getByRole(
				"button",
				{
					name: "Show session",
				},
			),
		);
		const collapsed = viewportState();
		cleanup();
		renderHost("session-chat-only");
		expect(
			{
				resting,
				expanded,
				collapsed,
				chatOnly: viewportState(),
			},
		).toStrictEqual(
			{
				resting:
				{
					viewport: "",
					attributes: ["class", "data-tile-stack", "data-tiles-viewport", "style"],
					style: "width: 100%; height: 100%; display: flex; overflow: clip; contain: strict;",
					shells:
					{
						chat: ["data-strip-over-end"],
						files: ["data-after-line-x", "data-strip-over-start", "data-strip-over-foot"],
						changes: ["data-after-line-x", "data-after-line-y", "data-strip-over-start"],
					},
				},
				// Upstream recomputes the edges against out-of-flow neighbours: expanding drops every attribute.
				expanded:
				{
					viewport: "",
					attributes: ["class", "data-tile-stack", "data-tiles-viewport", "style"],
					style: "width: 100%; height: 100%; display: flex; overflow: clip; contain: strict;",
					shells:
					{
						chat: [],
						files: [],
						changes: [],
					},
				},
				collapsed: resting,
				chatOnly:
				{
					viewport: "",
					attributes: ["class", "data-tile-stack", "data-tiles-viewport", "style"],
					style: "width: 100%; height: 100%; display: flex; overflow: clip; contain: strict;",
					shells:
					{
						chat: [],
					},
				},
			},
		);
	});

	it("snapshots every tile whose sibling list changes, as upstream's orderKey / aheadKey effect", () =>
	{
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "tile",
									tileId: "files",
									flex: 1,
								},
								{
									kind: "tile",
									tileId: "changes",
									flex: 1,
								},
							],
						},
						expanded: null,
						focused: "changes",
					},
				},
			),
		);
		renderHost("session-a");
		const willMove = vi.spyOn(TileContentHosts.prototype, "slotWillMove");
		// Files keeps its index, so a path key would never see it move; upstream's sibling-list key does.
		fireEvent.click(
			within(
				screen.getByRole(
					"region",
					{
						name: "Changes",
					},
				),
			).getByRole(
				"button",
				{
					name: "Close",
				},
			),
		);
		expect(
			{
				count: willMove.mock.calls.length,
				parkIframes: Object.fromEntries(willMove.mock.calls.map(([id, , parkIframes]) => [id, parkIframes])),
			},
		).toStrictEqual(
			{
				count: 3,
				parkIframes:
				{
					changes: false,
					chat: false,
					files: false,
				},
			},
		);
	});

	it("asks to park iframe hosts only for the tile a sibling moves ahead of (upstream yt)", () =>
	{
		renderHost("session-a");
		openTestPane();
		const move = within(document.querySelector<HTMLElement>("[data-tile-host=plan]")!).getByRole(
			"button",
			{
				name: "Move Test pane",
			},
		);
		const willMove = vi.spyOn(TileContentHosts.prototype, "slotWillMove");
		fireEvent.keyDown(
			move,
			{
				key: "ArrowLeft",
			},
		);
		expect(
			{
				count: willMove.mock.calls.length,
				parkIframes: Object.fromEntries(willMove.mock.calls.map(([id, , parkIframes]) => [id, parkIframes])),
			},
		).toStrictEqual(
			{
				count: 2,
				parkIframes:
				{
					chat: true,
					plan: false,
				},
			},
		);
	});

	it("keeps the chat's content and state when a split moves it into a column", () =>
	{
		render(
			<TileHost sessionId="session-a" onExpandWithoutPane={vi.fn<() => void>()}>
				<ChatContent />
				<Probe label="chat-probe" />
			</TileHost>,
		);
		openTestPane();
		const probe = screen.getByTestId("chat-probe");
		fireEvent.click(probe);
		const move = within(document.querySelector<HTMLElement>("[data-tile-host=plan]")!).getByRole(
			"button",
			{
				name: "Move Test pane",
			},
		);
		fireEvent.keyDown(
			move,
			{
				key: "ArrowDown",
			},
		);
		fireEvent.keyDown(
			move,
			{
				key: "Enter",
			},
		);
		expect(
			{
				columns: document.querySelectorAll("[data-tile-stack=column]").length,
				chat: hostShape("chat"),
				same: screen.getByTestId("chat-probe") === probe,
				count: probe.textContent,
			},
		).toStrictEqual(
			{
				columns: 1,
				chat:
				{
					style: "display:contents",
					shell: true,
					slot: "chat",
				},
				same: true,
				count: "1",
			},
		);
	});
});

describe("TileHost row-end context (upstream cc43287c9 ZFe `wT` provider over cf53e1812 `QD`)", () =>
{
	let mounts = 0;

	function RowEndProbe()
	{
		const rowEnd = useTileRowEnd();
		useEffect(() =>
		{
			mounts += 1;
		}, []);
		return <p data-testid="row-end">{String(rowEnd)}</p>;
	}

	let unregisterFiles: () => void = () => undefined;

	beforeEach(() =>
	{
		mounts = 0;
		unregisterFiles = registerPane(
			"files",
			{
				title: "Files",
				render: () => <RowEndProbe />,
			},
		);
	});

	afterEach(() =>
	{
		unregisterFiles();
	});

	it("tells a pane right of the chat it is a row-end tile, and flips live without a remount when it moves left", () =>
	{
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-a":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children: [
								{
									kind: "tile",
									tileId: "chat",
									flex: 2,
								},
								{
									kind: "tile",
									tileId: "files",
									flex: 1,
								},
							],
						},
						expanded: null,
						focused: "files",
					},
				},
			),
		);
		renderHost("session-a");
		const before = screen.getByTestId("row-end").textContent;
		fireEvent.keyDown(
			within(document.querySelector<HTMLElement>("[data-tile-host=files]")!).getByRole(
				"button",
				{
					name: "Move Files",
				},
			),
			{
				key: "ArrowLeft",
			},
		);
		expect(
			{
				before,
				after: screen.getByTestId("row-end").textContent,
				first: document.querySelector("[data-tile-slot]")?.getAttribute("data-tile-slot"),
				mounts,
			},
		).toStrictEqual(
			{
				before: "true",
				after: "false",
				first: "files",
				mounts: 1,
			},
		);
	});
});

describe("TileHost unprompted pane overlay (upstream cc43287c9 VPe / vFe, ca67f2c9d tiles overlay)", () =>
{
	function OverlayChat()
	{
		const host = usePaneHost();
		return (
			<>
				<button
					type="button"
					onClick={() =>
					{
						host.openPane(
							"plan",
							{
								unprompted: true,
							},
						);
					}}
				>
					Auto open
				</button>
				<button
					type="button"
					onClick={() =>
					{
						host.openPane("plan");
					}}
				>
					User open
				</button>
				<div data-epitaxy-chat-column="" />
			</>
		);
	}

	/** The tile root measures 2424px and the lone chat's column `columnWidth`, as the live 2432px capture did. */
	function renderOverlayHost(columnWidth: number)
	{
		vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement)
		{
			const width = this.hasAttribute("data-tiles-viewport")
				? 2424
				: this.hasAttribute("data-epitaxy-chat-column")
					? columnWidth
					: 1200;
			return DOMRect.fromRect(
				{
					x: 0,
					y: 0,
					width,
					height: 800,
				},
			);
		});
		render(
			<TileHost sessionId="session-overlay" onExpandWithoutPane={vi.fn<() => void>()}>
				<OverlayChat />
			</TileHost>,
		);
	}

	function click(name: string)
	{
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name,
				},
			),
		);
	}

	function overlayState()
	{
		const chat = document.querySelector<HTMLElement>('[data-tile-slot="chat"]');
		const plan = document.querySelector<HTMLElement>('[data-tile-slot="plan"]');
		const row = document.querySelector<HTMLElement>("[data-wide-title-row]");
		return {
			overlay: chat?.getAttribute("data-pane-overlay") ?? null,
			rowOverlay: row?.getAttribute("data-pane-overlay") ?? null,
			rowShift: row?.style.getPropertyValue("--epitaxy-overlay-titlebar-shift"),
			chatVars: Object.fromEntries(
				Array.from(chat?.style ?? [])
					.filter((name) => name.startsWith("--epitaxy-overlay-"))
					.map((name) => [name, chat?.style.getPropertyValue(name)]),
			),
			chatShell: chat?.querySelector(".tiles-shell")?.className,
			chatShellReserve: chat
				?.querySelector<HTMLElement>(".tiles-shell")
				?.style.getPropertyValue("--tile-overlay-reserve"),
			planStyle: longhandStyle(plan),
			planShell: plan?.querySelector(".tiles-shell")?.className,
			planShellReserve: plan
				?.querySelector<HTMLElement>(".tiles-shell")
				?.style.getPropertyValue("--tile-overlay-reserve"),
			separators: screen.queryAllByRole("separator").length,
		};
	}

	function savedPlanFlex(): unknown
	{
		const saved = JSON.parse(localStorage.getItem("ccb.paneLayout.v1") ?? "{}") as Record<
			string,
			{
				root:
				{
					children: Array<
					{
						tileId?: string;
						flex: number;
					}>;
				};
			}
		>;
		return saved["session-overlay"]?.root.children.map((child) => [child.tileId, child.flex]);
	}

	it("draws an unprompted open over the lone chat with upstream's shift vars, then settles on a wheel", () =>
	{
		// Spare 2424 − 8 − 2058 = 358: a 356px pane, reserve 357, as the live capture measured.
		renderOverlayHost(2058);
		click("Auto open");
		const drawn = overlayState();
		act(() =>
		{
			fireEvent.wheel(document);
		});
		const settled = overlayState();

		expect(
			{
				drawn,
				settled:
				{
					overlay: settled.overlay,
					rowOverlay: settled.rowOverlay,
					rowShift: settled.rowShift,
					chatShell: settled.chatShell,
					planShell: settled.planShell,
					separators: settled.separators,
				},
				saved: savedPlanFlex(),
			},
		).toStrictEqual(
			{
				drawn:
				{
					overlay: "",
					rowOverlay: "",
					rowShift: "-357px",
					chatVars:
					{
						"--epitaxy-overlay-column-shift": "-178.5px",
						"--epitaxy-overlay-titlebar-shift": "-357px",
					},
					chatShell:
						"tiles-shell absolute inset-y-0 w-full min-w-[320px] bg-[var(--tile-shell-ground)] tiles-under-overlay",
					chatShellReserve: "357px",
					planStyle:
						"flex-grow: 0.666942; flex-shrink: 1; flex-basis: 0px; min-width: 280px; min-height: 100px; position: absolute; top: 0px; bottom: 0px; inset-inline-end: 0px; width: 356px; z-index: 2;",
					planShell: "tiles-shell h-full tiles-overlay-shell",
					planShellReserve: "357px",
					separators: 0,
				},
				settled:
				{
					overlay: null,
					rowOverlay: null,
					rowShift: "",
					chatShell: "tiles-shell absolute inset-y-0 w-full min-w-[320px] bg-[var(--tile-shell-ground)]",
					planShell: "tiles-shell h-full",
					separators: 1,
				},
				saved: [
					["chat", 2],
					["plan", (2 * 356) / (2423 - 356)],
				],
			},
		);
	});

	it.each([
		[
			"a key press",
			() =>
				fireEvent.keyDown(
					document,
					{
						key: "a",
					},
				),
		],
		["a pointer press", () => fireEvent.pointerDown(document)],
	])("settles on %s", (_label, settle) =>
	{
		renderOverlayHost(2058);
		click("Auto open");
		const before = overlayState().overlay;
		act(() =>
		{
			settle();
		});

		expect(
			{
				before,
				after: overlayState().overlay,
			},
		).toStrictEqual(
			{
				before: "",
				after: null,
			},
		);
	});

	it.each([
		["no room beside the chat column", 2200, "Auto open"],
		["a user-initiated open", 2058, "User open"],
	])("splits at once for %s", (_label, columnWidth, button) =>
	{
		renderOverlayHost(columnWidth);
		click(button);
		const state = overlayState();

		expect(
			{
				overlay: state.overlay,
				planShell: state.planShell,
				separators: state.separators,
			},
		).toStrictEqual(
			{
				overlay: null,
				planShell: "tiles-shell h-full",
				separators: 1,
			},
		);
	});
});

describe("TileHost wide title row (upstream shared-20 pv7 / xk Fp, cc43287c9 tFe z3)", () =>
{
	const chatTile =
	{
		kind: "tile",
		tileId: "chat",
		flex: 1,
	};
	const planTile =
	{
		kind: "tile",
		tileId: "plan",
		flex: 1,
	};
	const filesTile =
	{
		kind: "tile",
		tileId: "files",
		flex: 1,
	};

	function seed(children: unknown[])
	{
		localStorage.setItem(
			"ccb.paneLayout.v1",
			JSON.stringify(
				{
					"session-wide":
					{
						root:
						{
							kind: "stack",
							direction: "row",
							flex: 1,
							children,
						},
						expanded: null,
						focused: "chat",
					},
				},
			),
		);
	}

	function registerFiles()
	{
		return registerPane(
			"files",
			{
				title: "Files",
				render: () => <p>Files body</p>,
			},
		);
	}

	function LiftedChat({onDrop}: {onDrop: (files: readonly File[]) => void})
	{
		return (
			<ChatFileDropZone onDrop={onDrop} disabled={false} className="flex flex-col">
				<div data-testid="sticky-header">
					<LiftedHeader>
						<h2>Session title</h2>
					</LiftedHeader>
				</div>
				<ChatContent />
			</ChatFileDropZone>
		);
	}

	function renderWide(variant: "tall" | "short" | null, onDrop = vi.fn<(files: readonly File[]) => void>())
	{
		render(
			<TileHost sessionId="session-wide" wideTitleRow={variant}>
				<LiftedChat onDrop={onDrop} />
			</TileHost>,
		);
		return onDrop;
	}

	function shellPaddingTop(tileId: string): string | undefined
	{
		return document.querySelector<HTMLElement>(`[data-tile-slot=${tileId}] > .tiles-shell`)?.style.paddingTop;
	}

	function wideState()
	{
		const title = screen.getByRole(
			"heading",
			{
				name: "Session title",
			},
		);
		const row = document.querySelector("[data-wide-title-row]");
		return {
			under:
				document.querySelector("[data-under-wide-title-row]")?.getAttribute("data-under-wide-title-row") ??
				null,
			inRow: row?.contains(title) ?? false,
			spacer:
				screen.getByTestId("sticky-header").querySelector<HTMLElement>(":scope > [data-wide-title-row-spacer]")
					?.style.height ?? null,
			chat: shellPaddingTop("chat"),
			plan: shellPaddingTop("plan"),
			files: shellPaddingTop("files"),
		};
	}

	it("lifts the header into a row over every top tile, pads the top pane and leaves a spacer in the chat", () =>
	{
		renderWide("tall");
		openTestPane();

		expect(
			{
				...wideState(),
				rowClass: document.querySelector<HTMLElement>("[data-wide-title-row]")?.className,
				rowZ: document.querySelector<HTMLElement>("[data-wide-title-row]")?.style.zIndex,
			},
		).toStrictEqual(
			{
				under: "tall",
				inRow: true,
				spacer: "var(--wide-title-row-h)",
				chat: "0px",
				plan: "var(--wide-title-row-h)",
				files: undefined,
				rowClass: "@container/lifted-start-row absolute inset-x-0 top-0 px-2",
				rowZ: "2",
			},
		);

		// Upstream cc43287c9: the titlebar leaves with the hidden chat tile, so it never paints over the in-flow expanded pane.
		const rowState = () =>
		{
			const row = document.querySelector<HTMLElement>("[data-wide-title-row]");
			return {
				visibility: row?.style.visibility,
				inert: row?.hasAttribute("inert"),
			};
		};
		const toggle = (name: "Expand" | "Show session") =>
		{
			fireEvent.click(
				within(
					screen.getByRole(
						"region",
						{
							name: "Test pane",
						},
					),
				).getByRole(
					"button",
					{
						name,
					},
				),
			);
			return rowState();
		};
		expect(
			{
				expanded: toggle("Expand"),
				collapsed: toggle("Show session"),
			},
		).toStrictEqual(
			{
				expanded:
				{
					visibility: "hidden",
					inert: true,
				},
				collapsed:
				{
					visibility: "",
					inert: false,
				},
			},
		);
	});

	it("pads only the top pane of a column beside the chat", () =>
	{
		const unregisterFiles = registerFiles();
		seed([
			chatTile,
			{
				kind: "stack",
				direction: "column",
				flex: 1,
				children: [filesTile, planTile],
			},
		]);
		renderWide("short");

		expect(wideState()).toStrictEqual(
			{
				under: "short",
				inRow: true,
				spacer: "var(--wide-title-row-h)",
				chat: "0px",
				plan: "",
				files: "var(--wide-title-row-h)",
			},
		);
		unregisterFiles();
	});

	it("lifts the header without a chat spacer when a pane sits above the chat", () =>
	{
		const unregisterFiles = registerFiles();
		seed([
			{
				kind: "stack",
				direction: "column",
				flex: 1,
				children: [planTile, chatTile],
			},
			filesTile,
		]);
		renderWide("tall");

		expect(
			{
				...wideState(),
				// The row above the pane already clears the Show sidebar button.
				paneClearsToggle: document
					.querySelector("[data-tile-slot=plan] [data-pane-corner-row]")
					?.classList.contains(TITLE_START_CLASS),
			},
		).toStrictEqual(
			{
				paneClearsToggle: false,
				under: "tall",
				inRow: true,
				spacer: null,
				chat: "0px",
				plan: "var(--wide-title-row-h)",
				files: "var(--wide-title-row-h)",
			},
		);
		unregisterFiles();
	});

	it("renders the row but lifts nothing until a header mounts in the chat", () =>
	{
		render(
			<TileHost sessionId="session-wide" wideTitleRow="tall">
				<ChatContent />
			</TileHost>,
		);
		openTestPane();

		expect(
			{
				row: document.querySelectorAll("[data-wide-title-row]").length,
				under: document.querySelector("[data-under-wide-title-row]"),
				plan: shellPaddingTop("plan"),
			},
		).toStrictEqual(
			{
				row: 1,
				under: null,
				plan: "",
			},
		);
	});

	it("keeps the header in the chat with no row, attribute, spacer or padding while switched off", () =>
	{
		renderWide(null);
		openTestPane();

		expect(
			{
				...wideState(),
				row: document.querySelectorAll("[data-wide-title-row]").length,
				inHeader: screen.getByTestId("sticky-header").contains(
					screen.getByRole(
						"heading",
						{
							name: "Session title",
						},
					),
				),
			},
		).toStrictEqual(
			{
				under: null,
				inRow: false,
				spacer: null,
				chat: "0px",
				plan: "",
				files: undefined,
				row: 0,
				inHeader: true,
			},
		);
	});

	it("refuses a file drop on the lifted header so it never reaches the chat's drop zone", () =>
	{
		const onDrop = renderWide("tall");
		const title = screen.getByRole(
			"heading",
			{
				name: "Session title",
			},
		);
		const dataTransfer =
		{
			types: ["Files"],
			files: [new File(["x"], "a.txt")],
			items: [],
			dropEffect: "copy",
		};

		const notPrevented = fireEvent.drop(
			title,
			{
				dataTransfer,
			},
		);

		expect(
			{
				notPrevented,
				dropEffect: dataTransfer.dropEffect,
				calls: onDrop.mock.calls.length,
			},
		).toStrictEqual(
			{
				notPrevented: false,
				dropEffect: "none",
				calls: 0,
			},
		);
	});

	it("sizes the row, insets the vertical hairlines and shortens short-variant pane headers in upstream's CSS", () =>
	{
		// The formatter wraps long calc() arguments, so whitespace inside parentheses is dropped too.
		const styles = readFileSync("src/styles/globals.css", "utf8")
			.replaceAll(/\s+/g, " ")
			.replaceAll("( ", "(")
			.replaceAll(" )", ")");
		const scope = "[data-under-wide-title-row]";
		const divider = `${scope} [data-tile-divider][aria-orientation="vertical"]:not([data-starts-at-divider])`;
		expect(
			[
				`${scope} { --wide-title-row-h: calc(var(--cds-h-control) + 2 * var(--cds-toolbar-pad-block, 0.5rem) + var(--cds-toolbar-strip, 0px)); }`,
				`[data-under-wide-title-row="short"] [data-pane-corner-row] > [role="toolbar"] { --cds-toolbar-pad-block: calc(0.25rem * var(--cds-rem-scale, 1)); --cds-panel-header-pad-block: calc(0.25rem * var(--cds-rem-scale, 1)); }`,
				`${divider} { background: linear-gradient(var(--color-seam), var(--color-seam)) 0 var(--wide-title-row-h) / 100% calc(100% - var(--wide-title-row-h)) no-repeat; }`,
				`${divider}::before, ${divider} [data-tile-divider-line], ${divider} [data-tile-divider-focus] { inset-block-start: var(--wide-title-row-h) !important; }`,
			].filter((rule) => !styles.includes(rule)),
		).toStrictEqual([]);
	});

	it("marks the root divider between the chat and a pane as a vertical hairline the inset rules reach", () =>
	{
		renderWide("tall");
		openTestPane();

		const divider = screen.getByRole("separator");
		expect(
			{
				orientation: divider.getAttribute("aria-orientation"),
				startsAtDivider: divider.hasAttribute("data-starts-at-divider"),
				underRow: divider.closest("[data-under-wide-title-row]") !== null,
				line: divider.querySelectorAll("[data-tile-divider-line]").length,
			},
		).toStrictEqual(
			{
				orientation: "vertical",
				startsAtDivider: false,
				underRow: true,
				line: 1,
			},
		);
	});

	it("starts the chat's drop badge below the row while the chat is on the top edge", () =>
	{
		renderWide("tall");
		fireEvent.dragEnter(
			prompt(),
			{
				dataTransfer:
				{
					types: ["Files"],
				},
			},
		);

		expect(
			document
				.querySelector(".dframe-drop-overlay-badge")
				?.classList.contains("top-[var(--wide-title-row-h,0px)]"),
		).toBe(true);
	});
});
