// @vitest-environment jsdom

import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, fireEvent, render, waitFor} from "@testing-library/react";
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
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
import {handleFileRefsRequest} from "../src/lib/file-refs-handler";
import {DISABLED_REASON_ATTR, DISABLED_REASON_WRAPPER_ATTR, FILE_REF_BLOCK_REASONS} from "../src/lib/file-refs";
import {changesTileId, type DiffTileId, saveChangesScope} from "../src/lib/pane-layout";
import {processTranscript} from "../src/lib/transcript";
import {installLocalStorage} from "./fake-storage";
import {stubClaudeEvents} from "./helpers/fake-claude-events";
import {stubSettings} from "./helpers/fake-settings";

stubSettings();
stubClaudeEvents();

const SESSION_ID = "file-meta-diff";

/** Real folders, so the file-refs endpoint places each path itself: only the session's repository is a file root. */
const FIXTURE = realpathSync(mkdtempSync(join(tmpdir(), "file-meta-diff-")));
const REPO = join(FIXTURE, "repo");
const CWD = join(REPO, "src");
const PEER = join(FIXTURE, "peer");
const CONFIG_PATH = join(FIXTURE, "config.json");
const FILE_PATH = join(CWD, "cache.ts");
const PEER_FILE_PATH = join(PEER, "cache.ts");
mkdirSync(
	CWD,
	{
		recursive: true,
	},
);
mkdirSync(PEER);
writeFileSync(FILE_PATH, "");
writeFileSync(PEER_FILE_PATH, "");
writeFileSync(
	CONFIG_PATH,
	JSON.stringify(
		{
			file_roots: [REPO],
		},
	),
);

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

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
{
	const url = String(input);
	fetched.push(url);
	if (url !== "/api/file-refs") throw new Error(`unexpected fetch of ${url}`);
	return handleFileRefsRequest(
		new Request(
			"http://127.0.0.1:7526/api/file-refs",
			{
				method: "POST",
				body: String(init?.body),
			},
		),
		CONFIG_PATH,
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

afterAll(() =>
{
	rmSync(
		FIXTURE,
		{
			recursive: true,
		},
	);
});

const callsOn = (filePath: string) => [
	{
		id: "edit-1",
		name: "Edit",
		input:
		{
			file_path: filePath,
			old_string: "a",
			new_string: "b",
		},
	},
	{
		id: "read-1",
		name: "Read",
		input:
		{
			file_path: filePath,
		},
	},
];

function recordsOf(filePath: string)
{
	const calls = callsOn(filePath);
	return [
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
				content: calls.map((call) => (
				{
					type: "tool_use",
					...call,
				})),
			},
		},
		...calls.map(({id}) => (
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
}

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
	editedFile?: string;
	/** The scopes and the diff arrive once the file name is drawn, not before. */
	late?: boolean;
}

/** Draws the turn in a session whose cwd is below the repository root. */
function draw({path, scope = "uncommitted", repo, editedFile = FILE_PATH, late = false}: CachedDiff)
{
	openPane.mockClear();
	const tileId: DiffTileId = repo === undefined ? "changes" : changesTileId(repo);
	saveChangesScope(SESSION_ID, tileId, scope);
	const client = new QueryClient();
	const cacheDiff = () =>
	{
		client.setQueryData(
			sessionDiffQueryOptions(
				SESSION_ID,
				scope,
				{
					repo,
				},
			).queryKey,
			diffOf(path, scope, repo ?? REPO),
		);
		client.setQueryData(
			sessionDiffScopesQueryOptions(SESSION_ID).queryKey,
			{
				kind: "no-git",
				repos: [
					{
						root: REPO,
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
	};
	if (!late) cacheDiff();
	const {lines, toolResultMap} = processTranscript(recordsOf(editedFile));
	const {container} = render(
		<QueryClientProvider client={client}>
			<PaneHostContext.Provider value={HOST}>
				<SessionFileRefs
					sessionId={SESSION_ID}
					cwd={CWD}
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
	return {
		container,
		cacheDiff,
	};
}

async function findInHeader(container: HTMLElement, selector: string): Promise<HTMLElement>
{
	return waitFor(() =>
	{
		const found = container.querySelector<HTMLElement>(`[id$=-meta] > ${selector}`);
		if (found === null) throw new Error(`no ${selector} in the group header`);
		return found;
	});
}

const BLOCKED_NAME = `[${DISABLED_REASON_WRAPPER_ATTR}]`;

/** Activates the group header's file link. */
async function activate(cached: CachedDiff, act: (link: HTMLElement) => void)
{
	const {container, cacheDiff} = draw(cached);
	if (cached.late === true)
	{
		await findInHeader(container, BLOCKED_NAME);
		cacheDiff();
	}
	const link = await findInHeader(container, "[data-file-ref]");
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

/** What the group header shows for a file it can't open. */
async function blocked(cached: CachedDiff)
{
	const {container} = draw(cached);
	const name = await findInHeader(container, BLOCKED_NAME);
	const outcome =
	{
		name: name.querySelector("bdi")?.textContent,
		reason: name.querySelector(`[${DISABLED_REASON_ATTR}]`)?.textContent,
		links: container.querySelectorAll("[id$=-meta] [data-file-ref]").length,
		diffFetches: fetched.filter((url) => url.includes("/diff")),
	};
	cleanup();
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
		const inPeerChanges =
		{
			name: "cache.ts",
			opened: [[changesTileId(PEER)]],
			target:
			{
				filePath: "cache.ts",
				nonce: 1,
				tileId: changesTileId(PEER),
			},
			file: null,
			diffFetches: [],
		};
		const outsideFileRoots =
		{
			name: "cache.ts",
			reason: FILE_REF_BLOCK_REASONS.outside_roots,
			links: 0,
			diffFetches: [],
		};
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
				inNestedRepo: await activate(
					{
						path: "cache.ts",
						repo: CWD,
					},
					click,
				),
				unlistedInNestedRepo: await activate(
					{
						path: "other.ts",
						repo: CWD,
					},
					click,
				),
				outsideFileRoots: await activate(
					{
						path: "cache.ts",
						repo: PEER,
						editedFile: PEER_FILE_PATH,
					},
					click,
				),
				outsideFileRootsLoadedLate: await activate(
					{
						path: "cache.ts",
						repo: PEER,
						editedFile: PEER_FILE_PATH,
						late: true,
					},
					click,
				),
				unlistedOutsideFileRoots: await blocked(
					{
						path: "other.ts",
						repo: PEER,
						editedFile: PEER_FILE_PATH,
					},
				),
				unloadedOutsideFileRoots: await blocked(
					{
						path: "cache.ts",
						repo: PEER,
						editedFile: PEER_FILE_PATH,
						late: true,
					},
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
				inNestedRepo:
				{
					...inChanges,
					opened: [[changesTileId(CWD)]],
					target:
					{
						filePath: "cache.ts",
						nonce: 1,
						tileId: changesTileId(CWD),
					},
				},
				unlistedInNestedRepo:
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
				outsideFileRoots: inPeerChanges,
				outsideFileRootsLoadedLate: inPeerChanges,
				unlistedOutsideFileRoots: outsideFileRoots,
				unloadedOutsideFileRoots: outsideFileRoots,
			},
		);
	});
});
