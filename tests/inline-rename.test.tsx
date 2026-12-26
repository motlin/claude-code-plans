// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {createMemoryHistory, createRootRoute, createRouter, RouterProvider} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {preloadEmojiSuggestionMenu} from "../src/components/emoji-suggestion-menu-entry";
import {SessionActionsMenu, SessionRowTitle} from "../src/components/session-actions-menu";
import {SessionTitleHeading} from "../src/components/session-title-heading";
import {ToastProvider} from "../src/components/toast";
import {herdrPanesQueryOptions} from "../src/lib/api/herdr";
import {sessionOpenInQueryOptions, type SessionListItem} from "../src/lib/api/sessions";
import {loadEmoji} from "../src/lib/emoji-search";
import {__unreadStoreTesting} from "../src/lib/unread-store";

const SESSION_ID = "8f0c2c7e-1111-4222-8333-944445555666";
const OLD_TITLE = "Fix the flaky test";
const FAILURE_TOAST = "Couldn’t save the new name. Try again.";

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

function okResponse(title: string): Response
{
	return Response.json(
		{
			customTitle: title,
			title,
		},
	);
}

function renameCalls(): Array<
{
	url: string;
	method: string | undefined;
	body: unknown;
}>
{
	return fetchMock.mock.calls.map(([input, init]) => (
	{
		url: String(input),
		method: init?.method,
		body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
	}));
}

async function flush()
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

async function renderWithProviders(content: ReactNode)
{
	const queryClient = new QueryClient(
		{
			defaultOptions:
			{
				queries:
				{
					retry: false,
					staleTime: Infinity,
					gcTime: Infinity,
					refetchOnMount: false,
				},
				mutations:
				{
					retry: false,
				},
			},
		},
	);
	queryClient.setQueryData(
		herdrPanesQueryOptions.queryKey,
		{
			panes: [],
			writesEnabled: false,
		},
	);
	queryClient.setQueryData(
		sessionOpenInQueryOptions(SESSION_ID).queryKey,
		{
			cwd: null,
			bridgeSessionId: null,
			remoteControl: null,
			remoteHistory: null,
			githubUrl: null,
		},
	);
	const rootRoute = createRootRoute(
		{
			component: () => (
				<QueryClientProvider client={queryClient}>
					<ToastProvider>{content}</ToastProvider>
				</QueryClientProvider>
			),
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
	render(<RouterProvider router={router} />);
	await flush();
}

async function renderHeading()
{
	return renderWithProviders(<SessionTitleHeading sessionId={SESSION_ID} title={OLD_TITLE} archived={false} />);
}

function openHeadingRename(): HTMLInputElement
{
	fireEvent.click(
		screen.getByRole(
			"button",
			{
				name: `${OLD_TITLE}, rename session`,
			},
		),
	);
	return screen.getByRole<HTMLInputElement>(
		"combobox",
		{
			name: "Rename",
		},
	);
}

/** Types `text` at the end of the field a character at a time, as the browser reports it. */
async function typeText(input: HTMLInputElement, text: string)
{
	for (const character of text)
	{
		fireEvent.input(
			input,
			{
				target:
				{
					value: input.value + character,
				},
				inputType: "insertText",
				data: character,
			},
		);
	}
	await act(async () =>
	{
		await loadEmoji();
	});
	await flush();
}

function emojiField(input: HTMLInputElement)
{
	const listbox = screen.queryByRole(
		"listbox",
		{
			name: "Emoji suggestions",
		},
	);
	const options = screen.queryAllByRole("option");
	return {
		value: input.value,
		role: input.getAttribute("role"),
		autocomplete: input.getAttribute("aria-autocomplete"),
		expanded: input.getAttribute("aria-expanded"),
		controlsListbox: listbox !== null && input.getAttribute("aria-controls") === listbox.id,
		activeOption: options.findIndex((option) => option.id === input.getAttribute("aria-activedescendant")),
		options: options.slice(0, 2).map((option) => option.textContent),
	};
}

const CLOSED_FIELD =
{
	role: "combobox",
	autocomplete: "list",
	expanded: "false",
	controlsListbox: false,
	activeOption: -1,
	options: [],
};

function toastText(): string | null | undefined
{
	return document.querySelector("[data-toast-message]")?.textContent;
}

beforeEach(() =>
{
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
	__unreadStoreTesting.reset();
	__unreadStoreTesting.setPersist(async () => Promise.resolve());
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	__unreadStoreTesting.reset();
});

describe("session title inline rename", () =>
{
	it("renders the title as a rename button", async () =>
	{
		await renderHeading();

		const button = screen.getByRole(
			"button",
			{
				name: `${OLD_TITLE}, rename session`,
			},
		);
		expect(button.closest("h1")?.textContent).toBe(OLD_TITLE);
	});

	it("opens an input with the whole title selected", async () =>
	{
		await renderHeading();

		const input = openHeadingRename();

		expect(document.activeElement).toBe(input);
		expect([input.value, input.selectionStart, input.selectionEnd]).toEqual([OLD_TITLE, 0, OLD_TITLE.length]);
	});

	it("commits the trimmed title on Enter", async () =>
	{
		fetchMock.mockResolvedValue(okResponse("New name"));
		await renderHeading();

		const input = openHeadingRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "  New name  ",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await flush();

		expect(renameCalls()).toEqual([
			{
				url: `/api/sessions/${SESSION_ID}/title`,
				method: "PUT",
				body:
				{
					title: "New name",
				},
			},
		]);
		expect(
			screen.queryByRole(
				"combobox",
				{
					name: "Rename",
				},
			),
		).toBeNull();
		expect(
			screen.getByRole(
				"heading",
				{
					level: 1,
				},
			).textContent,
		).toBe("New name");
	});

	it("cancels on Escape without calling the API", async () =>
	{
		await renderHeading();

		const input = openHeadingRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "Discarded",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Escape",
			},
		);
		await flush();

		expect(fetchMock).not.toHaveBeenCalled();
		expect(
			screen.queryByRole(
				"combobox",
				{
					name: "Rename",
				},
			),
		).toBeNull();
		expect(
			screen.getByRole(
				"heading",
				{
					level: 1,
				},
			).textContent,
		).toBe(OLD_TITLE);
	});

	it("commits on blur", async () =>
	{
		fetchMock.mockResolvedValue(okResponse("Blurred name"));
		await renderHeading();

		const input = openHeadingRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "Blurred name",
				},
			},
		);
		fireEvent.blur(input);
		await flush();

		expect(renameCalls()).toEqual([
			{
				url: `/api/sessions/${SESSION_ID}/title`,
				method: "PUT",
				body:
				{
					title: "Blurred name",
				},
			},
		]);
		expect(
			screen.getByRole(
				"heading",
				{
					level: 1,
				},
			).textContent,
		).toBe("Blurred name");
	});

	it("does not call the API when the title is unchanged or blank", async () =>
	{
		await renderHeading();

		fireEvent.keyDown(
			openHeadingRename(),
			{
				key: "Enter",
			},
		);
		await flush();
		const input = openHeadingRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "   ",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await flush();

		expect(fetchMock).not.toHaveBeenCalled();
		expect(
			screen.getByRole(
				"heading",
				{
					level: 1,
				},
			).textContent,
		).toBe(OLD_TITLE);
	});

	it("restores the old title and toasts when saving fails", async () =>
	{
		fetchMock.mockResolvedValue(
			Response.json(
				{
					error: "boom",
				},
				{
					status: 500,
				},
			),
		);
		await renderHeading();

		const input = openHeadingRename();
		fireEvent.change(
			input,
			{
				target:
				{
					value: "Doomed name",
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
			expect(toastText()).toBe(FAILURE_TOAST);
		});
		expect(
			screen.getByRole(
				"heading",
				{
					level: 1,
				},
			).textContent,
		).toBe(OLD_TITLE);
	});

	it("focuses the rename input on ⌥⌘R", async () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
		await renderHeading();

		fireEvent.keyDown(
			document.body,
			{
				key: "®",
				code: "KeyR",
				metaKey: true,
				altKey: true,
			},
		);
		await flush();

		const input = screen.getByRole(
			"combobox",
			{
				name: "Rename",
			},
		);
		expect(document.activeElement).toBe(input);
	});
});

describe("emoji shortcodes in a rename field", () =>
{
	beforeAll(async () =>
	{
		await preloadEmojiSuggestionMenu();
	});

	async function openEmptyField(maxLength?: number): Promise<HTMLInputElement>
	{
		await renderHeading();
		const input = openHeadingRename();
		if (maxLength !== undefined) input.maxLength = maxLength;
		fireEvent.input(
			input,
			{
				target:
				{
					value: "",
				},
			},
		);
		return input;
	}

	it("converts a closed shortcode, loading the table for a name the extras lack", async () =>
	{
		const input = await openEmptyField();

		await typeText(input, ":rocket:");
		const extra = emojiField(input);
		await typeText(input, " :rofl:");

		expect(
			{
				extra,
				table: emojiField(input),
				caret: input.selectionStart,
			},
		).toEqual(
			{
				extra:
				{
					...CLOSED_FIELD,
					value: "🚀",
				},
				table:
				{
					...CLOSED_FIELD,
					value: "🚀 🤣",
				},
				caret: 5,
			},
		);
	});

	it("lists matches from two characters, and Enter inserts the highlighted one without renaming", async () =>
	{
		const input = await openEmptyField();

		await typeText(input, "a :r");
		const oneCharacter = emojiField(input);
		await typeText(input, "o");
		const open = emojiField(input);
		fireEvent.keyDown(
			input,
			{
				key: "ArrowDown",
			},
		);
		const second = emojiField(input).activeOption;
		fireEvent.keyDown(
			input,
			{
				key: "ArrowUp",
			},
		);
		// Pressing on a row must not blur the field, which would commit the rename.
		const pressBlurs = fireEvent.mouseDown(screen.getAllByRole("option")[0]!);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);

		expect(
			{
				oneCharacter,
				open,
				second,
				pressBlurs,
				inserted: emojiField(input),
				caret: input.selectionStart,
				connected: input.isConnected,
				renames: renameCalls(),
			},
		).toEqual(
			{
				oneCharacter:
				{
					...CLOSED_FIELD,
					value: "a :r",
				},
				open:
				{
					value: "a :ro",
					role: "combobox",
					autocomplete: "list",
					expanded: "true",
					controlsListbox: true,
					activeOption: 0,
					options: ["🤣:rofl:", "🙄:roll_eyes:"],
				},
				second: 1,
				pressBlurs: false,
				inserted:
				{
					...CLOSED_FIELD,
					value: "a 🤣",
				},
				caret: 4,
				connected: true,
				renames: [],
			},
		);
	});

	it("Escape closes the popup for that token only, and a second Escape cancels the rename", async () =>
	{
		const input = await openEmptyField();
		const escape = () =>
			fireEvent.keyDown(
				input,
				{
					key: "Escape",
				},
			);

		await typeText(input, ":ro");
		escape();
		const dismissed = emojiField(input);
		await typeText(input, "c");
		const sameToken = emojiField(input);
		await typeText(input, " :ro");
		const nextToken = emojiField(input).expanded;
		escape();
		const stillEditing = input.isConnected;
		escape();
		await flush();

		expect(
			{
				dismissed,
				sameToken,
				nextToken,
				stillEditing,
				afterSecondEscape: input.isConnected,
				renames: renameCalls(),
			},
		).toEqual(
			{
				dismissed:
				{
					...CLOSED_FIELD,
					value: ":ro",
				},
				sameToken:
				{
					...CLOSED_FIELD,
					value: ":roc",
				},
				nextToken: "true",
				stillEditing: true,
				afterSecondEscape: false,
				renames: [],
			},
		);
	});

	it("stays closed during IME composition, and drops emoji that would overflow maxLength", async () =>
	{
		const input = await openEmptyField(3);

		fireEvent.compositionStart(input);
		await typeText(input, ":ro");
		const composing = emojiField(input).expanded;
		fireEvent.compositionEnd(input);
		await flush();
		const composed = emojiField(input).expanded;
		input.maxLength = 1;
		await typeText(input, "c");

		expect(
			{
				composing,
				composed,
				overflowing: emojiField(input).expanded,
			},
		).toEqual(
			{
				composing: "false",
				composed: "true",
				overflowing: "false",
			},
		);
	});
});

describe("sidebar row inline rename", () =>
{
	const session: SessionListItem =
	{
		id: SESSION_ID,
		title: OLD_TITLE,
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

	async function renderRow()
	{
		return renderWithProviders(
			<SessionActionsMenu session={session}>
				<a href={`/session/${SESSION_ID}`} data-testid="row-link">
					<SessionRowTitle />
				</a>
			</SessionActionsMenu>,
		);
	}

	it("turns the row title into an input from the menu's Rename item", async () =>
	{
		fetchMock.mockResolvedValue(okResponse("Renamed row"));
		await renderRow();

		fireEvent.contextMenu(
			screen.getByText(OLD_TITLE),
			{
				clientX: 40,
				clientY: 50,
			},
		);
		await flush();
		fireEvent.keyDown(
			screen.getByRole("menu"),
			{
				key: "r",
			},
		);
		await flush();

		const input = screen.getByRole<HTMLInputElement>(
			"combobox",
			{
				name: "Rename",
			},
		);
		expect(document.activeElement).toBe(input);
		expect([input.value, input.selectionStart, input.selectionEnd]).toEqual([OLD_TITLE, 0, OLD_TITLE.length]);

		fireEvent.change(
			input,
			{
				target:
				{
					value: "Renamed row",
				},
			},
		);
		fireEvent.keyDown(
			input,
			{
				key: "Enter",
			},
		);
		await flush();

		expect(renameCalls()).toEqual([
			{
				url: `/api/sessions/${SESSION_ID}/title`,
				method: "PUT",
				body:
				{
					title: "Renamed row",
				},
			},
		]);
		expect(screen.getByTestId("row-link").textContent).toBe("Renamed row");
	});
});
