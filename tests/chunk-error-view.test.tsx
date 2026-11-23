// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {ChunkErrorView} from "../src/components/chunk-error-view";
import {deferredPane} from "../src/components/panes/deferred-pane";
import {usePaneHost} from "../src/components/panes/pane-host-context";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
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

function chunkError()
{
	const root = document.querySelector<HTMLElement>("[data-chunk-error]");
	if (root === null) return null;
	const copy = root.querySelector("[data-cds=Banner] [role=status]");
	return {
		state: root.dataset["chunkError"],
		copy: copy?.textContent,
		role: copy?.getAttribute("role"),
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
						role: "status",
						button: "Retry",
						busy: false,
					},
					{
						state: "waiting",
						copy: "You’re offline.",
						role: "status",
						button: "Retry",
						busy: false,
					},
					{
						state: "waiting-reload",
						copy: "You’re offline.",
						role: "status",
						button: "Reload",
						busy: false,
					},
					{
						state: "updated",
						copy: "Claude was updated. Reload to continue.",
						role: "status",
						button: "Reload",
						busy: false,
					},
					{
						state: "reload",
						copy: "Couldn’t load this.",
						role: "status",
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
			const copy = banner?.querySelector("[role=status]");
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
		const {rerender, unmount} = render(view(false, <p>Loading links…</p>));
		const area = snapshot();
		rerender(view(true, <p>Loading links…</p>));
		const busy = snapshot().buttons;
		unmount();
		size.width = 0;
		size.height = 0;
		render(view(false, <p>Loading links…</p>));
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
					role: "status",
					button: "Retry",
					busy: false,
				},
				second:
				{
					state: "updated",
					copy: "Claude was updated. Reload to continue.",
					role: "status",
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
					role: "status",
					button: "Retry",
					busy: false,
				},
				reload:
				{
					state: "reload",
					copy: "Couldn’t load this.",
					role: "status",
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
