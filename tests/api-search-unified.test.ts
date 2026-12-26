import {sql} from "drizzle-orm";
import {afterEach, beforeEach, describe, expect, it} from "vite-plus/test";
import {UnifiedSearchResponse, type UnifiedSearchItem} from "../src/lib/api/search";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {handleUnifiedSearchRequest} from "../src/routes/api/search";

const NOW = new Date(2026, 8, 15, 12, 0, 0).getTime();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe("unified search API", () =>
{
	let db: AppDb;

	beforeEach(() =>
	{
		db = openTestDb();
		db.index
			.insert(schema.projects)
			.values([
				{
					id: "proj-a",
					name: "Alpha",
					projectPath: "/projects/alpha",
					updatedAt: 1,
				},
				{
					id: "proj-b",
					name: "Beta",
					projectPath: "/projects/beta",
					updatedAt: 1,
				},
			])
			.run();
	});

	afterEach(() =>
	{
		db.close();
	});

	function seedSession(
		id: string,
		options:
		{
			title: string;
			projectId?: string;
			mtimeMs?: number;
			content?: string;
			gitBranch?: string;
			prNumber?: number;
		},
	): void
	{
		db.index
			.insert(schema.sessions)
			.values(
				{
					id,
					projectId: options.projectId ?? "proj-a",
					title: options.title,
					messageCount: 1,
					isSidechain: 0,
					createdAt: 0,
					mtimeMs: options.mtimeMs ?? NOW - HOUR,
					filePath: `/sessions/${id}.jsonl`,
					gitBranch: options.gitBranch ?? null,
					prNumber: options.prNumber ?? null,
					prUrl: options.prNumber === undefined ? null : `https://example.com/pull/${options.prNumber}`,
					prRepository: options.prNumber === undefined ? null : "example/alpha",
				},
			)
			.run();
		if (options.content !== undefined)
		{
			db.index.run(
				sql`INSERT INTO message_content(session_id, message_index, content) VALUES (${id}, 0, ${options.content})`,
			);
		}
	}

	function seedFile(path: string, content: string, mtimeMs = NOW - HOUR): void
	{
		db.index.run(sql`INSERT INTO file_content(path, content) VALUES (${path}, ${content})`);
		db.index
			.insert(schema.indexedFiles)
			.values(
				{
					path: `file-content:${path}`,
					mtimeMs,
					sizeBytes: content.length,
					indexedAt: 0,
				},
			)
			.run();
	}

	async function search(parameters: Record<string, string>): Promise<UnifiedSearchItem[]>
	{
		const response = request(parameters);
		expect(response.status).toBe(200);
		return UnifiedSearchResponse.parse(await response.json()).items;
	}

	function request(parameters: Record<string, string>): Response
	{
		const url = `http://localhost/api/search?${new URLSearchParams(parameters).toString()}`;
		return handleUnifiedSearchRequest(new Request(url), db.index, NOW);
	}

	it("returns no items for an empty query", async () =>
	{
		seedSession(
			"s-1",
			{
				title: "Fix login flow",
			},
		);
		expect(
			await search(
				{
					query: "  ",
				},
			),
		).toStrictEqual([]);
	});

	it("merges title and message hits, ranking title hits first and deduping sessions", async () =>
	{
		seedSession(
			"s-msg",
			{
				title: "Other work",
				content: "we discussed the login screen",
			},
		);
		seedSession(
			"s-title",
			{
				title: "Fix login flow",
			},
		);
		seedSession(
			"s-both",
			{
				title: "Login refactor",
				content: "the login code is messy",
			},
		);

		const items = await search(
			{
				query: "login",
			},
		);

		expect(items.map((item) => item.id)).toHaveLength(3);
		expect(
			items
				.slice(0, 2)
				.map((item) => item.id)
				.toSorted(),
		).toStrictEqual(["s-both", "s-title"]);
		expect(items[2]).toStrictEqual(
			{
				kind: "session",
				id: "s-msg",
				title: "Other work",
				titleMatches: [],
				snippet:
				{
					text: "we discussed the login screen",
					matches: [
						{
							start: 17,
							end: 22,
						},
					],
				},
				projectId: "proj-a",
				projectName: "Alpha",
				mtime: new Date(NOW - HOUR).toISOString(),
				archived: false,
			},
		);
		const both = items.find((item) => item.id === "s-both");
		expect(both).toStrictEqual(
			{
				kind: "session",
				id: "s-both",
				title: "Login refactor",
				titleMatches: [
					{
						start: 0,
						end: 5,
					},
				],
				snippet:
				{
					text: "the login code is messy",
					matches: [
						{
							start: 4,
							end: 9,
						},
					],
				},
				projectId: "proj-a",
				projectName: "Alpha",
				mtime: new Date(NOW - HOUR).toISOString(),
				archived: false,
			},
		);
	});

	it("reports UTF-16 offsets for multi-byte text", async () =>
	{
		const title = "🚀 Déploiement 日本語 login";
		const content = "Ünïcödé 😀😀 text before the login keyword and 日本語 after";
		seedSession(
			"s-multi",
			{
				title,
				content,
			},
		);

		const [item] = await search(
			{
				query: "login",
			},
		);

		const titleStart = title.indexOf("login");
		const contentStart = content.indexOf("login");
		expect(item).toStrictEqual(
			{
				kind: "session",
				id: "s-multi",
				title,
				titleMatches: [
					{
						start: titleStart,
						end: titleStart + 5,
					},
				],
				snippet:
				{
					text: content,
					matches: [
						{
							start: contentStart,
							end: contentStart + 5,
						},
					],
				},
				projectId: "proj-a",
				projectName: "Alpha",
				mtime: new Date(NOW - HOUR).toISOString(),
				archived: false,
			},
		);
		expect(title.slice(titleStart, titleStart + 5)).toBe("login");
	});

	it("highlights every matched term in the title", async () =>
	{
		seedSession(
			"s-1",
			{
				title: "日本 deploy then deploy again",
			},
		);

		const [item] = await search(
			{
				query: "deploy",
			},
		);

		expect(item?.titleMatches).toStrictEqual([
			{
				start: 3,
				end: 9,
			},
			{
				start: 15,
				end: 21,
			},
		]);
	});

	it("returns file hits with project attribution", async () =>
	{
		seedFile("/projects/beta/src/login.ts", "export function login() {}");

		const items = await search(
			{
				query: "login",
				type: "files",
			},
		);

		expect(items).toStrictEqual([
			{
				kind: "file",
				id: "/projects/beta/src/login.ts",
				title: "src/login.ts",
				titleMatches: [
					{
						start: 4,
						end: 9,
					},
				],
				snippet:
				{
					text: "export function login() {}",
					matches: [
						{
							start: 16,
							end: 21,
						},
					],
				},
				projectId: "proj-b",
				projectName: "Beta",
				mtime: new Date(NOW - HOUR).toISOString(),
			},
		]);
	});

	it("filters by type", async () =>
	{
		seedSession(
			"s-1",
			{
				title: "login work",
			},
		);
		seedFile("/projects/alpha/login.md", "login notes");

		expect(
			(
				await search(
					{
						query: "login",
					},
				)
			).map((item) => item.kind),
		).toStrictEqual(["session", "file"]);
		expect(
			(
				await search(
					{
						query: "login",
						type: "sessions",
					},
				)
			).map((item) => item.kind),
		).toStrictEqual(["session"]);
		expect(
			(
				await search(
					{
						query: "login",
						type: "files",
					},
				)
			).map((item) => item.kind),
		).toStrictEqual(["file"]);
		expect(
			await search(
				{
					query: "login",
					type: "plans",
				},
			),
		).toStrictEqual([]);
		expect(
			await search(
				{
					query: "login",
					type: "memories",
				},
			),
		).toStrictEqual([]);
	});

	it("filters by project", async () =>
	{
		seedSession(
			"s-a",
			{
				title: "login alpha",
				projectId: "proj-a",
			},
		);
		seedSession(
			"s-b",
			{
				title: "other",
				projectId: "proj-b",
				content: "login beta",
			},
		);
		seedFile("/projects/alpha/login.md", "login");
		seedFile("/projects/beta/login.md", "login");

		const items = await search(
			{
				query: "login",
				project: "proj-b",
			},
		);

		expect(items.map((item) => item.id)).toStrictEqual(["s-b", "/projects/beta/login.md"]);
	});

	it("marks archived session hits, and returns only those for archived=true, like upstream's Archived chip", async () =>
	{
		seedSession(
			"s-active",
			{
				title: "login active",
			},
		);
		seedSession(
			"s-archived",
			{
				title: "login archived",
			},
		);
		seedSession(
			"s-content-active",
			{
				title: "Active mention",
				content: "the invoice screen",
			},
		);
		seedSession(
			"s-content-archived",
			{
				title: "Archived mention",
				content: "the invoice screen",
			},
		);
		seedFile("/projects/alpha/login.md", "login notes");
		db.index
			.insert(schema.archivedSessions)
			.values([
				{
					sessionId: "s-archived",
					archivedAt: 1,
				},
				{
					sessionId: "s-content-archived",
					archivedAt: 1,
				},
			])
			.run();

		const archivedById = (items: UnifiedSearchItem[]) =>
			Object.fromEntries(items.map((item) => [item.id, item.archived]));
		expect(
			{
				archived: (
					await search(
						{
							query: "login",
							archived: "true",
						},
					)
				).map((item) => item.id),
				unfiltered: archivedById(
					await search(
						{
							query: "login",
						},
					),
				),
				paletteContent: archivedById(
					await search(
						{
							query: "invoice",
							palette: "true",
						},
					),
				),
			},
		).toStrictEqual(
			{
				archived: ["s-archived"],
				unfiltered:
				{
					"/projects/alpha/login.md": undefined,
					"s-active": false,
					"s-archived": true,
				},
				paletteContent:
				{
					"s-content-active": false,
					"s-content-archived": true,
				},
			},
		);
	});

	it("leads a palette search with titles and PR numbers from every session, then folders and branches from the 50 newest", async () =>
	{
		const old = NOW - 90 * DAY;
		seedSession(
			"s-pr",
			{
				title: "Old pull request",
				mtimeMs: old,
				prNumber: 1657,
			},
		);
		seedSession(
			"s-title",
			{
				title: "Fix login-flow",
				mtimeMs: old,
			},
		);
		seedSession(
			"s-content",
			{
				title: "Mentions it",
				content: "login flow and widget and 1657",
			},
		);
		seedSession(
			"s-branch-archived",
			{
				title: "Archived branch",
				mtimeMs: old,
				gitBranch: "widget-archived",
			},
		);
		db.index
			.insert(schema.archivedSessions)
			.values(
				{
					sessionId: "s-branch-archived",
					archivedAt: 1,
				},
			)
			.run();
		// 48 fillers and s-content leave one place in the unarchived window.
		for (let index = 0; index < 48; index += 1)
		{
			seedSession(
				`s-filler-${index}`,
				{
					title: "Filler",
				},
			);
		}
		seedSession(
			"s-branch-50th",
			{
				title: "Newer branch",
				mtimeMs: NOW - 2 * DAY,
				gitBranch: "widget-newer",
			},
		);
		seedSession(
			"s-branch-51st",
			{
				title: "Older branch",
				mtimeMs: NOW - 3 * DAY,
				projectId: "proj-b",
				gitBranch: "widget-older",
			},
		);

		const paletteIds = async (query: string) =>
			(
				await search(
					{
						query,
						palette: "true",
					},
				)
			).map((item) => item.id);
		expect(
			{
				title: await paletteIds("login flow"),
				prNumber: await paletteIds("#1657"),
				branch: await paletteIds("widget"),
				folderOutsideWindow: await paletteIds("beta"),
				page: (
					await search(
						{
							query: "widget",
						},
					)
				).map((item) => item.id),
			},
		).toStrictEqual(
			{
				title: ["s-title", "s-content"],
				prNumber: ["s-pr", "s-content"],
				branch: ["s-branch-50th", "s-branch-archived", "s-content"],
				folderOutsideWindow: [],
				page: ["s-content"],
			},
		);
		const [pullRequest] = await search(
			{
				query: "1657",
				palette: "true",
			},
		);
		expect(pullRequest).toStrictEqual(
			{
				kind: "session",
				id: "s-pr",
				title: "Old pull request",
				titleMatches: [],
				projectId: "proj-a",
				projectName: "Alpha",
				mtime: new Date(old).toISOString(),
				archived: false,
				prNumber: 1657,
			},
		);
	});

	it("filters by date", async () =>
	{
		seedSession(
			"s-hour",
			{
				title: "login hour",
				mtimeMs: NOW - HOUR,
			},
		);
		seedSession(
			"s-3d",
			{
				title: "login three days",
				mtimeMs: NOW - 3 * DAY,
			},
		);
		seedSession(
			"s-20d",
			{
				title: "login twenty days",
				mtimeMs: NOW - 20 * DAY,
			},
		);
		seedSession(
			"s-60d",
			{
				title: "login sixty days",
				mtimeMs: NOW - 60 * DAY,
			},
		);

		const ids = async (date: string) =>
			(
				await search(
					{
						query: "login",
						date,
					},
				)
			)
				.map((item) => item.id)
				.toSorted();

		expect(await ids("today")).toStrictEqual(["s-hour"]);
		expect(await ids("week")).toStrictEqual(["s-3d", "s-hour"]);
		expect(await ids("month")).toStrictEqual(["s-20d", "s-3d", "s-hour"]);
	});

	it("limits results to 25 by default and honours an explicit limit", async () =>
	{
		for (let index = 0; index < 30; index += 1)
		{
			seedSession(
				`s-${index}`,
				{
					title: `login ${index}`,
				},
			);
		}

		expect(
			await search(
				{
					query: "login",
				},
			),
		).toHaveLength(25);
		expect(
			await search(
				{
					query: "login",
					limit: "5",
				},
			),
		).toHaveLength(5);
	});

	it.each([
		{
			type: "bogus",
		},
		{
			date: "year",
		},
		{
			limit: "0",
		},
		{
			limit: "abc",
		},
	])("rejects invalid parameters %o", (parameters) =>
	{
		const response = request(
			{
				query: "login",
				...parameters,
			},
		);
		expect(response.status).toBe(400);
	});
});
