// @vitest-environment jsdom

import {readFileSync} from "node:fs";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {MarkdownArticle} from "../src/components/markdown-article";
import {SessionChipIsland} from "../src/components/session-chip-island";
import {SessionLinkChip} from "../src/components/session-link-chip";
import {ToastProvider} from "../src/components/toast";
import type {SessionListItem} from "../src/lib/api/sessions";
import type {SessionLinkTarget} from "../src/lib/session-link-href";
import
{
	CHIP_BASE,
	CHIP_INTERACTIVE,
	CHIP_MUTED,
	CHIP_PROSE,
	CHIP_PROSE_MUTED,
	CHIP_STATIC,
	CHIP_TEXT,
} from "../src/components/session-link-chip-classes";

afterEach(() =>
{
	cleanup();
});

async function renderInRouter(node: ReactNode): Promise<HTMLElement>
{
	const rootRoute = createRootRoute(
		{
			component: () => <div data-testid="host">{node}</div>,
		},
	);
	const router = createRouter(
		{
			routeTree: rootRoute,
			history: createMemoryHistory(
				{
					initialEntries: ["/"],
				},
			),
		},
	);
	await router.load();
	const view = render(<RouterProvider router={router} />);
	return await vi.waitFor(() =>
	{
		const host = view.container.querySelector<HTMLElement>("[data-testid=host]");
		if (!host) throw new Error("router not rendered");
		return host;
	});
}

describe("session link chip classes", () =>
{
	it("copies upstream's on/sn/cn/fn/mn class constants with local tokens", () =>
	{
		expect(
			{
				CHIP_BASE,
				CHIP_TEXT,
				CHIP_INTERACTIVE,
				CHIP_STATIC,
				CHIP_MUTED,
				CHIP_PROSE,
				CHIP_PROSE_MUTED,
			},
		).toStrictEqual(
			{
				CHIP_BASE:
					"epitaxy-link-chip inline-flex max-w-full items-center rounded-sm bg-upstream-accent-muted px-1.5 align-baseline leading-tight",
				CHIP_TEXT:
					"epitaxy-link-chip inline-flex max-w-full items-center rounded-sm bg-upstream-accent-muted px-1.5 align-baseline leading-tight text-upstream-accent no-underline",
				CHIP_INTERACTIVE:
					"epitaxy-link-chip inline-flex max-w-full items-center rounded-sm bg-upstream-accent-muted px-1.5 align-baseline leading-tight text-upstream-accent no-underline hover:bg-upstream-accent-pressed data-[menu-open]:bg-upstream-accent-pressed focus-visible:outline-hidden hide-focus-ring focus-visible:shadow-focus",
				CHIP_STATIC:
					"epitaxy-link-chip inline-flex max-w-full items-center rounded-sm bg-upstream-accent-muted px-1.5 align-baseline leading-tight text-upstream-accent no-underline data-[menu-open]:bg-upstream-accent-pressed",
				CHIP_MUTED:
					"epitaxy-link-chip inline-flex max-w-full items-center rounded-sm bg-upstream-accent-muted px-1.5 align-baseline leading-tight text-muted-as-secondary no-underline",
				CHIP_PROSE:
					"text-link inline cursor-pointer relative touch:select-none data-[menu-open]:decoration-current",
				CHIP_PROSE_MUTED: "relative text-muted-as-secondary",
			},
		);
	});
});

describe("SessionLinkChip", () =>
{
	it("(a) renders a running in-app chip as a link with aria-busy and an sr-only status", async () =>
	{
		const host = await renderInRouter(
			<SessionLinkChip sessionId="u1" title="Fix the login bug" state="running" internalTo="/session/u1" />,
		);
		expect(host.innerHTML).toBe(
			`<a data-testid="session-chip" aria-busy="true" class="${CHIP_INTERACTIVE}" href="/session/u1"><span class="contents"></span><span class="self-baseline truncate"><span>Fix the login bug</span><span class="contents"><span class="sr-only select-none"> — Running</span></span></span></a>`,
		);
	});

	it("(b) leaves an idle chip without aria-busy or an sr-only status", () =>
	{
		const {container} = render(
			<SessionLinkChip sessionId="u1" title="Fix" state="idle" onClick={() => undefined} />,
		);
		expect(container.innerHTML).toBe(
			`<button type="button" data-testid="session-chip" class="${CHIP_INTERACTIVE}"><span class="contents"></span><span class="self-baseline truncate"><span>Fix</span></span></button>`,
		);
	});

	it("(c) marks the chip for the open session aria-current and a menu-open chip data-menu-open", () =>
	{
		const {container} = render(
			<SessionLinkChip sessionId="u1" title="Fix" state="awaiting" isOpen menuOpen onClick={() => undefined} />,
		);
		expect(container.innerHTML).toBe(
			`<button type="button" data-testid="session-chip" aria-current="true" data-menu-open="" class="${CHIP_INTERACTIVE}"><span class="contents"></span><span class="self-baseline truncate"><span>Fix</span><span class="contents"><span class="sr-only select-none"> — Awaiting input</span></span></span></button>`,
		);
	});

	it("(d) renders a words-only chip as a static span with no handler, status or current", () =>
	{
		const onClick = vi.fn<() => void>();
		const {container} = render(
			<SessionLinkChip sessionId="u1" title="Old work" state="running" isOpen wordsOnly onClick={onClick} />,
		);
		expect(container.innerHTML).toBe(
			`<span data-testid="session-chip" class="${CHIP_STATIC}"><span class="contents"></span><span class="self-baseline truncate"><span>Old work</span></span></span>`,
		);
	});

	it("(e) renders a writing chip as the muted span, dropping its link but keeping the status", () =>
	{
		const {container} = render(
			<SessionLinkChip
				sessionId="u1"
				title="Fix"
				state="running"
				writing
				href="https://claude.ai/code/session_01ABCDEF"
			/>,
		);
		expect(container.innerHTML).toBe(
			`<span data-testid="session-chip" aria-busy="true" class="${CHIP_MUTED}" data-chip-muted=""><span class="contents"></span><span class="self-baseline truncate"><span>Fix</span><span class="contents"><span class="sr-only select-none"> — Running</span></span></span></span>`,
		);
	});

	it("(f) renders the title's strong and code through the restricted inline markdown", () =>
	{
		const {container} = render(
			<SessionLinkChip sessionId="u1" title={"**Fix** `a.ts` - [x](y) <b>"} onClick={() => undefined} />,
		);
		expect(container.querySelector(".truncate > span")?.innerHTML).toBe(
			`<strong>Fix</strong> <code class="font-mono-ui">a.ts</code> - [x](y) &lt;b&gt;`,
		);
	});

	it("(g) labels a bare pasted session URL with no known title 'session'", () =>
	{
		const {container} = render(
			<SessionLinkChip sessionId="session_01ABCDEF" href="https://claude.ai/code/session_01ABCDEF">
				https://claude.ai/code/session_01ABCDEF
			</SessionLinkChip>,
		);
		expect(container.innerHTML).toBe(
			`<a href="https://claude.ai/code/session_01ABCDEF" target="_blank" rel="noreferrer" data-testid="session-chip" class="${CHIP_INTERACTIVE}"><span class="contents"></span><span class="self-baseline truncate"><span>session</span></span></a>`,
		);
	});

	it("labels with the children when labelSource is children or there is no title", () =>
	{
		const {container} = render(
			<SessionLinkChip sessionId="u1" title="Ignored" labelSource="children" href="https://example.test/x">
				see here
			</SessionLinkChip>,
		);
		expect(container.querySelector(".truncate > span")?.textContent).toBe("see here");
	});

	it("(i) renders the prose face as upstream's cds TextLink words, muted while writing", async () =>
	{
		const host = await renderInRouter(
			<>
				<SessionLinkChip sessionId="u1" face="prose" title="Fix" state="running" internalTo="/session/u1" />
				<SessionLinkChip
					sessionId="u2"
					face="prose"
					title="Draft"
					writing
					href="https://claude.ai/code/session_01AB"
				/>
			</>,
		);
		expect(host.innerHTML).toBe(
			`<span data-not-prose=""><a data-testid="session-chip" aria-busy="true" class="${CHIP_PROSE}" data-cds="TextLink" href="/session/u1"><span class="epitaxy-link-chip-words"><span class="contents"></span><span><span>Fix</span><span class="contents"><span class="sr-only select-none"> — Running</span></span></span></span></a></span>` +
				`<span data-not-prose=""><span data-testid="session-chip" class="${CHIP_PROSE_MUTED}" data-chip-muted=""><span class="contents"></span><span><span>Draft</span></span></span></span>`,
		);
	});

	it("(h) activates an anchor chip on Space keyup, once per press", () =>
	{
		const {container} = render(
			<SessionLinkChip sessionId="session_01ABCDEF" title="Fix" href="https://claude.ai/code/session_01ABCDEF" />,
		);
		const anchor = container.querySelector("a");
		if (!anchor) throw new Error("Expected an anchor chip");
		const clicks = vi.fn<(event: Event) => void>((event) =>
		{
			event.preventDefault();
		});
		anchor.addEventListener("click", clicks);

		act(() =>
		{
			fireEvent.keyDown(
				anchor,
				{
					key: " ",
				},
			);
			fireEvent.keyDown(
				anchor,
				{
					key: " ",
					repeat: true,
				},
			);
		});
		expect(anchor.dataset["spaceDown"]).toBe("");
		act(() =>
		{
			fireEvent.keyUp(
				anchor,
				{
					key: " ",
				},
			);
			fireEvent.keyUp(
				anchor,
				{
					key: " ",
				},
			);
		});
		expect(clicks).toHaveBeenCalledTimes(1);

		act(() =>
		{
			fireEvent.keyDown(
				anchor,
				{
					key: " ",
				},
			);
			fireEvent.keyDown(
				anchor,
				{
					key: "a",
				},
			);
			fireEvent.keyUp(
				anchor,
				{
					key: " ",
				},
			);
		});
		expect(clicks).toHaveBeenCalledTimes(1);
	});
});

describe("session link chip CSS", () =>
{
	it("strikes a chip inside del/s and defines font-mono-ui", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8").replaceAll(/\s+/g, " ");
		expect(
			[
				":is(del, s) .epitaxy-link-chip { position: relative; }",
				':is(del, s) .epitaxy-link-chip::after { content: ""; position: absolute; inset-inline: 0; top: 50%; border-top: 1px solid currentColor; pointer-events: none; }',
				"--font-mono-ui: var(--font-mono);",
				":where(del, s) :not([data-inherit-color]) > .epitaxy-link-chip-words { text-decoration-line: line-through; }",
			].filter((rule) => !styles.includes(rule)),
		).toStrictEqual([]);
	});
});

const TARGET: SessionLinkTarget =
{
	localId: "u1",
	title: "Fix bug",
	state: "running",
	updatedAt: "2026-09-28T10:00:00.000Z",
};

function hoverChip(chip: Element)
{
	act(() =>
	{
		fireEvent.pointerEnter(
			chip,
			{
				pointerType: "mouse",
			},
		);
		fireEvent.mouseEnter(chip);
		fireEvent.mouseMove(chip);
	});
}

async function advance(ms: number)
{
	await act(async () =>
	{
		await vi.advanceTimersByTimeAsync(ms);
	});
}

function chipCard(): HTMLElement | null
{
	return document.querySelector("[data-session-chip-card]");
}

describe("SessionLinkChip hover card (T3)", () =>
{
	afterEach(() =>
	{
		vi.useRealTimers();
	});

	it("opens upstream's status card (Lt) 6px below the chip's start edge after 500ms", async () =>
	{
		vi.useFakeTimers(
			{
				now: Date.parse("2026-09-28T16:00:00.000Z"),
			},
		);
		const openCard = async (target: SessionLinkTarget, clipped = false) =>
		{
			const {container, unmount} = render(
				<SessionLinkChip
					sessionId="u1"
					title={target.title}
					state={target.state}
					card={target}
					onClick={() => undefined}
				/>,
			);
			const chip = defined(container.querySelector("button"));
			if (clipped)
			{
				const labelSpan = defined(chip.querySelector(".truncate"));
				Object.defineProperty(
					labelSpan,
					"scrollWidth",
					{
						value: 200,
					},
				);
				Object.defineProperty(
					labelSpan,
					"clientWidth",
					{
						value: 100,
					},
				);
			}
			hoverChip(chip);
			await advance(499);
			const early = chipCard();
			await advance(1);
			const card = defined(chipCard());
			const pill = card.querySelector(".rounded-full");
			const result =
			{
				early,
				align: card.getAttribute("data-align"),
				width: card.className.split(" ").filter((name) => name.startsWith("[--preview-card")),
				title: card.querySelector("[data-chip-card-title]")?.textContent ?? null,
				pillClass: pill?.className,
				pillStyle: pill?.getAttribute("style") ?? null,
				state: pill?.querySelector("[data-session-state]")?.getAttribute("data-session-state"),
				pillText: pill?.textContent,
				time: card.querySelector("time[data-cds=RelativeTime]")?.textContent,
			};
			unmount();
			return result;
		};
		const PILL =
			"inline-flex w-fit max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-md py-0.5";
		expect([
			await openCard(
				{
					...TARGET,
					state: "idle",
				},
			),
			await openCard(
				{
					...TARGET,
					state: "awaiting",
				},
			),
			await openCard(
				{
					...TARGET,
					state: "idle",
				},
				true,
			),
		]).toStrictEqual([
			{
				early: null,
				align: "start",
				width: ["[--preview-card-min-w:0px]", "[--preview-card-max-w:320px]"],
				title: null,
				pillClass: `${PILL} bg-alpha-1`,
				pillStyle: null,
				state: "idle",
				pillText: "Idle",
				time: "6h ago",
			},
			{
				early: null,
				align: "start",
				width: ["[--preview-card-min-w:0px]", "[--preview-card-max-w:320px]"],
				title: null,
				pillClass: PILL,
				pillStyle:
					"color: var(--upstream-warning); background-color: color-mix(in srgb, var(--upstream-warning) 18%, transparent);",
				state: "awaiting",
				pillText: "Awaiting input",
				time: "6h ago",
			},
			{
				early: null,
				align: "start",
				width: ["[--preview-card-min-w:0px]", "[--preview-card-max-w:320px]"],
				title: "Fix bug",
				pillClass: `${PILL} bg-alpha-1`,
				pillStyle: null,
				state: "idle",
				pillText: "Idle",
				time: "6h ago",
			},
		]);
		const glance = async (target: SessionLinkTarget) =>
		{
			const {title, pillText} = await openCard(target);
			return {
				title,
				pillText,
			};
		};
		// Upstream `Pt`'s labels per state, and `gn` reading the unclipped words "Fix bug" as the title once
		// `hn` strips its backticks and bold markers.
		expect([
			await glance(TARGET),
			await glance(
				{
					...TARGET,
					state: "ready",
				},
			),
			await glance(
				{
					...TARGET,
					state: "error",
				},
			),
			await glance(
				{
					...TARGET,
					state: "archived",
				},
			),
			await glance(
				{
					...TARGET,
					title: "**Fix** bug",
				},
			),
			await glance(
				{
					...TARGET,
					title: "`Fix` bug",
				},
			),
		]).toStrictEqual([
			{
				title: null,
				pillText: "Running",
			},
			{
				title: null,
				pillText: "Unread response",
			},
			{
				title: null,
				pillText: "Something went wrong",
			},
			{
				title: null,
				pillText: "Archived",
			},
			{
				title: null,
				pillText: "Running",
			},
			{
				title: null,
				pillText: "Running",
			},
		]);
	});

	it("opens no card while hoverCardDisabled", async () =>
	{
		vi.useFakeTimers();
		const {container} = render(
			<SessionLinkChip
				sessionId="u1"
				title="Fix bug"
				card={TARGET}
				hoverCardDisabled
				onClick={() => undefined}
			/>,
		);
		hoverChip(defined(container.querySelector("button")));
		await advance(600);
		expect(chipCard()).toBe(null);
	});
});

function defined<T>(value: T | null | undefined): T
{
	if (value === null || value === undefined) throw new Error("Expected a value");
	return value;
}

const ROW: SessionListItem =
{
	id: "u1",
	title: "Fix bug",
	mtime: "2026-09-28T10:00:00.000Z",
	created: "2026-09-28T09:00:00.000Z",
	project: "-projects-alpha",
	projectName: "alpha",
	messageCount: 4,
	archived: false,
	state: "ended",
	bucket: "done",
	liveAgentCount: 0,
	unseen: false,
	blockedSince: null,
};

describe("SessionChipIsland context menu (T4)", () =>
{
	it("opens the reduced session menu on right-click, marks the chip menu-open and suppresses its card", async () =>
	{
		vi.stubGlobal(
			"fetch",
			vi.fn<() => Promise<Response>>(async () => Promise.resolve(new Response("{}"))),
		);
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
		const host = await renderInRouter(
			<QueryClientProvider client={queryClient}>
				<ToastProvider>
					<SessionChipIsland
						model={
						{
							sessionId: "u1",
							internalTo: "/session/u1",
							title: "Fix bug",
							state: "idle",
							isOpen: false,
							label: "x",
						}}
						target={
						{
							...TARGET,
							state: "idle",
						}}
						session={ROW}
					/>
				</ToastProvider>
			</QueryClientProvider>,
		);
		const chip = defined(host.querySelector("a"));
		act(() =>
		{
			fireEvent.contextMenu(chip);
		});
		const items = await vi.waitFor(() =>
		{
			const found = screen.queryAllByRole("menuitem");
			if (found.length === 0) throw new Error("menu not open");
			return found.map((item) => item.textContent);
		});
		const menuOpen = chip.getAttribute("data-menu-open");
		hoverChip(chip);
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 600);
		});
		const cardWhileOpen = chipCard();
		act(() =>
		{
			fireEvent.keyDown(
				defined(document.activeElement),
				{
					key: "Escape",
				},
			);
		});
		await vi.waitFor(() =>
		{
			if (chip.hasAttribute("data-menu-open")) throw new Error("menu still open");
		});
		expect(
			{
				items,
				menuOpen,
				cardWhileOpen,
			},
		).toStrictEqual(
			{
				// Each label ends with its upstream accelerator letter.
				items: ["PinP", "Mark as unreadU", "RenameR", "ForkF", "Copy linkC", "ArchiveA"],
				menuOpen: "",
				cardWhileOpen: null,
			},
		);
		vi.unstubAllGlobals();
	});
});

describe("MarkdownArticle session chip islands (T2)", () =>
{
	it("mounts the React chip into each rendered chip host, matching the server HTML", async () =>
	{
		const href = "https://claude.ai/code/session_01AbCdEf";
		const host = await renderInRouter(
			<MarkdownArticle
				markdown={`See [x](${href}).`}
				sessionLinks={new Map([["session_01AbCdEf", TARGET]])}
				currentSessionId="u1"
			/>,
		);
		const chipHost = await vi.waitFor(() =>
		{
			const found = host.querySelector("[data-session-chip]");
			if (found?.querySelector("a") === null || found === null) throw new Error("island not mounted");
			return found;
		});
		// The hover card trigger adds Base UI's generated id, as upstream's cds hover card does.
		expect(chipHost.innerHTML.replace(/ id="base-ui-[^"]+"/, "")).toBe(
			`<span data-not-prose=""><a data-testid="session-chip" aria-current="true" aria-busy="true" class="${CHIP_PROSE}" data-cds="TextLink" href="/session/u1"><span class="epitaxy-link-chip-words"><span class="contents"></span><span><span>Fix bug</span><span class="contents"><span class="sr-only select-none"> — Running</span></span></span></span></a></span>`,
		);
	});
});

describe("takeOverSessionChipHosts", () =>
{
	it("is idempotent across a hot reload: a fresh module instance keeps the chip React drew in each host", async () =>
	{
		const root = document.createElement("div");
		root.innerHTML = `<span class="contents" data-session-chip="" data-session-href="/s/a" data-session-label="A"><a>server chip</a></span>`;
		const host = root.firstElementChild as HTMLElement;
		const first = (await import("../src/lib/session-chip-hosts")).takeOverSessionChipHosts(root);
		const emptied = host.innerHTML;
		host.innerHTML = "<a>island chip</a>";
		vi.resetModules();
		const second = (await import("../src/lib/session-chip-hosts")).takeOverSessionChipHosts(root);
		expect(
			{
				first,
				emptied,
				second,
				drawn: host.innerHTML,
			},
		).toStrictEqual(
			{
				first: [host],
				emptied: "",
				second: [host],
				drawn: "<a>island chip</a>",
			},
		);
	});
});
