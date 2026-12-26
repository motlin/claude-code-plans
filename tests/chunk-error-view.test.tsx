// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {Menu as BaseMenu} from "@base-ui/react/menu";
import type {ReactNode} from "react";

import {ChunkErrorRegion, type ChunkErrorShown, ChunkErrorView} from "../src/components/chunk-error-view";
import {ChunkErrorEntryContext} from "../src/components/chunk-error-entry-context";
import {ChunkFailureToast} from "../src/components/chunk-failure-toast";
import {deferredPane} from "../src/components/panes/deferred-pane";
import {usePaneHost} from "../src/components/panes/pane-host-context";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {ToastContext, type ToastOptions} from "../src/components/toast-context";
import {cdsButtonRootClass, type CdsButtonSize} from "../src/components/ui/cds-button";
import {resetChunkErrorNotices} from "../src/lib/chunk-error-notices";
import {CHUNK_ERROR_COPY, chunkErrorState, type ChunkErrorState} from "../src/lib/chunk-error-state";
import {browserStaleChunkDeps, STALE_CHUNK_RELOAD_KEY} from "../src/lib/stale-chunk-reload";
import {installLocalStorage} from "./fake-storage";

const STALE = "Failed to fetch dynamically imported module: https://example.com/assets/links.js";

const loader =
{
	error: new Error(STALE) as Error | null,
	loads: 0,
};

function LoadedBody()
{
	return <p>Loaded body</p>;
}

function Crashes(): never
{
	throw new Error("Example render failure");
}

const DeferredExample = deferredPane("Links", async () =>
{
	loader.loads++;
	await Promise.resolve();
	if (loader.error !== null) throw loader.error;
	return LoadedBody;
});

const DeferredCrash = deferredPane("Links", async () => Promise.resolve(Crashes));

function Opener()
{
	const host = usePaneHost();
	return (
		<button
			type="button"
			onClick={() =>
			{
				host.openPane("links");
			}}
		>
			Open links
		</button>
	);
}

let unregister: () => void = () =>
{
};

async function openPane(render_: () => React.ReactNode)
{
	unregister = registerPane(
		"links",
		{
			title: "Links",
			render: render_,
		},
	);
	render(
		<TileHost
			sessionId="session-alice"
			onExpandWithoutPane={() =>
			{
			}}
		>
			<Opener />
		</TileHost>,
	);
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: "Open links",
			},
		),
	);
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

/** The copy a view's control is described by. */
function describedCopy(root: Element): Element | null
{
	const id = root.querySelector("button")?.getAttribute("aria-describedby");
	return id === null || id === undefined ? null : root.ownerDocument.getElementById(id);
}

/** What the page's live announcer says, in order. */
function announced(): string[]
{
	return [...(document.getElementById("live-announcer")?.children ?? [])].map((message) => message.textContent);
}

function chunkError()
{
	const root = document.querySelector<HTMLElement>("[data-chunk-error]");
	if (root === null) return null;
	const copy = describedCopy(root);
	return {
		state: root.dataset["chunkError"],
		copy: copy?.textContent,
		role: copy?.getAttribute("role"),
		announced: announced(),
		button: root.querySelector("button")?.textContent,
		busy: root.querySelector("button")?.getAttribute("aria-busy") === "true",
	};
}

beforeEach(() =>
{
	vi.stubGlobal("sessionStorage", installLocalStorage());
	installLocalStorage();
	loader.error = new Error(STALE);
	loader.loads = 0;
	vi.spyOn(console, "error").mockImplementation(() => {});
	// Upstream announces a frame after the view shows; run that frame at once.
	vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) =>
	{
		frame(0);
		return 0;
	});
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
});

afterEach(() =>
{
	unregister();
	resetChunkErrorNotices();
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("chunkErrorState", () =>
{
	it("picks upstream's ErrorView state from connectivity, the reload guard and earlier retries", () =>
	{
		expect(
			{
				first: chunkErrorState(
					{
						online: true,
						reloadUsed: false,
						retried: false,
					},
				),
				retried: chunkErrorState(
					{
						online: true,
						reloadUsed: false,
						retried: true,
					},
				),
				reloaded: chunkErrorState(
					{
						online: true,
						reloadUsed: true,
						retried: true,
					},
				),
				offline: chunkErrorState(
					{
						online: false,
						reloadUsed: false,
						retried: true,
					},
				),
				offlineReloaded: chunkErrorState(
					{
						online: false,
						reloadUsed: true,
						retried: false,
					},
				),
			},
		).toStrictEqual(
			{
				first: "retry",
				retried: "updated",
				reloaded: "reload",
				offline: "waiting",
				offlineReloaded: "waiting-reload",
			},
		);
	});
});

describe("ChunkErrorView", () =>
{
	it("copies upstream's copy and control per state", () =>
	{
		const states: ChunkErrorState[] = ["retry", "waiting", "waiting-reload", "updated", "reload"];
		const onRetry = vi.fn<() => void>();
		const onReload = vi.fn<() => void>();
		const rendered = states.map((state) =>
		{
			const {unmount} = render(<ChunkErrorView state={state} onRetry={onRetry} onReload={onReload} />);
			const result = chunkError();
			fireEvent.click(screen.getByRole("button"));
			unmount();
			return result;
		});
		// Upstream's lazy `options.failed`, like the terminal's 'Couldn’t load the terminal.', replaces the unnamed copy.
		const failed = states.map((state) =>
		{
			const {unmount} = render(
				<ChunkErrorView
					state={state}
					failed="Couldn’t load the terminal."
					onRetry={onRetry}
					onReload={onReload}
				/>,
			);
			const result = chunkError();
			unmount();
			return {
				state,
				copy: result?.copy,
				button: result?.button,
			};
		});
		expect(
			{
				copy: CHUNK_ERROR_COPY,
				rendered,
				failed,
				retries: onRetry.mock.calls.length,
				reloads: onReload.mock.calls.length,
			},
		).toStrictEqual(
			{
				copy:
				{
					retry: "Couldn’t load this.",
					waiting: "You’re offline.",
					"waiting-reload": "You’re offline.",
					updated: "Claude was updated. Reload to continue.",
					reload: "Couldn’t load this.",
				},
				rendered: [
					{
						state: "retry",
						copy: "Couldn’t load this.",
						role: null,
						announced: ["Couldn’t load this. Retry"],
						button: "Retry",
						busy: false,
					},
					{
						state: "waiting",
						copy: "You’re offline.",
						role: null,
						announced: ["You’re offline. Retry"],
						button: "Retry",
						busy: false,
					},
					{
						state: "waiting-reload",
						copy: "You’re offline.",
						role: null,
						announced: ["You’re offline. Reload"],
						button: "Reload",
						busy: false,
					},
					{
						state: "updated",
						copy: "Claude was updated. Reload to continue.",
						role: null,
						announced: ["Claude was updated. Reload to continue. Reload"],
						button: "Reload",
						busy: false,
					},
					{
						state: "reload",
						copy: "Couldn’t load this.",
						role: null,
						announced: ["Couldn’t load this. Reload"],
						button: "Reload",
						busy: false,
					},
				],
				failed: [
					{
						state: "retry",
						copy: "Couldn’t load the terminal.",
						button: "Retry",
					},
					{
						state: "waiting",
						copy: "You’re offline.",
						button: "Retry",
					},
					{
						state: "waiting-reload",
						copy: "You’re offline.",
						button: "Reload",
					},
					{
						state: "updated",
						copy: "Claude was updated. Reload to continue.",
						button: "Reload",
					},
					{
						state: "reload",
						copy: "Couldn’t load the terminal.",
						button: "Reload",
					},
				],
				retries: 2,
				reloads: 3,
			},
		);
	});

	it("draws upstream's neutral Banner in the area form over a sized placeholder, compact without a size, and busy as the cds busy button", () =>
	{
		const noop = () =>
		{
		};
		const size =
		{
			width: 420,
			height: 500,
		};
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => size.width);
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => size.height);
		function snapshot()
		{
			const root = document.querySelector<HTMLElement>("[data-chunk-error]");
			const banner = root?.querySelector<HTMLElement>("[data-cds=Banner]");
			const copy = root && describedCopy(root);
			const buttons = [...(banner?.querySelectorAll("button") ?? [])];
			return {
				root: root?.className,
				state: root?.dataset["chunkError"],
				form: root?.dataset["chunkErrorForm"],
				children: [...(root?.children ?? [])].map((child) => (
				{
					className: child.className,
					ariaHidden: child.getAttribute("aria-hidden"),
					inert: child.hasAttribute("inert"),
					text: child.textContent,
				})),
				variant: banner?.dataset["bannerVariant"],
				copy: copy?.textContent,
				buttons: buttons.map((button) => (
				{
					text: button.textContent,
					describedByCopy: button.getAttribute("aria-describedby") === copy?.id && copy.id !== "",
					ariaBusy: button.getAttribute("aria-busy"),
					ariaDisabled: button.getAttribute("aria-disabled"),
					disabled: button.disabled,
				})),
			};
		}
		const view = (busy: boolean, placeholder?: React.ReactNode) => (
			<ChunkErrorView state="retry" busy={busy} placeholder={placeholder} onRetry={noop} onReload={noop} />
		);
		const {rerender, unmount} = render(view(false, <div>Loading links…</div>));
		const area = snapshot();
		rerender(view(true, <div>Loading links…</div>));
		const busy = snapshot().buttons;
		unmount();
		size.width = 0;
		size.height = 0;
		render(view(false, <div>Loading links…</div>));
		const compact = snapshot();
		cleanup();
		render(view(false));
		const bare = snapshot();
		const banner =
		{
			variant: "neutral",
			copy: "Couldn’t load this.",
			buttons: [
				{
					text: "Retry",
					describedByCopy: true,
					ariaBusy: null,
					ariaDisabled: null,
					disabled: false,
				},
			],
		};
		expect(
			{
				area,
				busy,
				compact,
				bare,
			},
		).toStrictEqual(
			{
				area:
				{
					root: "relative grid min-w-0",
					state: "retry",
					form: "area",
					children: [
						{
							className: "col-start-1 row-start-1 min-w-0 invisible",
							ariaHidden: "true",
							inert: true,
							text: "Loading links…",
						},
						{
							className: "absolute inset-x-0 top-0 min-w-0 p-md",
							ariaHidden: null,
							inert: false,
							text: "Couldn’t load this.Retry",
						},
					],
					...banner,
				},
				busy: [
					{
						text: "Retry",
						describedByCopy: true,
						ariaBusy: "true",
						ariaDisabled: "true",
						disabled: false,
					},
				],
				compact:
				{
					root: "min-w-0",
					state: "retry",
					form: "compact",
					children: [
						{
							className: "col-start-1 row-start-1 min-w-0 invisible h-0 overflow-hidden",
							ariaHidden: "true",
							inert: true,
							text: "Loading links…",
						},
						{
							className: "min-w-0",
							ariaHidden: null,
							inert: false,
							text: "Couldn’t load this.Retry",
						},
					],
					...banner,
				},
				bare:
				{
					root: "min-w-0",
					state: "retry",
					form: "compact",
					children: [
						{
							className: "min-w-0",
							ariaHidden: null,
							inert: false,
							text: "Couldn’t load this.Retry",
						},
					],
					...banner,
				},
			},
		);
	});
});

describe("ChunkErrorView row and control forms", () =>
{
	const noop = () =>
	{
	};
	const size =
	{
		width: 0,
		height: 0,
	};
	beforeEach(() =>
	{
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => size.width);
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => size.height);
	});

	/** The overlay's markup, with each cds Button reduced to its size, extra classes, label and text. */
	function overlay(root: Element | null = document.querySelector("[data-chunk-error]"))
	{
		function walk(element: Element): unknown
		{
			if (element.tagName === "BUTTON")
			{
				const size = element.getAttribute("data-step") === "1" ? "xxs" : element.getAttribute("data-size");
				const base = cdsButtonRootClass(
					"secondary",
					size === null ? "default" : (size as CdsButtonSize),
					element.hasAttribute("data-cds-icon-only"),
					undefined,
				);
				return {
					button: element.textContent,
					size,
					extra: element.className.startsWith(base)
						? element.className.slice(base.length).trim()
						: element.className,
					label: element.getAttribute("aria-label"),
					describedByCopy:
						root !== null && element.getAttribute("aria-describedby") === describedCopy(root)?.id,
					icon: element.querySelector("svg[data-cds=Icon]") !== null,
				};
			}
			if (element.getAttribute("data-cds") === "Banner")
				return {
					banner: element.className.endsWith(" w-full") ? "w-full" : "plain",
					copy: root === null ? undefined : describedCopy(root)?.textContent,
					button: walk(element.querySelector("button")!),
				};
			return {
				tag: element.tagName.toLowerCase(),
				className: element.className,
				...(element.getAttribute("role") === null
					? {}
					:
						{
							role: element.getAttribute("role"),
						}),
				...(element.getAttribute("title") === null
					? {}
					:
						{
							title: element.getAttribute("title"),
						}),
				...(element.children.length === 0
					?
						{
							text: element.textContent,
						}
					:
						{
							children: [...element.children].map(walk),
						}),
			};
		}
		if (root === null) return null;
		const children = [...root.children];
		return {
			form: root.getAttribute("data-chunk-error-form"),
			placeholder: children[0]?.className,
			overlay: children.length > 1 ? walk(children[1]!) : null,
		};
	}

	function at(width: number, height: number, state: ChunkErrorState = "retry")
	{
		size.width = width;
		size.height = height;
		const {unmount} = render(
			<ChunkErrorView state={state} placeholder={<div>Loading links…</div>} onRetry={noop} onReload={noop} />,
		);
		const result = overlay();
		unmount();
		return result;
	}

	it("draws upstream's row and control branches: an inline line, a full-width Banner, and a height-scaled or icon-only control", () =>
	{
		const placeholder = "col-start-1 row-start-1 min-w-0 invisible";
		const inlineCopy = (clamp: string) => (
		{
			tag: "span",
			className: "flex min-w-0 items-center gap-x-xs flex-1",
			children: [
				{
					tag: "span",
					className: `min-w-0 text-start text-body @max-md:text-footnote text-muted-as-secondary ${clamp}`,
					title: "Couldn’t load this.",
					children: [
						{
							tag: "bdi",
							className: "",
							text: "Couldn’t load this.",
						},
					],
				},
			],
		});
		const controlCopy = (text: string) => (
		{
			tag: "span",
			className: "sr-only",
			children: [
				{
					tag: "bdi",
					className: "",
					text,
				},
			],
		});
		expect(
			{
				shortRow: at(300, 28),
				row: at(300, 40),
				tallRow: at(400, 60),
				control: at(120, 24),
				smallControl: at(40, 20, "updated"),
			},
		).toStrictEqual(
			{
				shortRow:
				{
					form: "row",
					placeholder,
					overlay:
					{
						tag: "div",
						className: "absolute inset-0 flex min-w-0 items-center",
						children: [
							{
								tag: "span",
								className: "flex w-full min-w-0 items-center gap-x-xs @container px-sm",
								children: [
									inlineCopy("truncate"),
									{
										button: "Retry",
										size: "xs",
										extra: "shrink-0",
										label: null,
										describedByCopy: true,
										icon: false,
									},
								],
							},
						],
					},
				},
				row:
				{
					form: "row",
					placeholder,
					overlay:
					{
						tag: "div",
						className: "absolute inset-0 flex min-w-0 items-center",
						children: [
							{
								tag: "span",
								className: "flex w-full min-w-0 items-center gap-x-xs @container px-sm",
								children: [
									inlineCopy("line-clamp-2 break-words"),
									{
										button: "Retry",
										size: "sm",
										extra: "shrink-0",
										label: null,
										describedByCopy: true,
										icon: false,
									},
								],
							},
						],
					},
				},
				tallRow:
				{
					form: "row",
					placeholder,
					overlay:
					{
						tag: "div",
						className: "absolute inset-0 flex min-w-0 items-center",
						children: [
							{
								banner: "w-full",
								copy: "Couldn’t load this.",
								button:
								{
									button: "Retry",
									size: "sm",
									extra: "shrink-0",
									label: null,
									describedByCopy: true,
									icon: false,
								},
							},
						],
					},
				},
				control:
				{
					form: "control",
					placeholder,
					overlay:
					{
						tag: "div",
						className: "absolute inset-0 flex min-w-0 items-center justify-end",
						children: [
							{
								button: "Retry",
								size: "xs",
								extra: "h-full w-full min-w-0",
								label: null,
								describedByCopy: true,
								icon: false,
							},
							controlCopy("Couldn’t load this."),
						],
					},
				},
				smallControl:
				{
					form: "control",
					placeholder,
					overlay:
					{
						tag: "div",
						className: "absolute inset-0 flex min-w-0 items-center justify-end",
						children: [
							{
								button: "",
								size: "xxs",
								extra: "h-full w-full min-w-0",
								label: "Reload",
								describedByCopy: true,
								icon: true,
							},
							controlCopy("Claude was updated. Reload to continue."),
						],
					},
				},
			},
		);
	});

	it("groups views of a failed file per region and layer: the first visible view speaks, marks keep the rest quiet, and quiet controls draw a warning mark", () =>
	{
		const file = "https://example.com/assets/links.js";
		const view = (key: string) => (
			<div key={key} data-view={key}>
				<ChunkErrorView
					state="retry"
					file={file}
					placeholder={<div>Loading links…</div>}
					onRetry={noop}
					onReload={noop}
				/>
			</div>
		);
		function standing(key: string)
		{
			const root = document.querySelector(`[data-view=${key}] [data-chunk-error]`)!;
			return {
				copy: root.querySelector("bdi, .sr-only")?.textContent ?? null,
				live:
					document.querySelector(
						`#live-announcer [data-announce-key="${root.querySelector("button")?.getAttribute("aria-describedby")}"]`,
					) !== null,
				mark: [...root.children].some(
					(child) => child.className === "absolute inset-0 flex items-center justify-center",
				),
			};
		}
		function scene(build: (views: readonly ReactNode[]) => ReactNode, keys: readonly string[], controlKey?: string)
		{
			size.width = 300;
			size.height = 40;
			const {rerender, unmount} = render(build(keys.map(view)));
			if (controlKey !== undefined)
			{
				size.width = 120;
				size.height = 24;
				rerender(build([...keys, controlKey].map(view)));
			}
			const result = Object.fromEntries(
				[...keys, ...(controlKey === undefined ? [] : [controlKey])].map((key) => [key, standing(key)]),
			);
			unmount();
			return result;
		}
		const speaking =
		{
			copy: "Couldn’t load this.",
			live: true,
			mark: false,
		};
		const quiet =
		{
			copy: null,
			live: false,
			mark: false,
		};
		expect(
			{
				plain: scene((views) => <>{views}</>, ["first", "second"]),
				unmarked: scene(
					(views) => <ChunkErrorRegion marks={false}>{views}</ChunkErrorRegion>,
					["first", "second"],
				),
				marked: scene((views) => <ChunkErrorRegion>{views}</ChunkErrorRegion>, ["first", "second"], "control"),
				layered: scene(
					([page, portal]) => (
						<ChunkErrorRegion marks={false}>
							{page}
							<div data-cds-portal="">{portal}</div>
						</ChunkErrorRegion>
					),
					["page", "portal"],
				),
			},
		).toStrictEqual(
			{
				plain:
				{
					first: speaking,
					second: speaking,
				},
				unmarked:
				{
					first: speaking,
					second: quiet,
				},
				marked:
				{
					first: speaking,
					second:
					{
						...speaking,
						live: false,
					},
					control:
					{
						...quiet,
						mark: true,
					},
				},
				layered:
				{
					page: speaking,
					portal: speaking,
				},
			},
		);
	});

	it("hands control-sized copy to the page's one persistent chunk-failure toast, which retries every view and stays closed for a known file", () =>
	{
		const raised: unknown[] = [];
		const aborted: string[] = [];
		let latest: ToastOptions | undefined;
		const toast = (options: ToastOptions) =>
		{
			latest = options;
			raised.push(
				{
					message: options.message,
					kind: options.kind,
					durationMs: options.durationMs,
					uniqueKey: options.uniqueKey,
					action: options.action?.label,
				},
			);
			options.signal?.addEventListener("abort", () =>
			{
				aborted.push(options.message);
			});
		};
		const retried: string[] = [];
		size.width = 120;
		size.height = 24;
		const control = (key: string, failed?: string) => (
			<ChunkErrorView
				key={key}
				state="retry"
				failed={failed}
				file={`https://example.com/assets/${key}.js`}
				placeholder={<div>Loading…</div>}
				onRetry={() =>
				{
					retried.push(key);
				}}
				onReload={noop}
			/>
		);
		const page = (...views: ReactNode[]) => (
			<ToastContext value={toast}>
				<ChunkFailureToast />
				{views}
			</ToastContext>
		);
		const {rerender, unmount} = render(page(control("terminal", "Couldn’t load the terminal.")));
		const soleCopy = document.querySelector(".sr-only");
		const sole =
		{
			role: soleCopy?.getAttribute("role") ?? null,
			text: soleCopy?.textContent,
		};
		rerender(page(control("terminal", "Couldn’t load the terminal."), control("links")));
		act(() =>
		{
			latest?.action?.onAction();
		});
		act(() =>
		{
			latest?.onClose?.();
		});
		const afterClose = raised.length;
		rerender(page(control("terminal", "Couldn’t load the terminal.")));
		const closedForKnown = raised.length === afterClose;
		rerender(page(control("terminal", "Couldn’t load the terminal."), control("diff")));
		unmount();
		expect(
			{
				sole,
				raised,
				retried,
				closedForKnown,
				aborted,
			},
		).toStrictEqual(
			{
				sole:
				{
					role: null,
					text: "Couldn’t load the terminal.",
				},
				raised: [
					{
						message: "Couldn’t load the terminal.",
						kind: "success",
						durationMs: null,
						uniqueKey: "chunk-failure",
						action: "Retry",
					},
					{
						message: "Couldn’t load part of this page.",
						kind: "success",
						durationMs: null,
						uniqueKey: "chunk-failure",
						action: "Retry",
					},
					{
						message: "Couldn’t load part of this page.",
						kind: "success",
						durationMs: null,
						uniqueKey: "chunk-failure",
						action: "Retry",
					},
				],
				retried: ["terminal", "links"],
				closedForKnown: true,
				aborted: [
					"Couldn’t load the terminal.",
					"Couldn’t load part of this page.",
					"Couldn’t load part of this page.",
				],
			},
		);
	});

	it("draws the within=menu row with a Retry menu item that keeps the menu open, folding the placeholder when it fills the menu", () =>
	{
		size.width = 300;
		size.height = 28;
		const retry = vi.fn<() => void>();
		render(
			<BaseMenu.Root open>
				<BaseMenu.Portal>
					<BaseMenu.Positioner>
						<BaseMenu.Popup>
							<ChunkErrorView
								state="retry"
								within="menu"
								placeholder={<div>Loading items…</div>}
								onRetry={retry}
								onReload={noop}
							/>
						</BaseMenu.Popup>
					</BaseMenu.Positioner>
				</BaseMenu.Portal>
			</BaseMenu.Root>,
		);
		const root = document.querySelector("[data-chunk-error]")!;
		const item = screen.getByRole(
			"menuitem",
			{
				name: "Retry",
			},
		);
		fireEvent.click(item);
		expect(
			{
				children: [...root.children].map((child) => child.className),
				row: root.querySelector(":scope > div > div")?.className,
				copy: item.getAttribute("aria-describedby") === describedCopy(root)?.id,
				text: describedCopy(root)?.textContent,
				announced: announced(),
				retries: retry.mock.calls.length,
				open: screen.queryByRole("menu") !== null,
			},
		).toStrictEqual(
			{
				children: [
					"col-start-1 row-start-1 flex w-0 min-w-full self-start py-1",
					"col-start-1 row-start-1 min-w-0 invisible h-0 overflow-hidden",
				],
				row: "flex min-h-control w-full min-w-0 flex-wrap items-center gap-x-xs px-2.5",
				copy: true,
				text: "Couldn’t load this.",
				announced: ["Couldn’t load this. Retry"],
				retries: 1,
				open: true,
			},
		);
	});

	it("measures upstream's remaining inputs: bordered boxes, placeholder margins, transcripts, a zero-width first layout, and the line, announce, entry and onShown props", () =>
	{
		const view = (props: Partial<Parameters<typeof ChunkErrorView>[0]> = {}) => (
			<ChunkErrorView
				state="retry"
				placeholder={<div>Loading links…</div>}
				onRetry={noop}
				onReload={noop}
				{...props}
			/>
		);
		function scene(width: number, height: number, node: ReactNode)
		{
			size.width = width;
			size.height = height;
			const {unmount} = render(node);
			const root = document.querySelector<HTMLElement>("[data-chunk-error]")!;
			const copy = describedCopy(root);
			const result =
			{
				form: root.getAttribute("data-chunk-error-form"),
				line: root.querySelector(":scope > div:not([inert]) > span")?.className ?? null,
				overlay: root.querySelector(":scope > div:not([inert])")?.className ?? null,
				copy: copy?.textContent ?? null,
				role: copy?.getAttribute("role") ?? null,
				announced: announced(),
			};
			unmount();
			return result;
		}
		const margins = (() =>
		{
			size.width = 300;
			size.height = 52;
			const {unmount} = render(
				view(
					{
						placeholder: (
							<div
								style={
								{
									marginTop: 8,
									marginBottom: 4,
								}}
							>
								Loading links…
							</div>
						),
					},
				),
			);
			const root = document.querySelector<HTMLElement>("[data-chunk-error]")!;
			const result =
			{
				form: root.getAttribute("data-chunk-error-form"),
				root: root.getAttribute("style"),
				kept: root.querySelector("[inert]")?.getAttribute("style"),
				overlay: root.querySelector(":scope > div:not([inert])")?.className,
			};
			unmount();
			return result;
		})();
		const shown = vi.fn<(shown: ChunkErrorShown) => void>();
		scene(
			300,
			40,
			view(
				{
					onShown: shown,
				},
			),
		);
		const observers: (() => void)[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class
			{
				constructor(callback: () => void)
				{
					observers.push(callback);
				}

				observe()
				{
				}

				disconnect()
				{
				}
			},
		);
		size.width = 0;
		size.height = 0;
		const {unmount} = render(view());
		const hiddenForm = document.querySelector("[data-chunk-error]")?.getAttribute("data-chunk-error-form");
		size.width = 120;
		size.height = 40;
		act(() =>
		{
			for (const observer of observers) observer();
		});
		const narrowForm = document.querySelector("[data-chunk-error]")?.getAttribute("data-chunk-error-form");
		size.width = 300;
		act(() =>
		{
			for (const observer of observers) observer();
		});
		const wideForm = document.querySelector("[data-chunk-error]")?.getAttribute("data-chunk-error-form");
		unmount();
		vi.unstubAllGlobals();
		const handle = {};
		expect(
			{
				boxed: scene(
					400,
					60,
					<div
						style={
						{
							border: "1px solid black",
						}}
					>
						{view()}
					</div>,
				),
				transparentBorder: scene(
					400,
					60,
					<div
						style={
						{
							border: "1px solid rgba(0, 0, 0, 0)",
						}}
					>
						{view()}
					</div>,
				).form,
				margins,
				transcript: scene(300, 40, <div role="feed">{view()}</div>),
				line: scene(
					300,
					40,
					view(
						{
							line: "Couldn’t load the links.",
						},
					),
				).copy,
				lineUnderFailed: scene(
					300,
					40,
					view(
						{
							line: "Couldn’t load the links.",
							failed: "Couldn’t load the terminal.",
						},
					),
				).copy,
				quiet: scene(
					300,
					40,
					view(
						{
							announce: false,
						},
					),
				).announced,
				entry: scene(
					300,
					28,
					<ChunkErrorEntryContext value={handle}>
						{view(
							{
								entry: handle,
							},
						)}
					</ChunkErrorEntryContext>,
				).line,
				shown: shown.mock.calls,
				zeroWidth: [hiddenForm, narrowForm, wideForm],
			},
		).toStrictEqual(
			{
				boxed:
				{
					form: "row",
					// The copy (as tall as the 60px box here) outgrows it, so the in-flow line wraps.
					line: "flex w-full min-w-0 items-center gap-x-xs @container flex-wrap content-center gap-y-1 py-xs self-stretch ps-md pe-sm",
					overlay: "col-start-1 row-start-1 flex w-0 min-w-full items-center",
					copy: "Couldn’t load this.",
					role: null,
					announced: ["Couldn’t load this. Retry"],
				},
				transparentBorder: "row",
				margins:
				{
					form: "row",
					root: "margin-top: 8px; margin-bottom: 4px;",
					kept: "margin-top: -8px; margin-bottom: -4px;",
					overlay: "col-start-1 row-start-1 flex w-0 min-w-full items-center",
				},
				transcript:
				{
					form: "row",
					line: "flex w-full min-w-0 items-center gap-x-xs @container px-sm",
					overlay: "absolute inset-0 flex min-w-0 items-center",
					copy: "Couldn’t load this.",
					role: "status",
					announced: [],
				},
				line: "Couldn’t load the links.",
				lineUnderFailed: "Couldn’t load the terminal.",
				quiet: [],
				entry: "flex w-full min-w-0 items-center gap-x-xs @container",
				shown: [
					[
						{
							form: "row",
							region: false,
							role: "speak",
							outOfSight: false,
						},
					],
				],
				zeroWidth: ["compact", "compact", "row"],
			},
		);
	});

	it("announces again once a busy view settles", () =>
	{
		size.width = 300;
		size.height = 40;
		const view = (busy: boolean) => (
			<ChunkErrorView
				state="retry"
				busy={busy}
				placeholder={<div>Loading links…</div>}
				onRetry={noop}
				onReload={noop}
			/>
		);
		const {rerender, unmount} = render(view(false));
		const first = announced();
		rerender(view(true));
		const busy = announced();
		rerender(view(false));
		const settled = announced();
		unmount();
		expect(
			{
				first,
				busy,
				settled,
				unmounted: announced(),
			},
		).toStrictEqual(
			{
				first: ["Couldn’t load this. Retry"],
				busy: [],
				settled: ["Couldn’t load this. Retry"],
				unmounted: [],
			},
		);
	});

	it("falls back from a tall row's Banner to an inline card when the Banner overflows its box", () =>
	{
		size.width = 400;
		size.height = 60;
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement)
		{
			return this.getAttribute("data-cds") === "Banner" ? 80 : size.height;
		});
		render(<ChunkErrorView state="retry" placeholder={<div>Loading links…</div>} onRetry={noop} onReload={noop} />);
		expect(overlay()?.overlay).toStrictEqual(
			{
				tag: "div",
				className: "absolute inset-0 flex min-w-0 items-center",
				children: [
					{
						tag: "span",
						className:
							"flex w-full min-w-0 items-center gap-x-xs @container self-stretch ps-md pe-sm rounded-card bg-surface-1 shadow-card-ring",
						children: [
							{
								tag: "span",
								className: "flex min-w-0 items-center gap-x-xs flex-1",
								children: [
									{
										tag: "span",
										className: "flex shrink-0 text-secondary @max-[19rem]:hidden",
										children: [
											expect.objectContaining(
												{
													tag: "svg",
												},
											),
										],
									},
									{
										tag: "span",
										className:
											"min-w-0 text-start text-body @max-md:text-footnote text-primary line-clamp-2 break-words",
										title: "Couldn’t load this.",
										children: [
											{
												tag: "bdi",
												className: "",
												text: "Couldn’t load this.",
											},
										],
									},
								],
							},
							{
								button: "Retry",
								size: "sm",
								extra: "shrink-0",
								label: null,
								describedByCopy: true,
								icon: false,
							},
						],
					},
				],
			},
		);
	});
});

describe("deferred pane chunk failures", () =>
{
	it("shows Retry first, Claude was updated after a failed retry, and reloads on Reload", async () =>
	{
		const reload = vi.spyOn(browserStaleChunkDeps, "reload").mockImplementation(() => {});
		await openPane(() => <DeferredExample resetKey="session-alice" props={{}} />);
		const first = chunkError();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Retry",
				},
			),
		);
		await screen.findByText("Claude was updated. Reload to continue.");
		const second = chunkError();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Reload",
				},
			),
		);
		expect(
			{
				first,
				second,
				busy: chunkError()?.busy,
				reloads: reload.mock.calls.length,
				loads: loader.loads,
			},
		).toStrictEqual(
			{
				first:
				{
					state: "retry",
					copy: "Couldn’t load this.",
					role: null,
					announced: ["Couldn’t load this. Retry"],
					button: "Retry",
					busy: false,
				},
				second:
				{
					state: "updated",
					copy: "Claude was updated. Reload to continue.",
					role: null,
					announced: ["Claude was updated. Reload to continue. Reload"],
					button: "Reload",
					busy: false,
				},
				busy: true,
				reloads: 1,
				loads: 2,
			},
		);
	});

	it("shows You’re offline when the browser is offline and Reload the page once the reload guard fired", async () =>
	{
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		await openPane(() => <DeferredExample resetKey="session-alice" props={{}} />);
		const offline = chunkError();
		cleanup();
		unregister();
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
		sessionStorage.setItem(STALE_CHUNK_RELOAD_KEY, String(Date.now()));
		await openPane(() => <DeferredExample resetKey="session-alice" props={{}} />);
		expect(
			{
				offline,
				reload: chunkError(),
			},
		).toStrictEqual(
			{
				offline:
				{
					state: "waiting",
					copy: "You’re offline.",
					role: null,
					announced: ["You’re offline. Retry"],
					button: "Retry",
					busy: false,
				},
				reload:
				{
					state: "reload",
					copy: "Couldn’t load this.",
					role: null,
					announced: ["Couldn’t load this. Reload"],
					button: "Reload",
					busy: false,
				},
			},
		);
	});

	it("leaves non-chunk failures to the pane crash boundary", async () =>
	{
		await openPane(() => <DeferredCrash resetKey="session-alice" props={{}} />);
		expect(
			{
				chunk: chunkError(),
				crash: document.querySelector("[data-side-pane-crash] [role=alert] p")?.textContent,
			},
		).toStrictEqual(
			{
				chunk: null,
				crash: "Something went wrong",
			},
		);
	});
});
