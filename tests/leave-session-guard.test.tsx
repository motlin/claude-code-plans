// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createBrowserHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	type RouterHistory,
	RouterProvider,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useRef, useState} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {LeaveSessionGuard} from "../src/components/leave-session-guard";
import {askedWithFocusRing} from "../src/lib/keep-editing-focus";
import {withUnsavedWorkConfirmed} from "../src/lib/unsaved-session-work";
import {traverseHistory} from "./helpers/traverse-history";

// jsdom does not track whether focus came from the pointer or the keyboard.
vi.mock("../src/lib/keep-editing-focus", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/lib/keep-editing-focus")>()),
	askedWithFocusRing: vi.fn<typeof askedWithFocusRing>(() => false),
}));

const QUESTION =
	"Discard unsaved changes?Your edits to alpha-plan.md have not been saved. Leaving this session discards them.Keep editingDiscard";
const ARCHIVE_QUESTION =
	"Discard unsaved changes?Your edits to alpha-plan.md haven’t been saved. Archiving discards them.Keep editingDiscard";

let history: RouterHistory;
let setGuard: (guard: "asks" | "suppressed" | "unmounted") => void;
const onDiscard = vi.fn<() => void>();

function SessionPage()
{
	const viewerRef = useRef<HTMLDivElement>(null);
	const [guard, setState] = useState<Parameters<typeof setGuard>[0]>("asks");
	setGuard = setState;
	return (
		<>
			<button type="button">Elsewhere</button>
			<div ref={viewerRef}>
				<textarea aria-label="Editor" />
			</div>
			{guard !== "unmounted" && (
				<LeaveSessionGuard
					sessionId="s1"
					name="alpha-plan.md"
					suppressed={guard === "suppressed"}
					viewerRef={viewerRef}
					onDiscard={onDiscard}
				/>
			)}
		</>
	);
}

/** Lets blockers, popstate and the dialog's focus settle. */
async function settle(): Promise<void>
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 20);
		});
	});
}

/** Starts on `/`, then opens the session, so Back leaves it. */
async function openSession(): Promise<void>
{
	const rootRoute = createRootRoute(
		{
			component: Outlet,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute.addChildren([
				createRoute(
					{
						getParentRoute: () => rootRoute,
						path: "/",
						component: () => <div>Home</div>,
					},
				),
				createRoute(
					{
						getParentRoute: () => rootRoute,
						path: "/session/$id",
						component: () => <SessionPage />,
					},
				),
			]),
			history,
		},
	);
	const queryClient = new QueryClient();
	render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router as never} />
		</QueryClientProvider>,
	);
	await settle();
	history.push("/session/s1");
	await settle();
}

function state()
{
	return {
		path: window.location.pathname,
		dialog: screen.queryByRole("alertdialog")?.textContent ?? null,
		discards: onDiscard.mock.calls.length,
	};
}

async function answer(name: string): Promise<void>
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name,
			},
		),
	);
	await settle();
}

beforeEach(() =>
{
	window.history.replaceState(null, "", "/");
	history = createBrowserHistory();
	onDiscard.mockReset();
});

afterEach(() =>
{
	cleanup();
	history.destroy();
	vi.mocked(askedWithFocusRing).mockReturnValue(false);
});

const ASKING =
{
	path: "/session/s1",
	dialog: QUESTION,
	discards: 0,
};
const KEPT =
{
	path: "/session/s1",
	dialog: null,
	discards: 0,
};

describe("LeaveSessionGuard", () =>
{
	it("holds a push and a step back; Keep editing stays on the session and Discard goes on", async () =>
	{
		await openSession();
		history.push("/");
		await settle();
		const pushed = state();
		await answer("Keep editing");
		const pushKept = state();
		await traverseHistory(() =>
		{
			history.back();
		});
		await settle();
		// The address bar shows the page behind until the answer.
		const back = state();
		await traverseHistory(async () => answer("Keep editing"));
		await settle();
		const backKept = state();
		history.push("/");
		await settle();
		await answer("Discard");
		expect(
			{
				pushed,
				pushKept,
				back,
				backKept,
				discarded: state(),
				home: screen.queryByText("Home") !== null,
			},
		).toStrictEqual(
			{
				pushed: ASKING,
				pushKept: KEPT,
				back:
				{
					...ASKING,
					path: "/",
				},
				backKept: KEPT,
				discarded:
				{
					path: "/",
					dialog: null,
					discards: 1,
				},
				home: true,
			},
		);
	});

	it("Keep editing focuses the editor, unless the control that asked has a focus ring or Escape answered", async () =>
	{
		await openSession();
		const focusAfter = async (focusVisible: boolean, close: () => Promise<void>) =>
		{
			screen
				.getByRole(
					"button",
					{
						name: "Elsewhere",
					},
				)
				.focus();
			vi.mocked(askedWithFocusRing).mockReturnValue(focusVisible);
			history.push("/");
			await settle();
			await close();
			return {
				...state(),
				focused: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent,
			};
		};
		const keep = async () => answer("Keep editing");
		const escape = async () =>
		{
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key: "Escape",
					code: "Escape",
				},
			);
			await settle();
		};
		expect(
			{
				mouse: await focusAfter(false, keep),
				keyboard: await focusAfter(true, keep),
				mouseThenEscape: await focusAfter(false, escape),
			},
		).toStrictEqual(
			{
				mouse:
				{
					...KEPT,
					focused: "Editor",
				},
				keyboard:
				{
					...KEPT,
					focused: "Elsewhere",
				},
				mouseThenEscape:
				{
					...KEPT,
					focused: "Elsewhere",
				},
			},
		);
	});

	it("stays hidden while suppressed, and lets the navigation finish when it unmounts while asking", async () =>
	{
		await openSession();
		const redraw = async (guard: Parameters<typeof setGuard>[0]) =>
		{
			act(() =>
			{
				setGuard(guard);
			});
			await settle();
		};
		await redraw("suppressed");
		history.push("/");
		await settle();
		const suppressed = state();
		await redraw("asks");
		const shown = state();
		await redraw("unmounted");
		expect(
			{
				suppressed,
				shown,
				unmounted: state(),
			},
		).toStrictEqual(
			{
				suppressed: KEPT,
				shown: ASKING,
				unmounted:
				{
					path: "/",
					dialog: null,
					discards: 0,
				},
			},
		);
	});

	it("asks before an archive too, which may then leave the page, and keeps guarding edits that stay on it", async () =>
	{
		await openSession();
		const archive = vi.fn<() => Promise<void>>(async () =>
		{
			history.push("/");
			// Still running while the router checks its blockers; `settle` would overlap the caller's `act`.
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 5);
			});
		});
		const ask = async (run: () => Promise<void> = archive) =>
		{
			void withUnsavedWorkConfirmed(["s1"], run);
			await settle();
			return {
				...state(),
				archives: archive.mock.calls.length,
			};
		};
		const answered = async (name: string) =>
		{
			await answer(name);
			return {
				...state(),
				archives: archive.mock.calls.length,
				focused: document.activeElement?.getAttribute("aria-label") ?? null,
			};
		};
		const asked = await ask();
		const kept = await answered("Keep editing");
		// An archive that leaves the page open.
		await ask(async () => Promise.resolve());
		const stayed = await answered("Discard");
		history.push("/");
		await settle();
		const leaving = state();
		await answer("Keep editing");
		await ask();
		expect(
			{
				asked,
				kept,
				stayed,
				leaving,
				left: await answered("Discard"),
			},
		).toStrictEqual(
			{
				asked:
				{
					...ASKING,
					dialog: ARCHIVE_QUESTION,
					archives: 0,
				},
				kept:
				{
					...KEPT,
					archives: 0,
					focused: "Editor",
				},
				stayed:
				{
					...KEPT,
					archives: 0,
					focused: "Editor",
				},
				leaving: ASKING,
				left:
				{
					path: "/",
					dialog: null,
					discards: 0,
					archives: 1,
					focused: null,
				},
			},
		);
	});

	it("goes on with the archive when it unmounts while asking, as when the save succeeds", async () =>
	{
		await openSession();
		const archive = vi.fn<() => Promise<void>>(async () => Promise.resolve());
		void withUnsavedWorkConfirmed(["s1"], archive);
		await settle();
		const asked = archive.mock.calls.length;
		act(() =>
		{
			setGuard("unmounted");
		});
		await settle();
		expect(
			{
				...state(),
				archives: [asked, archive.mock.calls.length],
			},
		).toStrictEqual(
			{
				...KEPT,
				archives: [0, 1],
			},
		);
	});
});
