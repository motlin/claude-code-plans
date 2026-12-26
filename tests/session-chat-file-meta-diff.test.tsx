// @vitest-environment jsdom

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {SessionFileRefs} from "../src/components/file-refs";
import {PaneHostContext, type PaneHostApi} from "../src/components/panes/pane-host-context";
import {SessionChat} from "../src/components/session-chat";
import
{
	type SessionDiffResponse,
	sessionDiffQueryOptions,
	sessionDiffScopesQueryOptions,
} from "../src/lib/api/session-diff";
import {clearDiffScrollTarget, diffScrollTarget} from "../src/lib/diff-scroll-target";
import {takePendingFileOpen} from "../src/lib/file-open-requests";
import {changesTileId, type DiffTileId, saveChangesScope} from "../src/lib/pane-layout";
import {processTranscript} from "../src/lib/transcript";
import {installLocalStorage} from "./fake-storage";
import {stubClaudeEvents} from "./helpers/fake-claude-events";
import {stubSettings} from "./helpers/fake-settings";

stubSettings();
stubClaudeEvents();

const SESSION_ID = "file-meta-diff";
const FILE_PATH = "/repo/src/cache.ts";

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

const openPane = vi.fn<PaneHostApi["openPane"]>();
const HOST =
{
	openPane,
	isOpen: () => false,
	openKinds: [],
} as unknown as PaneHostApi;

const fetched: string[] = [];

async function fakeFetch(input: RequestInfo | URL): Promise<Response>
{
	fetched.push(String(input));
	return Promise.resolve(
		Response.json(
			{
				statuses:
				{
					[FILE_PATH]: "exists",
				},
			},
		),
	);
}

beforeEach(() =>
{
	installLocalStorage();
	fetched.length = 0;
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	vi.stubGlobal("fetch", vi.fn(fakeFetch));
});

afterEach(() =>
{
	cleanup();
	clearDiffScrollTarget(SESSION_ID);
	takePendingFileOpen(SESSION_ID);
	vi.unstubAllGlobals();
});

const CALLS = [
	{
		id: "edit-1",
		name: "Edit",
		input:
		{
			file_path: FILE_PATH,
			old_string: "a",
			new_string: "b",
		},
	},
	{
		id: "read-1",
		name: "Read",
		input:
		{
			file_path: FILE_PATH,
		},
	},
];

const RECORDS = [
	{
		type: "user",
		uuid: "prompt-1",
		message:
		{
			role: "user",
			content: "Fabricated request",
		},
	},
	{
		type: "assistant",
		uuid: "assistant-1",
		message:
		{
			id: "message-1",
			role: "assistant",
			content: CALLS.map((call) => (
			{
				type: "tool_use",
				...call,
			})),
		},
	},
	...CALLS.map(({id}) => (
	{
		type: "user",
		uuid: `result-${id}`,
		message:
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
					content: "ok",
				},
			],
		},
	})),
];

function diffOf(path: string, scope: string, root: string): SessionDiffResponse
{
	return {
		scope,
		source: "git",
		root,
		stats:
		{
			files: 1,
			additions: 1,
			deletions: 1,
		},
		files: [
			{
				path,
				status: "modified",
				additions: 1,
				deletions: 1,
				binary: false,
				patchLineCount: 0,
				patch: null,
			},
		],
	};
}

interface CachedDiff
{
	path: string;
	scope?: string;
	/** Another repository of the session, which holds the edited file; the cwd's when absent. */
	repo?: string;
}

/** Draws the turn in a session whose cwd is below the repository root, and activates the group header's file link. */
async function activate({path, scope = "uncommitted", repo}: CachedDiff, act: (link: HTMLElement) => void)
{
	openPane.mockClear();
	const tileId: DiffTileId = repo === undefined ? "changes" : changesTileId(repo);
	saveChangesScope(SESSION_ID, tileId, scope);
	const client = new QueryClient();
	client.setQueryData(
		sessionDiffQueryOptions(
			SESSION_ID,
			scope,
			{
				repo,
			},
		).queryKey,
		diffOf(path, scope, repo ?? "/repo"),
	);
	client.setQueryData(
		sessionDiffScopesQueryOptions(SESSION_ID).queryKey,
		{
			kind: "no-git",
			repos: [
				{
					root: "/repo",
					primary: true,
				},
				...(repo === undefined
					? []
					: [
							{
								root: repo,
								primary: false,
							},
						]),
			],
		},
	);
	const {lines, toolResultMap} = processTranscript(RECORDS);
	const {container} = render(
		<QueryClientProvider client={client}>
			<PaneHostContext.Provider value={HOST}>
				<SessionFileRefs
					sessionId={SESSION_ID}
					cwd="/repo/src"
					sessionFiles={
					{
						files: [],
						totalCount: 0,
						counts:
						{
							userMessage: 0,
							agentMessage: 0,
							read: 0,
							editWrite: 0,
							bash: 0,
							grepGlob: 0,
							thinking: 0,
							other: 0,
						},
					}}
				>
					<SessionChat
						sessionId={SESSION_ID}
						lines={lines}
						toolResultMap={toolResultMap}
						showCompactSummaries
						showTranscriptOnly
						shouldScrollToEnd={false}
					/>
				</SessionFileRefs>
			</PaneHostContext.Provider>
		</QueryClientProvider>,
	);
	const link = await waitFor(() =>
	{
		const found = container.querySelector<HTMLElement>("[id$=-meta] > [data-file-ref]");
		if (found === null) throw new Error("no file link in the group header");
		return found;
	});
	act(link);
	const outcome =
	{
		name: link.textContent,
		opened: [...openPane.mock.calls],
		target: diffScrollTarget(SESSION_ID),
		file: takePendingFileOpen(SESSION_ID),
		diffFetches: fetched.filter((url) => url.includes("/diff")),
	};
	cleanup();
	clearDiffScrollTarget(SESSION_ID);
	return outcome;
}

describe("a group header's edited file name", () =>
{
	it("opens the Changes of the file's repository at the file when its cached diff lists it, else the Files pane", async () =>
	{
		const click = (link: HTMLElement) => fireEvent.click(link);
		const pressEnter = (link: HTMLElement) =>
			fireEvent.keyDown(
				link,
				{
					key: "Enter",
				},
			);
		const commandClick = (link: HTMLElement) =>
			fireEvent.click(
				link,
				{
					metaKey: true,
				},
			);
		const inChanges =
		{
			name: "cache.ts",
			opened: [["changes"]],
			target:
			{
				filePath: "src/cache.ts",
				nonce: 1,
			},
			file: null,
			diffFetches: [],
		};
		expect(
			{
				clicked: await activate(
					{
						path: "src/cache.ts",
					},
					click,
				),
				entered: await activate(
					{
						path: "src/cache.ts",
					},
					pressEnter,
				),
				commandClicked: await activate(
					{
						path: "src/cache.ts",
					},
					commandClick,
				),
				unlisted: await activate(
					{
						path: "lib/src/cache.ts",
					},
					click,
				),
				fuzzy: await activate(
					{
						path: "lib/src/cache.ts",
						scope: "branch",
					},
					click,
				),
				inPeer: await activate(
					{
						path: "cache.ts",
						repo: "/repo/src",
					},
					click,
				),
				unlistedInPeer: await activate(
					{
						path: "other.ts",
						repo: "/repo/src",
					},
					click,
				),
			},
		).toStrictEqual(
			{
				clicked: inChanges,
				entered: inChanges,
				commandClicked:
				{
					name: "cache.ts",
					opened: [],
					target: undefined,
					file: null,
					diffFetches: [],
				},
				unlisted:
				{
					name: "cache.ts",
					opened: [["files"]],
					target: undefined,
					file:
					{
						path: FILE_PATH,
					},
					diffFetches: [],
				},
				fuzzy:
				{
					...inChanges,
					target:
					{
						filePath: "lib/src/cache.ts",
						nonce: 1,
						fuzzy: true,
					},
				},
				inPeer:
				{
					...inChanges,
					opened: [[changesTileId("/repo/src")]],
					target:
					{
						filePath: "cache.ts",
						nonce: 1,
						tileId: changesTileId("/repo/src"),
					},
				},
				unlistedInPeer:
				{
					name: "cache.ts",
					opened: [["files"]],
					target: undefined,
					file:
					{
						path: FILE_PATH,
					},
					diffFetches: [],
				},
			},
		);
	});
});
