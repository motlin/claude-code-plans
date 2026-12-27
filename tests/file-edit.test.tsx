// @vitest-environment jsdom

import {mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {EditorView} from "@codemirror/view";
import {focusManager, QueryClient, QueryClientProvider} from "@tanstack/react-query";
import
{
	createBrowserHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {act, cleanup, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import type {ReactElement} from "react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {watchVisibleDiff} from "../src/lib/diff-auto-refresh";

import {FileView} from "../src/components/files/file-view";
import {requestFilesFocus} from "../src/components/panes/files-filter-focus";
import {FilesPaneView} from "../src/components/panes/files-pane";
import {FilesPaneShortcut} from "../src/components/panes/files-pane-shortcut";
import {PanePagesContext, type PanePagesApi, type PublishedPages} from "../src/components/panes/pane-pages-context";
import {registerPane} from "../src/components/panes/pane-registry";
import {TileHost} from "../src/components/panes/tile-host";
import {SessionPaneControls} from "../src/components/session-pane-controls";
import {SessionRespondingContext} from "../src/components/session-responding-context";
import {SettingsProvider} from "../src/components/settings-provider";
import {ToastProvider} from "../src/components/toast";
import {decodeFilePath, encodeFilePath} from "../src/lib/api/file";
import {SettingsResponse} from "../src/lib/api/settings";
import
{
	EMPTY_EDIT_GUARD,
	editGuardReducer,
	editableMarkdownTarget,
	leavesSessionPage,
	mtimeEtag,
} from "../src/lib/file-edit";
import {writeClipboardText} from "../src/lib/clipboard";
import {requestFileOpen} from "../src/lib/file-open-requests";
import {keepEditingFocus} from "../src/lib/keep-editing-focus";
import type {FileTabsState} from "../src/lib/file-tabs";
import type {SessionFiles} from "../src/lib/session-files";
import {Route as PlanDetailRoute} from "../src/routes/api/plans.$filename";
import {Route as SettingsRoute} from "../src/routes/api/settings";
import {Route as SettingsFileRoute} from "../src/routes/api/settings.$filename";
import {Route as MemoryDetailRoute} from "../src/routes/api/projects.$id.memories.$filename";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {installLocalStorage} from "./fake-storage";
import {pressEditorKey} from "./helpers/editor-key";
import {showLazyChunks} from "./helpers/lazy-chunks";
import {recordDownloads} from "./helpers/record-downloads";

const mockedHome = vi.hoisted(() => (
{
	path: "",
}));

vi.mock("node:os", async () => (
{
	...(await vi.importActual<typeof import("node:os")>("node:os")),
	homedir: () => mockedHome.path,
}));

vi.mock("@mdxeditor/editor", async () => import("./helpers/fake-mdx-editor"));
vi.mock("../src/lib/rich-markdown", () => (
{
	contentPlugins: () => [],
	holdsMarkdown: () => true,
}));

vi.mock("../src/lib/clipboard", () => (
{
	writeClipboardText: vi.fn<typeof import("../src/lib/clipboard").writeClipboardText>(async () =>
		Promise.resolve(true),
	),
}));

vi.mock("../src/hooks/use-shiki", async (importOriginal) => (
{
	...(await importOriginal<typeof import("../src/hooks/use-shiki")>()),
	useHighlightedLines: () => null,
}));

const PLAN_PATH = "/home/alice/.claude/plans/alpha-plan.md";
const MEMORY_PATH = "/home/alice/.claude/projects/-home-alice-proj/memory/notes.md";
const README_PATH = "/home/alice/proj/README.md";
const SOURCE_PATH = "/home/alice/proj/src/app.ts";
const PLAN_MTIME = "2026-09-01T10:00:00.123Z";
const SAVED_MTIME = "2026-09-01T10:05:00.456Z";

describe("editableMarkdownTarget", () =>
{
	it("maps plan and memory markdown to their save APIs and leaves other files read-only", () =>
	{
		expect(
			[
				PLAN_PATH,
				MEMORY_PATH,
				"/home/alice/.claude/plans/nested/deep.md",
				"/home/alice/.claude/plans/notes.txt",
				"/home/alice/.claude/projects/-home-alice-proj/notes.md",
				README_PATH,
			].map((path) => editableMarkdownTarget(path)),
		).toStrictEqual([
			{
				kind: "plan",
				url: "/api/plans/alpha-plan",
			},
			{
				kind: "memory",
				url: "/api/projects/-home-alice-proj/memories/notes",
			},
			null,
			null,
			null,
			null,
		]);
	});
});

describe("editGuardReducer", () =>
{
	const tabs: FileTabsState =
	{
		tabs: [
			{
				path: PLAN_PATH,
				preview: false,
			},
			{
				path: README_PATH,
				preview: false,
			},
		],
		active: PLAN_PATH,
	};
	const dirty = editGuardReducer(
		EMPTY_EDIT_GUARD,
		{
			type: "dirty",
			path: PLAN_PATH,
			dirty: true,
		},
	).state;

	it("forwards every tab action while nothing is dirty", () =>
	{
		const action =
		{
			type: "reveal",
			path: README_PATH,
		} as const;
		expect(
			editGuardReducer(
				EMPTY_EDIT_GUARD,
				{
					type: "request",
					action,
					tabs,
				},
			),
		).toStrictEqual(
			{
				state: EMPTY_EDIT_GUARD,
				forward: action,
			},
		);
	});

	it("holds actions that leave or close the dirty tab and forwards the rest", () =>
	{
		const actions = [
			{
				type: "reveal",
				path: README_PATH,
			},
			{
				type: "open",
				path: "/home/alice/proj/other.ts",
				pin: false,
			},
			{
				type: "close",
				path: PLAN_PATH,
			},
			{
				type: "close",
				path: README_PATH,
			},
			{
				type: "pin",
				path: PLAN_PATH,
			},
			{
				type: "move",
				path: PLAN_PATH,
				delta: 1,
			},
			{
				type: "open",
				path: PLAN_PATH,
				pin: true,
			},
			{
				type: "deactivate",
			},
			{
				type: "close-many",
				paths: [README_PATH, PLAN_PATH],
				show: null,
			},
			{
				type: "close-many",
				paths: [README_PATH],
				show: null,
			},
			{
				type: "return",
				path: README_PATH,
			},
		] as const;
		expect(
			actions.map((action) =>
			{
				const result = editGuardReducer(
					dirty,
					{
						type: "request",
						action,
						tabs,
					},
				);
				return {
					held: result.state.pending !== null,
					forwarded: result.forward !== null,
				};
			}),
		).toStrictEqual([
			{
				held: true,
				forwarded: false,
			},
			{
				held: true,
				forwarded: false,
			},
			{
				held: true,
				forwarded: false,
			},
			{
				held: false,
				forwarded: true,
			},
			{
				held: false,
				forwarded: true,
			},
			{
				held: false,
				forwarded: true,
			},
			{
				held: false,
				forwarded: true,
			},
			{
				held: true,
				forwarded: false,
			},
			{
				held: true,
				forwarded: false,
			},
			{
				held: false,
				forwarded: true,
			},
			{
				held: false,
				forwarded: true,
			},
		]);
	});

	it("Discard forwards the held action and forgets the edits; Keep editing drops it", () =>
	{
		const action =
		{
			type: "reveal",
			path: README_PATH,
		} as const;
		const held = editGuardReducer(
			dirty,
			{
				type: "request",
				action,
				tabs,
			},
		).state;
		expect(
			{
				discard: editGuardReducer(
					held,
					{
						type: "discard",
					},
				),
				keep: editGuardReducer(
					held,
					{
						type: "keepEditing",
					},
				),
			},
		).toStrictEqual(
			{
				discard:
				{
					state: EMPTY_EDIT_GUARD,
					forward: action,
				},
				keep:
				{
					state:
					{
						dirtyPath: PLAN_PATH,
						pending: null,
					},
					forward: null,
				},
			},
		);
	});

	it("holds a close of the pane only with unsaved edits, and keeps the first held action until it is answered", () =>
	{
		const closePane =
		{
			type: "closePane",
		} as const;
		const request = (path: string, pin: boolean) =>
			(
			{
				type: "request",
				action:
				{
					type: "open",
					path,
					pin,
				},
				tabs,
			}) as const;
		const closing = editGuardReducer(dirty, closePane);
		const opening = editGuardReducer(dirty, request(README_PATH, false)).state;
		expect(
			{
				clean: editGuardReducer(EMPTY_EDIT_GUARD, closePane),
				closing,
				openWhileClosing: editGuardReducer(closing.state, request(README_PATH, false)),
				closeWhileOpening: editGuardReducer(opening, closePane),
				otherWhileOpening: editGuardReducer(opening, request(SOURCE_PATH, false)),
				pinWhileOpening: editGuardReducer(opening, request(README_PATH, true)),
				discard: editGuardReducer(
					closing.state,
					{
						type: "discard",
					},
				),
			},
		).toStrictEqual(
			{
				clean:
				{
					state: EMPTY_EDIT_GUARD,
					forward: null,
				},
				closing:
				{
					state:
					{
						dirtyPath: PLAN_PATH,
						pending:
						{
							type: "close-pane",
						},
					},
					forward: null,
				},
				openWhileClosing: closing,
				closeWhileOpening:
				{
					state: opening,
					forward: null,
				},
				otherWhileOpening:
				{
					state: opening,
					forward: null,
				},
				// A double click's second open pins the file its first one asked for.
				pinWhileOpening:
				{
					state:
					{
						dirtyPath: PLAN_PATH,
						pending:
						{
							type: "open",
							path: README_PATH,
							pin: true,
						},
					},
					forward: null,
				},
				discard:
				{
					state: EMPTY_EDIT_GUARD,
					forward: null,
				},
			},
		);
	});

	it("a clean report from another path leaves the dirty path alone", () =>
	{
		expect(
			{
				other: editGuardReducer(
					dirty,
					{
						type: "dirty",
						path: README_PATH,
						dirty: false,
					},
				).state,
				same: editGuardReducer(
					dirty,
					{
						type: "dirty",
						path: PLAN_PATH,
						dirty: false,
					},
				).state,
			},
		).toStrictEqual(
			{
				other:
				{
					dirtyPath: PLAN_PATH,
					pending: null,
				},
				same: EMPTY_EDIT_GUARD,
			},
		);
	});
});

describe("leavesSessionPage", () =>
{
	it("asks only for a push or a step back that takes the panes of the session off the page", () =>
	{
		const page = (routeId: string, id?: string, search: object = {}) => (
		{
			routeId,
			params:
				id === undefined
					? {}
					:
						{
							id,
						},
			search,
		});
		const resolveSessionId = (routeId: string) =>
			routeId === "session_alias" ? "s1" : routeId.startsWith("session_") ? null : routeId;
		const session = (id: string, search?: object) => page("/session/$id", id, search);
		const actions = (next: ReturnType<typeof page>, current = session("s1")) =>
			(["PUSH", "BACK", "REPLACE", "FORWARD", "GO"] as const).filter((action) =>
				leavesSessionPage(
					{
						action,
						current,
						next,
						sessionId: "s1",
						resolveSessionId,
					},
				),
			);
		expect(
			{
				otherSession: actions(session("s2")),
				home: actions(page("/")),
				subagents: actions(page("/session/$id_/subagents", "s1")),
				source: actions(page("/session/$id_/source/$uuid", "s1")),
				terminalView: actions(
					session(
						"s1",
						{
							view: "terminal",
						},
					),
				),
				unresolvedAlias: actions(session("session_unknown")),
				terminalPane: actions(
					session(
						"s1",
						{
							pane: "terminal",
						},
					),
				),
				resolvedAlias: actions(session("session_alias")),
				sameUnresolvedId: actions(session("session_unknown"), session("session_unknown")),
				fromAnotherSession: actions(page("/"), session("s2")),
				fromAnotherPage: actions(session("s2"), page("/")),
			},
		).toStrictEqual(
			{
				otherSession: ["PUSH", "BACK"],
				home: ["PUSH", "BACK"],
				subagents: ["PUSH", "BACK"],
				source: ["PUSH", "BACK"],
				terminalView: ["PUSH", "BACK"],
				unresolvedAlias: ["PUSH", "BACK"],
				terminalPane: [],
				resolvedAlias: [],
				sameUnresolvedId: [],
				fromAnotherSession: [],
				fromAnotherPage: [],
			},
		);
	});
});

describe("keepEditingFocus", () =>
{
	it("picks the editor in the viewer unless the asker had the focus ring or the pane is out of sight", () =>
	{
		const pane = document.createElement("div");
		const viewer = document.createElement("div");
		const editor = document.createElement("textarea");
		pane.append(viewer);
		const withoutEditor = keepEditingFocus(false, viewer);
		viewer.append(editor);
		const shown = [keepEditingFocus(false, viewer), keepEditingFocus(true, viewer), keepEditingFocus(false, null)];
		// Files behind another side panel tab.
		pane.hidden = true;
		const behindTab = keepEditingFocus(false, viewer);
		pane.hidden = false;
		pane.setAttribute("inert", "");
		const inert = keepEditingFocus(false, viewer);
		expect([withoutEditor, ...shown, behindTab, inert]).toStrictEqual([viewer, editor, null, null, null, null]);
	});
});

describe("save API disk-conflict check", () =>
{
	type RouteHandler = (context: {
		params:
		{
			filename: string;
			id?: string;
		};
		request: Request;
	}) => Promise<Response>;

	function serverHandlers(route: unknown): Record<"GET" | "PUT", RouteHandler>
	{
		return (
			route as
			{
				options:
				{
					server:
					{
						handlers: Record<"GET" | "PUT", RouteHandler>;
					};
				};
			}
		).options.server.handlers;
	}

	function putHandler(route: unknown): RouteHandler
	{
		return serverHandlers(route).PUT;
	}

	let fixture: string;
	let planFile: string;
	let memoryFile: string;

	beforeEach(() =>
	{
		fixture = mkdtempSync(join(tmpdir(), "file-edit-test-"));
		mockedHome.path = fixture;
		mkdirSync(
			join(fixture, ".claude", "plans"),
			{
				recursive: true,
			},
		);
		mkdirSync(
			join(fixture, ".claude", "projects", "alice-project", "memory"),
			{
				recursive: true,
			},
		);
		planFile = join(fixture, ".claude", "plans", "alpha.md");
		memoryFile = join(fixture, ".claude", "projects", "alice-project", "memory", "notes.md");
		writeFileSync(planFile, "# Alpha\n");
		writeFileSync(memoryFile, "# Notes\n");
	});

	afterEach(() =>
	{
		rmSync(
			fixture,
			{
				recursive: true,
				force: true,
			},
		);
	});

	function put(body: string, ifMatch?: string): Request
	{
		return new Request(
			"http://localhost/api/x",
			{
				method: "PUT",
				headers:
				{
					"Content-Type": "text/plain",
					Origin: "http://localhost",
					"Sec-Fetch-Site": "same-origin",
					...(ifMatch === undefined
						? {}
						:
							{
								"If-Match": ifMatch,
							}),
				},
				body,
			},
		);
	}

	it("refuses a plan save whose If-Match no longer matches the file's mtime", async () =>
	{
		const response = await putHandler(PlanDetailRoute)(
			{
				params:
				{
					filename: "alpha",
				},
				request: put("# Mine\n", '"1"'),
			},
		);
		const etag = mtimeEtag(statSync(planFile).mtime);
		expect(
			{
				status: response.status,
				body: await response.json(),
				etag: response.headers.get("ETag"),
				disk: readFileSync(planFile, "utf8"),
			},
		).toStrictEqual(
			{
				status: 409,
				body:
				{
					reason: "conflict",
					etag,
				},
				etag,
				disk: "# Alpha\n",
			},
		);
	});

	it("refuses a save to a plan deleted on disk as missing, and recreates it without If-Match", async () =>
	{
		const etag = mtimeEtag(statSync(planFile).mtime);
		rmSync(planFile);
		const missing = await putHandler(PlanDetailRoute)(
			{
				params:
				{
					filename: "alpha",
				},
				request: put("# Mine\n", etag),
			},
		);
		const missingResult =
		{
			status: missing.status,
			body: await missing.json(),
			etag: missing.headers.get("ETag"),
		};
		const forced = await putHandler(PlanDetailRoute)(
			{
				params:
				{
					filename: "alpha",
				},
				request: put("# Mine\n"),
			},
		);
		expect(
			{
				missing: missingResult,
				forced: forced.status,
				disk: readFileSync(planFile, "utf8"),
			},
		).toStrictEqual(
			{
				missing:
				{
					status: 409,
					body:
					{
						reason: "missing",
					},
					etag: null,
				},
				forced: 200,
				disk: "# Mine\n",
			},
		);
	});

	it("refuses a memory save outside the memory directory as denied", async () =>
	{
		const response = await putHandler(MemoryDetailRoute)(
			{
				params:
				{
					id: "alice-project",
					filename: "../x",
				},
				request: put("# Escaped\n"),
			},
		);
		expect(
			{
				status: response.status,
				body: await response.json(),
			},
		).toStrictEqual(
			{
				status: 403,
				body:
				{
					reason: "denied",
				},
			},
		);
	});

	it("saves a plan byte for byte when If-Match matches, and returns the new ETag", async () =>
	{
		const response = await putHandler(PlanDetailRoute)(
			{
				params:
				{
					filename: "alpha",
				},
				request: put("\uFEFF# Mine\r\n", mtimeEtag(statSync(planFile).mtime)),
			},
		);
		expect(
			{
				status: response.status,
				etag: response.headers.get("ETag"),
				disk: readFileSync(planFile, "utf8"),
			},
		).toStrictEqual(
			{
				status: 200,
				etag: mtimeEtag(statSync(planFile).mtime),
				disk: "\uFEFF# Mine\r\n",
			},
		);
	});

	it("overrides without If-Match", async () =>
	{
		const response = await putHandler(PlanDetailRoute)(
			{
				params:
				{
					filename: "alpha",
				},
				request: put("# Forced\n"),
			},
		);
		expect([response.status, readFileSync(planFile, "utf8")]).toStrictEqual([200, "# Forced\n"]);
	});

	it("refuses a stale memory save and accepts a current one", async () =>
	{
		const handler = putHandler(MemoryDetailRoute);
		const params =
		{
			id: "alice-project",
			filename: "notes",
		};
		const stale = await handler(
			{
				params,
				request: put("# Stale\n", '"1"'),
			},
		);
		const staleDisk = readFileSync(memoryFile, "utf8");
		const current = await handler(
			{
				params,
				request: put("\uFEFF# Fresh\r\n", mtimeEtag(statSync(memoryFile).mtime)),
			},
		);
		expect(
			{
				stale: [stale.status, staleDisk],
				current: [current.status, readFileSync(memoryFile, "utf8")],
				etag: current.headers.get("ETag"),
			},
		).toStrictEqual(
			{
				stale: [409, "# Notes\n"],
				current: [200, "\uFEFF# Fresh\r\n"],
				etag: mtimeEtag(statSync(memoryFile).mtime),
			},
		);
	});

	it("keeps a settings file's byte order mark and CRLF, and leaves it alone when nothing changed or it is not JSON", async () =>
	{
		const settingsFile = join(fixture, ".claude", "settings.json");
		const disk = '\uFEFF{\r\n  "model": "opus"\r\n}\r\n';
		writeFileSync(settingsFile, disk);
		utimesSync(settingsFile, new Date(1000), new Date(1000));
		const loaded = await serverHandlers(SettingsRoute).GET(
			{
				params:
				{
					filename: "",
				},
				request: new Request("http://localhost/api/settings"),
			},
		);
		const [file] = SettingsResponse.parse(await loaded.json());
		const save = async (filename: string, body: string) =>
			(
				await putHandler(SettingsFileRoute)(
					{
						params:
						{
							filename,
						},
						request: put(body),
					},
				)
			).status;

		const untouched =
		{
			status: await save("settings.json", file!.content),
			mtimeMs: statSync(settingsFile).mtimeMs,
			disk: readFileSync(settingsFile, "utf8"),
		};
		const edited =
		{
			status: await save("settings.json", '{"model":"haiku"}'),
			disk: readFileSync(settingsFile, "utf8"),
		};
		const created =
		{
			status: await save("settings.local.json", '\uFEFF{"model":"haiku"}'),
			disk: readFileSync(join(fixture, ".claude", "settings.local.json"), "utf8"),
		};
		writeFileSync(settingsFile, "{not json");
		const reloaded = await serverHandlers(SettingsRoute).GET(
			{
				params:
				{
					filename: "",
				},
				request: new Request("http://localhost/api/settings"),
			},
		);
		const invalid =
		{
			file: SettingsResponse.parse(await reloaded.json())[0],
			status: await save("settings.json", '{"model":"haiku"}'),
			disk: readFileSync(settingsFile, "utf8"),
		};
		expect(
			{
				file,
				untouched,
				edited,
				created,
				invalid,
			},
		).toStrictEqual(
			{
				file:
				{
					filename: "settings.json",
					path: settingsFile,
					exists: true,
					content: '{\n  "model": "opus"\n}',
					error: null,
				},
				untouched:
				{
					status: 200,
					mtimeMs: 1000,
					disk,
				},
				edited:
				{
					status: 200,
					disk: '\uFEFF{\r\n  "model": "haiku"\r\n}\r\n',
				},
				created:
				{
					status: 200,
					disk: '\uFEFF{\n  "model": "haiku"\n}\n',
				},
				invalid:
				{
					file:
					{
						filename: "settings.json",
						path: settingsFile,
						exists: true,
						content: "",
						error: "settings.json is not valid JSON",
					},
					status: 422,
					disk: "{not json",
				},
			},
		);
	});
});

interface Put
{
	url: string;
	ifMatch: string | null;
	body: string;
}

let fileContents: Map<string, string>;
let puts: Put[];
/** Replies to the next PUTs in order (any PUT, plan or source); a missing reply saves. */
let putReplies: (() => Response | Promise<Response>)[];
/** Files the GET reports as writable by the source editor, and those whose decode was lossy. */
let writablePaths: Set<string>;
let lossyPaths: Set<string>;
const SOURCE_ETAG = '"1000"';
const SOURCE_SAVED_ETAG = '"2000"';

function stubFetch(): void
{
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string, init?: RequestInit) =>
		{
			const url = new URL(input, "http://localhost");
			if (url.pathname.startsWith("/api/file/"))
			{
				const path = decodeFilePath(url.pathname.slice("/api/file/".length)) ?? "";
				if (init?.method === "PUT")
				{
					puts.push(
						{
							url: path,
							ifMatch: new Headers(init.headers).get("If-Match"),
							body: String(init.body),
						},
					);
					const sourceReply = putReplies.shift();
					if (sourceReply) return sourceReply();
					fileContents.set(path, String(init.body));
					return Promise.resolve(
						new Response(
							null,
							{
								status: 204,
								headers:
								{
									ETag: SOURCE_SAVED_ETAG,
								},
							},
						),
					);
				}
				const content = fileContents.get(path);
				if (content === undefined)
					return Promise.resolve(
						Response.json(
							{
								error: "missing",
							},
							{
								status: 404,
							},
						),
					);
				return Promise.resolve(
					Response.json(
						{
							content,
							path,
							...(writablePaths.has(path)
								?
									{
										etag: SOURCE_ETAG,
										writable: true,
										lossy: lossyPaths.has(path),
									}
								: {}),
						},
					),
				);
			}
			if (url.pathname === "/api/plans/alpha-plan" && (init?.method ?? "GET") === "GET")
			{
				return Promise.resolve(
					Response.json(
						{
							markdown: fileContents.get(PLAN_PATH),
							mtime: PLAN_MTIME,
							title: "Alpha plan",
						},
					),
				);
			}
			if (url.pathname === "/api/plans/alpha-plan" && init?.method === "PUT")
			{
				const headers = new Headers(init.headers);
				puts.push(
					{
						url: url.pathname,
						ifMatch: headers.get("If-Match"),
						body: String(init.body),
					},
				);
				const planReply = putReplies.shift();
				if (planReply) return planReply();
				return Promise.resolve(
					Response.json(
						{
							title: "Alpha plan",
						},
						{
							headers:
							{
								ETag: mtimeEtag(new Date(SAVED_MTIME)),
							},
						},
					),
				);
			}
			return Promise.resolve(
				Response.json(
					{
						error: "unexpected",
					},
					{
						status: 500,
					},
				),
			);
		}),
	);
}

function refusal(status: number, body: object): () => Response
{
	return () =>
		Response.json(
			body,
			{
				status,
			},
		);
}

const CONFLICT_ETAG = '"2"';
const CONFLICT = refusal(
	409,
	{
		reason: "conflict",
		etag: CONFLICT_ETAG,
	},
);
const MISSING = refusal(
	409,
	{
		reason: "missing",
	},
);
const DENIED = refusal(
	403,
	{
		reason: "denied",
	},
);
const WRITE_FAILED = refusal(
	500,
	{
		error: "boom",
	},
);

function banner():
{
	kind: string | undefined;
	text: string | null;
	buttons: (string | null)[];
} | null
{
	const alert = document.querySelector<HTMLElement>("[data-save-error]");
	if (alert === null) return null;
	return {
		kind: alert.dataset["saveError"],
		text: alert.querySelector("span")?.textContent ?? null,
		buttons: [...alert.querySelectorAll("button")].map((button) => button.textContent),
	};
}

function toastTexts(): (string | null)[]
{
	return [...document.querySelectorAll("[data-toast]")].map((toast) => toast.textContent);
}

function clickBannerButton(name: string): void
{
	const alert = document.querySelector<HTMLElement>("[data-save-error]");
	if (alert === null) throw new Error("no save banner");
	fireEvent.click(
		within(alert).getByRole(
			"button",
			{
				name,
			},
		),
	);
}

async function flush(): Promise<void>
{
	await act(async () =>
	{
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

beforeEach(() =>
{
	fileContents = new Map([
		[PLAN_PATH, "# Alpha plan\n\nFirst draft.\n"],
		[README_PATH, "# Readme\n"],
	]);
	puts = [];
	putReplies = [];
	writablePaths = new Set();
	lossyPaths = new Set();
	stubFetch();
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
});

function renderView(props: Parameters<typeof FileView>[0])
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
	return render(
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				<FileView {...props} />
			</ToastProvider>
		</QueryClientProvider>,
	);
}

async function startEditing(): Promise<HTMLTextAreaElement>
{
	fireEvent.click(
		await screen.findByRole(
			"button",
			{
				name: "Edit",
			},
		),
	);
	await showLazyChunks();
	return await screen.findByRole(
		"textbox",
		{
			name: "Markdown editor",
		},
	);
}

/** ⌘S in the Markdown editor; the CodeMirror source editor takes `pressEditorKey(contentDOM, "s")`. */
function pressSave(target: Element): void
{
	fireEvent.keyDown(
		target,
		{
			key: "s",
			code: "KeyS",
			metaKey: true,
		},
	);
}

/** Whether reloading or closing the tab now would ask "Leave site?". */
function unloadAsks(): boolean
{
	const event = new Event(
		"beforeunload",
		{
			cancelable: true,
		},
	);
	window.dispatchEvent(event);
	return event.defaultPrevented;
}

describe("FileView editing", () =>
{
	beforeEach(() =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
		);
	});

	it("offers Edit only for plan and memory markdown", async () =>
	{
		renderView(
			{
				path: README_PATH,
			},
		);
		await screen.findByText("Readme");
		expect(
			screen.queryByRole(
				"button",
				{
					name: "Edit",
				},
			),
		).toBeNull();
	});

	it("Edit swaps in the editor, reports the start and dirtiness, and ⌘S saves with If-Match", async () =>
	{
		const onEditStart = vi.fn<() => void>();
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		renderView(
			{
				path: PLAN_PATH,
				onEditStart,
				onDirtyChange,
			},
		);
		await screen.findByText("First draft.");
		const editor = await startEditing();
		const startedWith = editor.value;
		const unloadAsked = [unloadAsks()];
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "# Alpha plan\n\nSecond draft.\n",
				},
			},
		);
		unloadAsked.push(unloadAsks());
		pressSave(editor);
		await waitFor(() =>
		{
			expect(puts).toHaveLength(1);
		});
		await flush();
		unloadAsked.push(unloadAsks());

		expect(
			{
				startedWith,
				editStarts: onEditStart.mock.calls.length,
				dirty: onDirtyChange.mock.calls.map(([dirty]) => dirty),
				unloadAsked,
				puts,
				stillEditing:
					screen.queryByRole(
						"textbox",
						{
							name: "Markdown editor",
						},
					) !== null,
			},
		).toStrictEqual(
			{
				startedWith: "# Alpha plan\n\nFirst draft.\n",
				editStarts: 1,
				dirty: [true, false],
				unloadAsked: [false, true, false],
				puts: [
					{
						url: "/api/plans/alpha-plan",
						ifMatch: mtimeEtag(new Date(PLAN_MTIME)),
						body: "# Alpha plan\n\nSecond draft.\n",
					},
				],
				stillEditing: true,
			},
		);
	});

	it("keeps a plan's byte order mark and CRLF, and stays clean when the text is typed back", async () =>
	{
		fileContents.set(PLAN_PATH, "\uFEFF# Alpha plan\r\n\r\nFirst draft.\r\n");
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		renderView(
			{
				path: PLAN_PATH,
				onDirtyChange,
			},
		);
		const editor = await startEditing();
		const type = (value: string) =>
			fireEvent.change(
				editor,
				{
					target:
					{
						value,
					},
				},
			);
		type("# Alpha plan\n\nSecond draft.\n");
		type("# Alpha plan\n\nFirst draft.\n");
		pressSave(editor);
		await flush();
		const untouched = [...puts];
		type("# Alpha plan\n\nThird draft.\n");
		pressSave(editor);
		await flush();

		expect(
			{
				untouched,
				bodies: puts.map((put) => put.body),
				dirty: onDirtyChange.mock.calls.map(([dirty]) => dirty),
			},
		).toStrictEqual(
			{
				untouched: [],
				bodies: ["\uFEFF# Alpha plan\r\n\r\nThird draft.\r\n"],
				dirty: [true, false, true, false],
			},
		);
	});

	it("draws upstream's ghost Edit and Cancel and secondary Save, with a clean Save disabled", async () =>
	{
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		const edit = cdsButtonAnatomy(
			await screen.findByRole(
				"button",
				{
					name: "Edit",
				},
			),
		);
		await startEditing();
		const save = screen.getByRole(
			"button",
			{
				name: "Save",
			},
		);

		expect(
			{
				edit,
				disabled: save.hasAttribute("disabled"),
				cancel: cdsButtonAnatomy(
					screen.getByRole(
						"button",
						{
							name: "Cancel",
						},
					),
				),
				save: cdsButtonAnatomy(save),
			},
		).toStrictEqual(
			{
				edit: restingCdsButton("ghost", "", "default", undefined, true),
				disabled: true,
				cancel: restingCdsButton("ghost", "Cancel"),
				save: restingCdsButton("secondary", "Save"),
			},
		);
	});

	it("a second save sends the ETag the first save returned", async () =>
	{
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		const editor = await startEditing();
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "one",
				},
			},
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Save",
				},
			),
		);
		await waitFor(() =>
		{
			expect(puts).toHaveLength(1);
		});
		await flush();
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "two",
				},
			},
		);
		pressSave(editor);
		await waitFor(() =>
		{
			expect(puts).toHaveLength(2);
		});
		expect(puts.map((put) => put.ifMatch)).toStrictEqual([
			mtimeEtag(new Date(PLAN_MTIME)),
			mtimeEtag(new Date(SAVED_MTIME)),
		]);
	});

	async function editAndSave(text: string): Promise<HTMLTextAreaElement>
	{
		const editor = await startEditing();
		fireEvent.change(
			editor,
			{
				target:
				{
					value: text,
				},
			},
		);
		pressSave(editor);
		await waitFor(() =>
		{
			expect(banner()).not.toBeNull();
		});
		return editor;
	}

	it("a 409 conflict shows upstream's save banner; Override re-guards with disk's current ETag", async () =>
	{
		putReplies = [CONFLICT];
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		await editAndSave("mine");
		const shown = banner();
		const dialog = screen.queryByRole("alertdialog");
		clickBannerButton("Override");
		await waitFor(() =>
		{
			expect(puts).toHaveLength(2);
		});
		await flush();
		expect(
			{
				shown,
				dialog,
				ifMatch: puts.map((put) => put.ifMatch),
				after: banner(),
				toasts: toastTexts(),
			},
		).toStrictEqual(
			{
				shown:
				{
					kind: "conflict",
					text: "This file changed on disk since you started editing.",
					buttons: ["Discard", "Override"],
				},
				dialog: null,
				ifMatch: [mtimeEtag(new Date(PLAN_MTIME)), CONFLICT_ETAG],
				after: null,
				toasts: [],
			},
		);
	});

	it("Discard in the banner resets the editor to the saved text and stays editing", async () =>
	{
		putReplies = [CONFLICT];
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		renderView(
			{
				path: PLAN_PATH,
				onDirtyChange,
			},
		);
		await editAndSave("mine");
		clickBannerButton("Discard");
		await flush();
		expect(
			{
				banner: banner(),
				editor: screen.getByRole<HTMLTextAreaElement>(
					"textbox",
					{
						name: "Markdown editor",
					},
				).value,
				toolbar:
					screen.queryByRole(
						"button",
						{
							name: "Save",
						},
					) !== null,
				dirty: onDirtyChange.mock.calls.at(-1),
				puts: puts.length,
			},
		).toStrictEqual(
			{
				banner: null,
				editor: "# Alpha plan\n\nFirst draft.\n",
				toolbar: true,
				dirty: [false],
				puts: 1,
			},
		);
	});

	it("a deleted file offers Save anyway, which writes without If-Match", async () =>
	{
		putReplies = [MISSING];
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		await editAndSave("mine");
		const shown = banner();
		clickBannerButton("Save anyway");
		await waitFor(() =>
		{
			expect(puts).toHaveLength(2);
		});
		expect(
			{
				shown,
				ifMatch: puts.map((put) => put.ifMatch),
			},
		).toStrictEqual(
			{
				shown:
				{
					kind: "missing",
					text: "This file was deleted on disk since you started editing.",
					buttons: ["Discard", "Save anyway"],
				},
				ifMatch: [mtimeEtag(new Date(PLAN_MTIME)), null],
			},
		);
	});

	it("a failed write offers Try again with the same If-Match, and no toast", async () =>
	{
		putReplies = [WRITE_FAILED];
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		await editAndSave("mine");
		const shown = banner();
		const toasts = toastTexts();
		clickBannerButton("Try again");
		await waitFor(() =>
		{
			expect(puts).toHaveLength(2);
		});
		expect(
			{
				shown,
				toasts,
				ifMatch: puts.map((put) => put.ifMatch),
			},
		).toStrictEqual(
			{
				shown:
				{
					kind: "writeFailed",
					text: "Couldn’t save this file.",
					buttons: ["Discard", "Try again"],
				},
				toasts: [],
				ifMatch: [mtimeEtag(new Date(PLAN_MTIME)), mtimeEtag(new Date(PLAN_MTIME))],
			},
		);
	});

	it("a denied save offers only Discard", async () =>
	{
		putReplies = [DENIED];
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		await editAndSave("mine");
		expect(banner()).toStrictEqual(
			{
				kind: "denied",
				text: "This file can’t be saved. Its path is outside the working directory, or this is a remote session.",
				buttons: ["Discard"],
			},
		);
	});

	it("⌘S and Save do nothing while the banner shows; typing back to the saved text hides it", async () =>
	{
		putReplies = [CONFLICT];
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		const editor = await editAndSave("mine");
		pressSave(editor);
		await flush();
		const saveDisabled = screen
			.getByRole(
				"button",
				{
					name: "Save",
				},
			)
			.hasAttribute("disabled");
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "# Alpha plan\n\nFirst draft.\n",
				},
			},
		);
		await flush();
		expect(
			{
				puts: puts.length,
				saveDisabled,
				banner: banner(),
			},
		).toStrictEqual(
			{
				puts: 1,
				saveDisabled: true,
				banner: null,
			},
		);
	});

	it("a save that fails after leaving the editor toasts upstream's detached copy instead", async () =>
	{
		let settle: (response: Response) => void = () =>
		{
		};
		putReplies = [
			async () =>
				new Promise<Response>((resolve) =>
				{
					settle = resolve;
				}),
		];
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		const editor = await startEditing();
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "mine",
				},
			},
		);
		pressSave(editor);
		await waitFor(() =>
		{
			expect(puts).toHaveLength(1);
		});
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Discard",
				},
			),
		);
		act(() =>
		{
			settle(MISSING());
		});
		await flush();
		expect(
			{
				banner: banner(),
				toasts: toastTexts(),
			},
		).toStrictEqual(
			{
				banner: null,
				toasts: ["Your changes to alpha-plan.md weren’t saved because the file was deleted on disk."],
			},
		);
	});

	it("Cancel leaves the editor without saving", async () =>
	{
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		await startEditing();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Cancel",
				},
			),
		);
		expect(
			{
				editor: screen.queryByRole(
					"textbox",
					{
						name: "Markdown editor",
					},
				),
				edit:
					screen.queryByRole(
						"button",
						{
							name: "Edit",
						},
					) !== null,
				puts: puts.length,
			},
		).toStrictEqual(
			{
				editor: null,
				edit: true,
				puts: 0,
			},
		);
	});
});

const SESSION_FILES =
{
	files: [
		{
			path: PLAN_PATH,
			absolutePath: PLAN_PATH,
			occurrences: [
				{
					source: "tool",
					anchorIndex: 10,
					role: "assistant",
					tool: "Read",
				},
			],
		},
		{
			path: README_PATH,
			absolutePath: README_PATH,
			occurrences: [
				{
					source: "tool",
					anchorIndex: 20,
					role: "assistant",
					tool: "Read",
				},
			],
		},
	],
	totalCount: 2,
	counts:
	{
		userMessage: 0,
		agentMessage: 0,
		read: 2,
		editWrite: 0,
		bash: 0,
		grepGlob: 0,
		thinking: 0,
		other: 0,
	},
} satisfies SessionFiles;

class FakeObserver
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
	takeRecords()
	{
		return [];
	}
}

/** The mounted source editor, once the lazy CodeMirror chunk has replaced the static fallback. */
async function sourceView(): Promise<EditorView>
{
	await flush();
	await showLazyChunks();
	let view: EditorView | null = null;
	await waitFor(() =>
	{
		const editor = document.querySelector<HTMLElement>(".cm-editor");
		view = editor === null ? null : EditorView.findFromDOM(editor);
		if (view === null) throw new Error("source editor not loaded");
	});
	return view as unknown as EditorView;
}

function typeInSource(view: EditorView, text: string): void
{
	act(() =>
	{
		view.dispatch(
			{
				changes:
				{
					from: view.state.doc.length,
					insert: text,
				},
				userEvent: "input.type",
			},
		);
	});
}

/** Advance the autosave idle timer, then let the save's fetch settle. */
async function idle(ms: number): Promise<void>
{
	act(() =>
	{
		vi.advanceTimersByTime(ms);
	});
	vi.useRealTimers();
	await flush();
	await flush();
}

function headerButtons(): string[]
{
	return [...document.querySelectorAll(".h-8 :is(button, a[href], [role=radio])")].map(
		(button) => button.getAttribute("aria-label") ?? button.textContent,
	);
}

describe("FileView source editing", () =>
{
	beforeEach(() =>
	{
		fileContents.set(SOURCE_PATH, "export const a = 1;\n");
		writablePaths.add(SOURCE_PATH);
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
		);
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		localStorage.clear();
		vi.restoreAllMocks();
	});

	it("edits a writable file in place and autosaves 1000 ms after the last change, never arming the guard", async () =>
	{
		const downloads = recordDownloads();
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		const onEditStart = vi.fn<() => void>();
		const refreshDiff = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
		onTestFinished(watchVisibleDiff("session-edit", refreshDiff));
		renderView(
			{
				path: SOURCE_PATH,
				sessionId: "session-edit",
				onDirtyChange,
				onEditStart,
			},
		);
		const view = await sourceView();
		const content = view.contentDOM;
		const unloadAsked = [unloadAsks()];
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		typeInSource(view, "// one\n");
		act(() =>
		{
			vi.advanceTimersByTime(400);
		});
		typeInSource(view, "// two\n");
		const whileTyping = headerButtons();
		unloadAsked.push(unloadAsks());
		const copy = screen.getByRole(
			"button",
			{
				name: "Copy file contents",
			},
		);
		vi.mocked(writeClipboardText).mockClear();
		await act(async () =>
		{
			fireEvent.click(copy);
			await Promise.resolve();
		});
		const copiedDraft =
		{
			calls: vi.mocked(writeClipboardText).mock.calls,
			check: copy.querySelector(".lucide-check") !== null,
			anatomy: cdsButtonAnatomy(copy),
		};
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Download file",
				},
			),
		);
		fireEvent.contextMenu(content);
		fireEvent.click(
			screen.getByRole(
				"menuitem",
				{
					name: "Download file",
				},
			),
		);
		const putsWhileDownloading = puts.length;
		act(() =>
		{
			vi.advanceTimersByTime(999);
		});
		const putsBeforeIdle = puts.length;
		const diffReadsBeforeIdle = refreshDiff.mock.calls.length;
		await idle(1);
		unloadAsked.push(unloadAsks());

		expect(
			{
				readOnly: content.getAttribute("aria-readonly"),
				whileTyping,
				copiedDraft,
				downloads: await downloads(),
				putsWhileDownloading,
				putsBeforeIdle,
				puts,
				diffReads: [diffReadsBeforeIdle, refreshDiff.mock.calls.length],
				editStarts: onEditStart.mock.calls.length,
				dirty: onDirtyChange.mock.calls.map(([dirty]) => dirty),
				unloadAsked,
			},
		).toStrictEqual(
			{
				readOnly: null,
				whileTyping: [`Copy path ${SOURCE_PATH}`, "Download file", "Copy file contents"],
				copiedDraft:
				{
					calls: [["export const a = 1;\n// one\n// two\n"]],
					check: true,
					anatomy: restingCdsButton("ghost", "", "default", undefined, true),
				},
				downloads: Array.from(
					{
						length: 2,
					},
					() => (
					{
						name: SOURCE_PATH.slice(SOURCE_PATH.lastIndexOf("/") + 1),
						blob:
						{
							type: "application/octet-stream",
							text: "export const a = 1;\n// one\n// two\n",
						},
					}),
				),
				putsWhileDownloading: 0,
				putsBeforeIdle: 0,
				puts: [
					{
						url: SOURCE_PATH,
						ifMatch: SOURCE_ETAG,
						body: "export const a = 1;\n// one\n// two\n",
					},
				],
				diffReads: [0, 1],
				editStarts: 1,
				dirty: [],
				unloadAsked: [false, false, false],
			},
		);
	});

	it("writes nothing for an untouched CRLF or mixed file on ⌘S or blur, and an edited one on ⌘S", async () =>
	{
		const untouched: number[] = [];
		for (const text of ["a\r\nb\r\n", "a\r\nb\r\nc\nd"])
		{
			fileContents.set(SOURCE_PATH, text);
			const {unmount} = renderView(
				{
					path: SOURCE_PATH,
				},
			);
			const view = await sourceView();
			pressEditorKey(view.contentDOM, "s");
			fireEvent.blur(view.contentDOM);
			untouched.push(puts.length);
			typeInSource(view, "!");
			pressEditorKey(view.contentDOM, "s");
			await flush();
			unmount();
		}
		expect(
			{
				untouched,
				bodies: puts.map((put) => put.body),
			},
		).toStrictEqual(
			{
				untouched: [0, 1],
				bodies: ["a\r\nb\r\n!", "a\r\nb\r\nc\r\nd!"],
			},
		);
	});

	it("rereads a clean file when the turn ends and when the app is focused again, and leaves a draft alone", async () =>
	{
		// Autosave off, so the draft stays one.
		localStorage.setItem("epitaxy-thimble", "false");
		onTestFinished(() =>
		{
			focusManager.setFocused(undefined);
		});
		const queryClient = new QueryClient(
			{
				defaultOptions:
				{
					queries:
					{
						refetchOnWindowFocus: false,
					},
				},
			},
		);
		const page = (responding: boolean): ReactElement => (
			<QueryClientProvider client={queryClient}>
				<ToastProvider>
					<SessionRespondingContext value={responding}>
						<FileView path={SOURCE_PATH} sessionId="session-edit" />
					</SessionRespondingContext>
				</ToastProvider>
			</QueryClientProvider>
		);
		const {rerender} = render(page(true));
		const view = await sourceView();
		const endTurn = (): void =>
		{
			rerender(page(true));
			rerender(page(false));
		};
		const focusApp = (): void =>
		{
			act(() =>
			{
				focusManager.setFocused(false);
				focusManager.setFocused(true);
			});
		};
		const textAfter = async (disk: string, signal: () => void): Promise<string> =>
		{
			fileContents.set(SOURCE_PATH, disk);
			signal();
			await flush();
			await flush();
			return view.state.sliceDoc();
		};
		const reads = (): number => vi.mocked(fetch).mock.calls.length;

		const clean = [await textAfter("turn end\n", endTurn), await textAfter("focus\n", focusApp)];
		typeInSource(view, "// draft\n");
		const readsBefore = reads();
		const draft = [await textAfter("turn end 2\n", endTurn), await textAfter("focus 2\n", focusApp)];

		expect(
			{
				clean,
				draft,
				readsWithDraft: reads() - readsBefore,
			},
		).toStrictEqual(
			{
				clean: ["turn end\n", "focus\n"],
				draft: ["focus\n// draft\n", "focus\n// draft\n"],
				readsWithDraft: 0,
			},
		);
	});

	it("keeps an open file when a reread fails, a draft even when the file is gone, and says so for a clean file that is gone", async () =>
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
		vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
		render(
			<QueryClientProvider client={queryClient}>
				<ToastProvider>
					<FileView path={SOURCE_PATH} />
				</ToastProvider>
			</QueryClientProvider>,
		);
		await flush();
		await flush();
		const messages = () => [...document.querySelectorAll("p")].map((paragraph) => paragraph.textContent);
		const firstDropped = messages();
		void queryClient.refetchQueries();
		const view = await sourceView();
		const shown = () =>
		{
			const editor = document.querySelector<HTMLElement>(".cm-editor");
			return {
				text: editor === null ? null : (EditorView.findFromDOM(editor)?.state.sliceDoc() ?? null),
				sameEditor: editor === view.dom,
				readOnly: editor?.querySelector(".cm-content")?.getAttribute("aria-readonly") ?? null,
				message: messages(),
				header: headerButtons(),
			};
		};
		/** Rereads the file, running `during` before the read answers with `answer`. */
		const reread = async (answer: () => Promise<Response>, during?: () => void) =>
		{
			let finishRead: (response: Promise<Response>) => void = () => undefined;
			vi.mocked(fetch).mockReturnValueOnce(
				new Promise((resolve) =>
				{
					finishRead = resolve;
				}),
			);
			void queryClient.refetchQueries();
			during?.();
			finishRead(answer());
			await flush();
			await flush();
			return shown();
		};
		const dropped = async (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));
		const gone = async (): Promise<Response> =>
			Promise.resolve(
				refusal(
					404,
					{
						error: "missing",
					},
				)(),
			);
		const found = async (): Promise<Response> =>
			Promise.resolve(
				Response.json(
					{
						content: "back\n",
						path: SOURCE_PATH,
						etag: SOURCE_ETAG,
						writable: true,
						lossy: false,
					},
				),
			);

		const cleanDropped = await reread(dropped);
		const draftDropped = await reread(dropped, () =>
		{
			typeInSource(view, "// draft\n");
		});
		pressEditorKey(view.contentDOM, "s");
		await flush();
		const draftGone = await reread(gone, () =>
		{
			typeInSource(view, "// more\n");
		});
		pressEditorKey(view.contentDOM, "s");
		await flush();
		const savedAfterGone = shown();
		const cleanGone = await reread(gone);
		const foundAgain = await reread(found);

		const open = (text: string) => (
		{
			text,
			sameEditor: true,
			readOnly: null,
			message: [],
			header: [`Copy path ${SOURCE_PATH}`, "Download file", "Copy file contents"],
		});
		const saved = "export const a = 1;\n// draft\n";
		expect(
			{
				firstDropped,
				cleanDropped,
				draftDropped,
				draftGone,
				savedAfterGone,
				puts,
				cleanGone,
				foundAgain,
			},
		).toStrictEqual(
			{
				firstDropped: ["Can’t read this file", SOURCE_PATH],
				cleanDropped: open("export const a = 1;\n"),
				draftDropped: open(saved),
				draftGone: open(`${saved}// more\n`),
				savedAfterGone: open(`${saved}// more\n`),
				puts: [
					{
						url: SOURCE_PATH,
						ifMatch: SOURCE_ETAG,
						body: saved,
					},
					{
						url: SOURCE_PATH,
						ifMatch: SOURCE_SAVED_ETAG,
						body: `${saved}// more\n`,
					},
				],
				cleanGone:
				{
					text: null,
					sameEditor: false,
					readOnly: null,
					message: ["Couldn’t find this file", SOURCE_PATH],
					header: [`Copy path ${SOURCE_PATH}`],
				},
				foundAgain:
				{
					...open("back\n"),
					sameEditor: false,
				},
			},
		);
	});

	it("a read in flight when a save lands does not bring the older text back", async () =>
	{
		const queryClient = new QueryClient();
		render(
			<QueryClientProvider client={queryClient}>
				<ToastProvider>
					<FileView path={SOURCE_PATH} />
				</ToastProvider>
			</QueryClientProvider>,
		);
		const view = await sourceView();
		const fetchFile = vi.mocked(fetch).getMockImplementation();
		if (fetchFile === undefined) throw new Error("fetch is not stubbed");
		const older = await fetchFile(`/api/file/${encodeFilePath(SOURCE_PATH)}`);
		let finishRead: (response: Response) => void = () => undefined;
		vi.mocked(fetch).mockReturnValueOnce(
			new Promise((resolve) =>
			{
				finishRead = resolve;
			}),
		);
		void queryClient.refetchQueries();
		typeInSource(view, "// one\n");
		pressEditorKey(view.contentDOM, "s");
		await flush();
		finishRead(older);
		await flush();

		expect(
			{
				puts: puts.map((put) => put.body),
				text: view.state.sliceDoc(),
			},
		).toStrictEqual(
			{
				puts: ["export const a = 1;\n// one\n"],
				text: "export const a = 1;\n// one\n",
			},
		);
	});

	it("keeps an unwritable file read-only", async () =>
	{
		writablePaths.clear();
		renderView(
			{
				path: SOURCE_PATH,
			},
		);
		const view = await sourceView();
		expect(view.contentDOM.getAttribute("aria-readonly")).toBe("true");
	});

	it("drops the Edit button for a writable plan, which edits in source view", async () =>
	{
		writablePaths.add(PLAN_PATH);
		renderView(
			{
				path: PLAN_PATH,
			},
		);
		await screen.findByText("First draft.");
		expect(headerButtons()).toStrictEqual([
			`Copy path ${PLAN_PATH}`,
			"Preview",
			"Code",
			"Download file",
			"Copy file contents",
		]);
	});

	it("manual mode shows ghost Cancel and secondary Save only while dirty; both keep editor focus", async () =>
	{
		localStorage.setItem("epitaxy-thimble", "false");
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		renderView(
			{
				path: SOURCE_PATH,
				onDirtyChange,
			},
		);
		const view = await sourceView();
		const clean = headerButtons();
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		typeInSource(view, "// draft\n");
		await idle(1000);
		const dirtyButtons = headerButtons();
		const putsAfterIdle = puts.length;
		const save = screen.getByRole(
			"button",
			{
				name: "Save",
			},
		);
		const cancel = screen.getByRole(
			"button",
			{
				name: "Cancel",
			},
		);
		const anatomy = [cancel, save].map(cdsButtonAnatomy);
		const mouseDownAllowed = [cancel, save].map((button) => fireEvent.mouseDown(button));
		fireEvent.click(save);
		await flush();
		await flush();

		expect(
			{
				clean,
				dirtyButtons,
				anatomy,
				putsAfterIdle,
				mouseDownAllowed,
				puts,
				after: headerButtons(),
				dirty: onDirtyChange.mock.calls.map(([dirty]) => dirty),
			},
		).toStrictEqual(
			{
				clean: [`Copy path ${SOURCE_PATH}`, "Download file", "Copy file contents"],
				dirtyButtons: [`Copy path ${SOURCE_PATH}`, "Cancel", "Save"],
				anatomy: [restingCdsButton("ghost", "Cancel"), restingCdsButton("secondary", "Save")],
				putsAfterIdle: 0,
				mouseDownAllowed: [false, false],
				puts: [
					{
						url: SOURCE_PATH,
						ifMatch: SOURCE_ETAG,
						body: "export const a = 1;\n// draft\n",
					},
				],
				after: [`Copy path ${SOURCE_PATH}`, "Download file", "Copy file contents"],
				dirty: [true, false],
			},
		);
	});

	it("manual mode Cancel restores the disk text and hides both buttons; ⌘Z brings the draft and the guards back", async () =>
	{
		localStorage.setItem("epitaxy-thimble", "false");
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		renderView(
			{
				path: SOURCE_PATH,
				onDirtyChange,
			},
		);
		const view = await sourceView();
		typeInSource(view, "// draft\n");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Cancel",
				},
			),
		);
		const state = () => (
		{
			text: view.state.doc.toString(),
			buttons: headerButtons(),
			unloadAsks: unloadAsks(),
		});
		const cancelled = state();
		act(() =>
		{
			pressEditorKey(view.contentDOM, "z");
		});
		expect(
			{
				cancelled,
				undone: state(),
				dirty: onDirtyChange.mock.calls.map(([dirty]) => dirty),
				puts,
			},
		).toStrictEqual(
			{
				cancelled:
				{
					text: "export const a = 1;\n",
					buttons: [`Copy path ${SOURCE_PATH}`, "Download file", "Copy file contents"],
					unloadAsks: false,
				},
				undone:
				{
					text: "export const a = 1;\n// draft\n",
					buttons: [`Copy path ${SOURCE_PATH}`, "Cancel", "Save"],
					unloadAsks: true,
				},
				dirty: [true, false, true],
				puts: [],
			},
		);
	});

	it("a failed autosave shows the banner, arms the guard, stops saving, and Override re-guards with disk's ETag", async () =>
	{
		putReplies = [CONFLICT];
		const onDirtyChange = vi.fn<(dirty: boolean) => void>();
		renderView(
			{
				path: SOURCE_PATH,
				onDirtyChange,
			},
		);
		const view = await sourceView();
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		typeInSource(view, "// one\n");
		await idle(1000);
		const shown = banner();
		const armed = onDirtyChange.mock.calls.map(([dirty]) => dirty);
		const unloadAsked = [unloadAsks()];
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		typeInSource(view, "// two\n");
		await idle(1000);
		pressEditorKey(view.contentDOM, "s");
		await flush();
		const putsWhileShown = puts.length;
		clickBannerButton("Override");
		await waitFor(() =>
		{
			expect(puts).toHaveLength(2);
		});
		await flush();
		unloadAsked.push(unloadAsks());
		expect(
			{
				shown,
				armed,
				unloadAsked,
				putsWhileShown,
				puts: puts.map((put) => [put.ifMatch, put.body]),
				after: banner(),
				dirty: onDirtyChange.mock.calls.at(-1),
				toasts: toastTexts(),
			},
		).toStrictEqual(
			{
				shown:
				{
					kind: "conflict",
					text: "This file changed on disk since you started editing.",
					buttons: ["Discard", "Override"],
				},
				armed: [true],
				unloadAsked: [true, false],
				putsWhileShown: 1,
				puts: [
					[SOURCE_ETAG, "export const a = 1;\n// one\n"],
					[CONFLICT_ETAG, "export const a = 1;\n// one\n// two\n"],
				],
				after: null,
				dirty: [false],
				toasts: [],
			},
		);
	});

	it.each([
		{
			save: "an autosave",
			refused: [],
			button: null,
			queued: [],
			written: ["// one\n"],
		},
		{
			save: "Try again",
			refused: [WRITE_FAILED],
			button: "Try again",
			queued: [],
			written: ["// one\n", "// one\n"],
		},
		{
			save: "Override",
			refused: [CONFLICT],
			button: "Override",
			queued: [],
			written: ["// one\n", "// one\n"],
		},
		{
			save: "an autosave with a second save queued behind it",
			refused: [],
			button: null,
			queued: ["// two\n"],
			written: ["// one\n", "// one\n// two\n"],
		},
	])(
		"keeps and then saves a return to the disk text made while $save is running",
		async ({refused, button, queued, written}) =>
		{
			const original = "export const a = 1;\n";
			let land = (_response: Response): void =>
			{
				throw new Error("no save is running");
			};
			const running = new Promise<Response>((resolve) =>
			{
				land = resolve;
			});
			putReplies = [...refused, async () => running];
			renderView(
				{
					path: SOURCE_PATH,
				},
			);
			const view = await sourceView();
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			const advance = async (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
			typeInSource(view, "// one\n");
			await advance(1000);
			if (button !== null) clickBannerButton(button);
			for (const text of queued)
			{
				typeInSource(view, text);
				fireEvent.blur(view.contentDOM);
			}
			act(() =>
			{
				view.dispatch(
					{
						changes:
						{
							from: original.length,
							to: view.state.doc.length,
						},
						userEvent: "delete",
					},
				);
			});
			land(
				new Response(
					null,
					{
						status: 204,
						headers:
						{
							ETag: SOURCE_SAVED_ETAG,
						},
					},
				),
			);
			await advance(10);
			const landed = view.state.doc.toString();
			await advance(1000);
			expect(
				{
					landed,
					text: view.state.doc.toString(),
					puts: puts.map((put) => put.body),
					banner: banner(),
				},
			).toStrictEqual(
				{
					landed: original,
					text: original,
					puts: [...written.map((text) => original + text), original],
					banner: null,
				},
			);
		},
	);

	it("a lossy file's failed Save swaps the notice for the banner; Discard restores the disk text", async () =>
	{
		putReplies = [MISSING];
		lossyPaths.add(SOURCE_PATH);
		renderView(
			{
				path: SOURCE_PATH,
			},
		);
		const view = await sourceView();
		typeInSource(view, "x");
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Save",
				},
			),
		);
		await waitFor(() =>
		{
			expect(banner()).not.toBeNull();
		});
		const shown = banner();
		const notices = screen.queryAllByRole("status").filter((element) => element.classList.contains("bg-alpha-2"));
		clickBannerButton("Discard");
		await flush();
		expect(
			{
				shown,
				notices: notices.length,
				after: banner(),
				text: view.state.doc.toString(),
			},
		).toStrictEqual(
			{
				shown:
				{
					kind: "missing",
					text: "This file was deleted on disk since you started editing.",
					buttons: ["Discard", "Save anyway"],
				},
				notices: 0,
				after: null,
				text: "export const a = 1;\n",
			},
		);
	});

	it.each([
		{
			pref: null,
			copy: "This file isn’t valid UTF-8, so it’s saved only when you press Save. A save writes each \uFFFD to the file, and the original characters are lost.",
		},
		{
			pref: "false",
			copy: "This file isn’t valid UTF-8. A save writes each \uFFFD to the file, and the original characters are lost.",
		},
	])("a lossy file shows upstream's notice (pref $pref) and saves only on Save", async ({pref, copy}) =>
	{
		if (pref !== null) localStorage.setItem("epitaxy-thimble", pref);
		lossyPaths.add(SOURCE_PATH);
		renderView(
			{
				path: SOURCE_PATH,
			},
		);
		const view = await sourceView();
		const notice = screen.getAllByRole("status").find((element) => element.classList.contains("bg-alpha-2"));
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		typeInSource(view, "x");
		await idle(1000);
		expect(
			{
				copy: notice?.textContent,
				className: notice?.className,
				puts,
				buttons: headerButtons(),
			},
		).toStrictEqual(
			{
				copy,
				className: "shrink-0 bg-alpha-2 px-md py-1.25 text-body text-primary",
				puts: [],
				buttons: [`Copy path ${SOURCE_PATH}`, "Cancel", "Save"],
			},
		);
	});
});

describe("Files pane editing", () =>
{
	let unregister: () => void = () =>
	{
	};

	beforeEach(() =>
	{
		installLocalStorage();
		vi.stubGlobal("ResizeObserver", FakeObserver);
		vi.stubGlobal("IntersectionObserver", FakeObserver);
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
	});

	afterEach(() =>
	{
		unregister();
		vi.restoreAllMocks();
	});

	/**
	 * `pagesApi` stands in for the side panel's strip, which takes the file tabs out of the pane; `inSidePanel` opens
	 * the pane in the real one.
	 */
	async function openPane(
		pagesApi: PanePagesApi | null = null,
		sessionId?: string,
		inRouter: (page: ReactElement) => ReactElement = (page) => page,
		inSidePanel = false,
	): Promise<HTMLElement>
	{
		unregister = registerPane(
			"files",
			{
				title: "Files",
				header: "custom",
				render: (chrome) =>
				{
					const pane = (
						<FilesPaneView
							chrome={chrome}
							sessionFiles={SESSION_FILES}
							unscannedRecordCount={0}
							{...(sessionId === undefined
								? {}
								:
									{
										sessionId,
									})}
						/>
					);
					return inSidePanel ? pane : <PanePagesContext value={pagesApi}>{pane}</PanePagesContext>;
				},
			},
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
		render(
			<QueryClientProvider client={queryClient}>
				<SettingsProvider>
					<ToastProvider>
						{inRouter(
							<TileHost
								sessionId="file-edit"
								onExpandWithoutPane={() =>
								{
								}}
							>
								<FilesPaneShortcut />
								{inSidePanel && <SessionPaneControls facts={{}} />}
							</TileHost>,
						)}
					</ToastProvider>
				</SettingsProvider>
			</QueryClientProvider>,
		);
		// A router draws its first page after it loads.
		await flush();
		act(() =>
		{
			document.body.dispatchEvent(
				new KeyboardEvent(
					"keydown",
					{
						bubbles: true,
						cancelable: true,
						key: "f",
						code: "KeyF",
						metaKey: true,
						shiftKey: true,
					},
				),
			);
		});
		await flush();
		return screen.getByRole(
			"region",
			{
				name: inSidePanel ? "Side panel" : "Files",
			},
		);
	}

	function tabs(pane: HTMLElement): Array<
	{
		name: string;
		italic: boolean;
		selected: boolean;
	}>
	{
		return within(pane)
			.queryAllByRole("tab")
			.map((tab) => (
			{
				name: tab.textContent,
				italic: tab.className.split(/\s+/).includes("italic"),
				selected: tab.getAttribute("aria-selected") === "true",
			}));
	}

	async function openPlanAndEdit(pane: HTMLElement): Promise<HTMLTextAreaElement>
	{
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: PLAN_PATH,
				},
			),
		);
		await flush();
		fireEvent.click(
			await within(pane).findByRole(
				"button",
				{
					name: "Edit",
				},
			),
		);
		return await within(pane).findByRole(
			"textbox",
			{
				name: "Markdown editor",
			},
		);
	}

	it("starting an edit pins the preview tab", async () =>
	{
		const pane = await openPane();
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: PLAN_PATH,
				},
			),
		);
		await flush();
		const before = tabs(pane);
		await openPlanAndEdit(pane);
		expect(
			{
				before,
				after: tabs(pane),
			},
		).toStrictEqual(
			{
				before: [
					{
						name: "alpha-plan.md, preview",
						italic: true,
						selected: true,
					},
				],
				after: [
					{
						name: "alpha-plan.md",
						italic: false,
						selected: true,
					},
				],
			},
		);
	});

	async function editReadmeSource(pane: HTMLElement): Promise<void>
	{
		writablePaths.add(README_PATH);
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: README_PATH,
				},
			),
		);
		await flush();
		fireEvent.click(
			await within(pane).findByRole(
				"radio",
				{
					name: "Code",
				},
			),
		);
		typeInSource(await sourceView(), "More.\n");
		await flush();
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: PLAN_PATH,
				},
			),
		);
		await flush();
		await flush();
	}

	it("with autosave on, leaving an edited tab saves it on unmount instead of asking", async () =>
	{
		const pane = await openPane();
		await editReadmeSource(pane);
		expect(
			{
				dialog: screen.queryByRole("alertdialog") !== null,
				puts,
			},
		).toStrictEqual(
			{
				dialog: false,
				puts: [
					{
						url: README_PATH,
						ifMatch: SOURCE_ETAG,
						body: "# Readme\nMore.\n",
					},
				],
			},
		);
	});

	it("an unmount save that fails toasts upstream's detached copy", async () =>
	{
		putReplies = [DENIED];
		const pane = await openPane();
		await editReadmeSource(pane);
		await flush();
		expect(
			{
				puts: puts.length,
				toasts: toastTexts(),
			},
		).toStrictEqual(
			{
				puts: 1,
				toasts: [
					"Your changes to README.md weren’t saved because this session can’t write to that file. Edit it in your editor or terminal instead.",
				],
			},
		);
	});

	it("with autosave off, leaving an edited tab asks first", async () =>
	{
		localStorage.setItem("epitaxy-thimble", "false");
		const pane = await openPane();
		await editReadmeSource(pane);
		expect(
			{
				dialog: screen.queryByRole("alertdialog")?.textContent,
				puts,
			},
		).toStrictEqual(
			{
				dialog: "Discard unsaved changes?Your edits to README.md have not been saved. Leaving this tab discards them.Keep editingDiscard",
				puts: [],
			},
		);
	});

	it("a list request beside a dirty tab leaves it open; leaving it asks first; Keep editing stays and Discard leaves", async () =>
	{
		const pane = await openPane();
		const editor = await openPlanAndEdit(pane);
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "unsaved",
				},
			},
		);
		await flush();
		act(() =>
		{
			editor.focus();
			requestFilesFocus("list");
		});
		await flush();
		const listed =
		{
			tabs: tabs(pane),
			dialog: screen.queryByRole("alertdialog"),
			editorFocused: document.activeElement === editor,
		};
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: README_PATH,
				},
			),
		);
		const dialog = await screen.findByRole("alertdialog");
		const text = dialog.textContent;
		fireEvent.click(
			within(dialog).getByRole(
				"button",
				{
					name: "Keep editing",
				},
			),
		);
		await flush();
		const kept =
		{
			tabs: tabs(pane),
			editor:
				within(pane).queryByRole(
					"textbox",
					{
						name: "Markdown editor",
					},
				) !== null,
		};

		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: `Close alpha-plan.md`,
				},
			),
		);
		fireEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole(
				"button",
				{
					name: "Discard",
				},
			),
		);
		await flush();

		expect(
			{
				listed,
				text,
				kept,
				left: tabs(pane),
			},
		).toStrictEqual(
			{
				listed:
				{
					tabs: [
						{
							name: "alpha-plan.md",
							italic: false,
							selected: true,
						},
					],
					dialog: null,
					editorFocused: true,
				},
				text: "Discard unsaved changes?Your edits to alpha-plan.md have not been saved. Leaving this tab discards them.Keep editingDiscard",
				kept:
				{
					tabs: [
						{
							name: "alpha-plan.md",
							italic: false,
							selected: true,
						},
					],
					editor: true,
				},
				left: [],
			},
		);
	});

	it("asks before any close of the pane with unsaved edits; Keep editing keeps them and Discard closes; a clean pane closes at once", async () =>
	{
		const pane = await openPane();
		const editor = await openPlanAndEdit(pane);
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "unsaved",
				},
			},
		);
		await flush();
		// jsdom does not track whether focus came from the pointer or the keyboard.
		// oxlint-disable-next-line typescript/unbound-method -- called with its element below
		const realMatches = Element.prototype.matches;
		let ring = true;
		vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string)
		{
			return selector === ":focus-visible" ? ring : realMatches.call(this, selector);
		});
		const press = (key: string, code: string, shiftKey: boolean) =>
		{
			fireEvent.keyDown(
				document.activeElement ?? document.body,
				{
					key,
					code,
					metaKey: true,
					shiftKey,
				},
			);
		};
		const closeButton = () =>
			within(pane).getByRole(
				"button",
				{
					name: "Close",
				},
			);
		const answer = async (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
			await flush();
		};
		const paneOpen = () =>
			screen.queryByRole(
				"region",
				{
					name: "Files",
					hidden: true,
				},
			) !== null;
		const ask = async (from: HTMLElement, focusVisible: boolean, close: () => void) =>
		{
			from.focus();
			ring = focusVisible;
			close();
			await flush();
			const asked =
			{
				dialogs: screen.queryAllByRole("alertdialog").map((dialog) => dialog.textContent),
				paneOpen: paneOpen(),
			};
			await answer("Keep editing");
			return {
				...asked,
				dialogAfter: screen.queryByRole("alertdialog"),
				text: editor.isConnected ? editor.value : null,
				focused:
					document.activeElement === editor
						? "editor"
						: (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName),
			};
		};
		const pressClosePane = () =>
		{
			press("\\", "Backslash", false);
		};
		const shortcut = await ask(editor, true, () =>
		{
			pressClosePane();
			// A second close while the question is open is dropped.
			pressClosePane();
		});
		const toggle = await ask(editor, true, () =>
		{
			press("f", "KeyF", true);
		});
		const byKeyboard = await ask(closeButton(), true, () =>
		{
			fireEvent.click(closeButton());
		});
		const byMouse = await ask(closeButton(), false, () =>
		{
			fireEvent.click(closeButton());
		});
		editor.focus();
		fireEvent.click(closeButton());
		await flush();
		await answer("Discard");
		const discarded =
		{
			paneOpen: paneOpen(),
			dialog: screen.queryByRole("alertdialog"),
			focusIn: document.activeElement?.closest("[data-tile-slot]")?.getAttribute("data-tile-slot"),
		};
		press("f", "KeyF", true);
		await flush();
		const reopened = paneOpen();
		screen
			.getByRole(
				"region",
				{
					name: "Files",
				},
			)
			.querySelector<HTMLElement>("button")
			?.focus();
		pressClosePane();
		await flush();

		const asked =
		{
			dialogs: [
				"Discard unsaved changes?Your edits to alpha-plan.md have not been saved. Leaving this tab discards them.Keep editingDiscard",
			],
			paneOpen: true,
			dialogAfter: null,
			text: "unsaved",
			focused: "editor",
		};
		expect(
			{
				shortcut,
				toggle,
				byKeyboard,
				byMouse,
				discarded,
				reopened,
				cleanClose:
				{
					paneOpen: paneOpen(),
					dialog: screen.queryByRole("alertdialog"),
				},
			},
		).toStrictEqual(
			{
				shortcut: asked,
				toggle: asked,
				byKeyboard:
				{
					...asked,
					focused: "Close",
				},
				byMouse: asked,
				discarded:
				{
					paneOpen: false,
					dialog: null,
					focusIn: "chat",
				},
				reopened: true,
				cleanClose:
				{
					paneOpen: false,
					dialog: null,
				},
			},
		);
	});

	it("asks before another session's page replaces a pane with unsaved edits, also while the side panel hides it; Discard goes there", async () =>
	{
		const LEAVE_QUESTION =
			"Discard unsaved changes?Your edits to alpha-plan.md have not been saved. Leaving this session discards them.Keep editingDiscard";
		window.history.replaceState(null, "", "/session/file-edit");
		const history = createBrowserHistory();
		onTestFinished(() =>
		{
			history.destroy();
			window.history.replaceState(null, "", "/");
		});
		await openPane(
			null,
			"file-edit",
			(page) =>
			{
				const rootRoute = createRootRoute(
					{
						component: Outlet,
					},
				);
				const sessionRoute = createRoute(
					{
						getParentRoute: () => rootRoute,
						path: "/session/$id",
						component: function SessionRoute()
						{
							return sessionRoute.useParams().id === "file-edit" ? page : <div>Another session</div>;
						},
					},
				);
				return (
					<RouterProvider
						router={
							createRouter(
								{
									routeTree: rootRoute.addChildren([sessionRoute]),
									history,
								},
							) as never
						}
					/>
				);
			},
			true,
		);
		act(() =>
		{
			requestFileOpen(
				"file-edit",
				{
					path: PLAN_PATH,
				},
			);
		});
		const editor = await startEditing();
		editor.focus();
		const go = async () =>
		{
			act(() =>
			{
				history.push("/session/s2");
			});
			await flush();
		};
		const answer = async (name: string) =>
		{
			fireEvent.click(
				screen.getByRole(
					"button",
					{
						name,
					},
				),
			);
			await flush();
		};
		const state = () => (
		{
			path: history.location.pathname,
			dialogs: screen.queryAllByRole("alertdialog").map((dialog) => dialog.textContent),
			text: editor.isConnected ? editor.value : null,
		});
		fireEvent.change(
			editor,
			{
				target:
				{
					value: "unsaved",
				},
			},
		);
		await flush();
		await go();
		const asked = state();
		await answer("Keep editing");
		const kept =
		{
			...state(),
			editorFocused: document.activeElement === editor,
		};
		// The editor can't take focus while the panel is hidden, so Keep editing leaves it with the control that asked.
		// jsdom does not track whether focus came from the pointer or the keyboard.
		// oxlint-disable-next-line typescript/unbound-method -- called with its element below
		const realMatches = Element.prototype.matches;
		vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string)
		{
			return selector !== ":focus-visible" && realMatches.call(this, selector);
		});
		const panelToggle = () =>
			screen.getByRole(
				"button",
				{
					name: "Side panel",
				},
			);
		fireEvent.click(panelToggle());
		await flush();
		panelToggle().focus();
		await go();
		const askedHidden = state();
		await answer("Keep editing");
		const keptHidden =
		{
			...state(),
			toggleFocused: document.activeElement === panelToggle(),
		};
		fireEvent.click(panelToggle());
		await flush();
		const reshown = state();
		await go();
		await answer("Discard");
		expect(
			{
				asked,
				kept,
				askedHidden,
				keptHidden,
				reshown,
				discarded: state(),
				puts,
			},
		).toStrictEqual(
			{
				asked:
				{
					path: "/session/file-edit",
					dialogs: [LEAVE_QUESTION],
					text: "unsaved",
				},
				kept:
				{
					path: "/session/file-edit",
					dialogs: [],
					text: "unsaved",
					editorFocused: true,
				},
				askedHidden:
				{
					path: "/session/file-edit",
					dialogs: [LEAVE_QUESTION],
					// Out of the document, but mounted.
					text: null,
				},
				keptHidden:
				{
					path: "/session/file-edit",
					dialogs: [],
					text: null,
					toggleFocused: true,
				},
				reshown:
				{
					path: "/session/file-edit",
					dialogs: [],
					text: "unsaved",
				},
				discarded:
				{
					path: "/session/s2",
					dialogs: [],
					text: null,
				},
				puts: [],
			},
		);
	});

	it("with unsaved edits, the empty Files tab asks before it takes over, and a list request adds none", async () =>
	{
		let published: PublishedPages | null = null;
		const pages = (): PublishedPages =>
		{
			if (published === null) throw new Error("no published pages");
			return published;
		};
		const pane = await openPane(
			{
				register: (_kind, next) =>
				{
					published = next;
				},
				shown: true,
				panelHidden: false,
			},
		);
		const perform = async (run: () => void) =>
		{
			act(run);
			await flush();
		};
		const strip = () => (
		{
			activeId: pages().activeId,
			showPaneTab: pages().showPaneTab,
			canOpenPaneTab: pages().canOpenPaneTab,
			dialog: screen.queryByRole("alertdialog") !== null,
		});
		const requestList = async () =>
			perform(() =>
			{
				requestFilesFocus("list");
			});
		fireEvent.click(
			within(pane).getByRole(
				"button",
				{
					name: PLAN_PATH,
				},
			),
		);
		await flush();
		const clean = strip();
		await requestList();
		const listed = strip();
		await perform(() =>
		{
			pages().activate(PLAN_PATH);
		});
		fireEvent.click(
			await within(pane).findByRole(
				"button",
				{
					name: "Edit",
				},
			),
		);
		fireEvent.change(
			await within(pane).findByRole(
				"textbox",
				{
					name: "Markdown editor",
				},
			),
			{
				target:
				{
					value: "unsaved",
				},
			},
		);
		await flush();
		await perform(() => pages().openPaneTab?.());
		const asked = strip();
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Keep editing",
				},
			),
		);
		await flush();
		const kept = strip();
		await perform(() => pages().closePaneTab?.());
		await requestList();

		const editing =
		{
			activeId: PLAN_PATH,
			showPaneTab: true,
			canOpenPaneTab: false,
			dialog: false,
		};
		expect(
			{
				clean,
				listed,
				asked,
				kept,
				listedWithEdits: strip(),
			},
		).toStrictEqual(
			{
				clean:
				{
					...editing,
					showPaneTab: false,
					canOpenPaneTab: true,
				},
				listed:
				{
					...editing,
					activeId: null,
				},
				asked:
				{
					...editing,
					dialog: true,
				},
				kept: editing,
				listedWithEdits:
				{
					...editing,
					showPaneTab: false,
				},
			},
		);
	});
});
