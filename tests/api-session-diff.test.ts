import {QueryClient} from "@tanstack/react-query";
import {appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	formatDiffScope,
	parseDiffScope,
	resolveAbsoluteDiffPath,
	SessionDiffFileImagesResponseSchema,
	SessionDiffFileLinesResponseSchema,
	SessionDiffFileResponseSchema,
	type SessionDiffFileResponse,
	type SessionDiffQueryFlags,
	SessionDiffResponseSchema,
	SessionDiffScopesResponseSchema,
	sessionDiffFileImagesQueryOptions,
	sessionDiffFileLinesQueryOptions,
	sessionDiffFileQueryOptions,
	sessionDiffQueryOptions,
	sessionDiffScopesQueryOptions,
} from "../src/lib/api/session-diff";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";
import {SIGNATURE_BYTES} from "../src/lib/incremental-jsonl";
import {parseJsonlRecord, type JsonlRecord} from "../src/lib/schemas";
import {currentPerfCounters, withPerfScope} from "../src/lib/perf/server-scope";
import {buildScopeDiff, listScopes, readDiffFileImages, readDiffFileSides} from "../src/lib/session-diff";
import
{
	handleSessionDiffImagesRequest,
	handleSessionDiffRequest,
	handleSessionDiffScopesRequest,
	resolveRepoRoot,
	sessionRepos,
	type SessionDiffHandlerDependencies,
} from "../src/lib/session-diff-handler";
import {readEditedFilePaths, readSessionProvenance, resetSessionProvenanceCache} from "../src/lib/session-provenance";
import {runGit} from "./git-fixture";

const SESSION_ID = "session-diff-100";
const LARGE_LINE_COUNT = 2100;
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==";
const PNG_2X1 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=";

let db: AppDb;
let repository: string;
let commitCounter = 0;

function git(...arguments_: string[]): string
{
	commitCounter += 1;
	const date = `2026-01-01T00:00:${String(commitCounter % 60).padStart(2, "0")}Z`;
	return runGit(
		repository,
		arguments_,
		{
			env:
			{
				GIT_AUTHOR_DATE: date,
				GIT_COMMITTER_DATE: date,
			},
		},
	);
}

function write(path: string, content: string): void
{
	writeFileSync(join(repository, path), content);
}

function insertSession(cwd: string | null, filePath = `/transcripts/${SESSION_ID}.jsonl`): void
{
	db.index
		.insert(schema.projects)
		.values(
			{
				id: "project-diff-100",
				name: "example",
				projectPath: "/example",
				updatedAt: 0,
			},
		)
		.run();
	db.index
		.insert(schema.sessions)
		.values(
			{
				id: SESSION_ID,
				projectId: "project-diff-100",
				title: "Diff example",
				firstPrompt: null,
				summary: null,
				customTitle: null,
				messageCount: 4,
				gitBranch: "feature",
				cwd,
				isSidechain: 0,
				createdAt: 946_598_400_000,
				mtimeMs: 946_684_800_000,
				filePath,
			},
		)
		.run();
}

function record(value: Record<string, unknown>): JsonlRecord
{
	const parsed = parseJsonlRecord(JSON.stringify(value));
	if (parsed === null) throw new Error(`Invalid JSONL fixture: ${JSON.stringify(value)}`);
	return parsed;
}

function userPrompt(uuid: string, text: string): JsonlRecord
{
	return record(
		{
			type: "user",
			uuid,
			parentUuid: null,
			sessionId: SESSION_ID,
			timestamp: "2026-09-29T00:00:00.000Z",
			message:
			{
				role: "user",
				content: text,
			},
		},
	);
}

function writeResult(uuid: string, filePath: string, content: string): JsonlRecord
{
	return record(
		{
			type: "user",
			uuid,
			parentUuid: `assistant-${uuid}`,
			sessionId: SESSION_ID,
			timestamp: "2026-09-29T00:00:00.000Z",
			message:
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						tool_use_id: `toolu_${uuid}`,
						content: "ok",
					},
				],
			},
			toolUseResult:
			{
				type: "create",
				filePath,
				content,
				structuredPatch: [],
				originalFile: null,
			},
			sourceToolAssistantUUID: `assistant-${uuid}`,
		},
	);
}

function sessionRecords(cwd: string): JsonlRecord[]
{
	return [
		userPrompt("prompt-1", "Add notes"),
		writeResult("result-1", join(cwd, "notes.md"), "first\nsecond\n"),
		userPrompt("prompt-2", "Add todo"),
		writeResult("result-2", join(cwd, "todo.md"), "only\n"),
	];
}

function dependencies(overrides: Partial<SessionDiffHandlerDependencies> = {}): SessionDiffHandlerDependencies
{
	return {
		index: db.index,
		resolveDirectory: async (cwd) => Promise.resolve(cwd),
		listScopes: async (cwd) => listScopes(cwd),
		buildScopeDiff: async (cwd, scope, options) => buildScopeDiff(cwd, scope, options),
		readRecords: async () => Promise.resolve(sessionRecords(repository)),
		readEditedFilePaths: async () => Promise.resolve([join(repository, "notes.md"), join(repository, "todo.md")]),
		resolveRepoRoot: async (directory) => Promise.resolve(directory),
		readDiffFileSides: async (root, scope, file) => readDiffFileSides(root, scope, file),
		readDiffFileImages: async (root, scope, file) => readDiffFileImages(root, scope, file),
		...overrides,
	};
}

function query(parameters: Record<string, string>): URLSearchParams
{
	return new URLSearchParams(parameters);
}

async function diffBody(response: Response)
{
	return SessionDiffResponseSchema.parse(await response.json());
}

// The repository every test starts from: main holds keep.txt, and feature, checked out, edits it in one commit. It is
// built once per file with three git processes and copied for each test, because forking git in a per-test hook
// outlasted the hook timeout on a loaded machine, even for tests that never touch the repository.
let templateRepository: string;
// The commit dates the template's two commits took from the git() counter, which each test continues from.
const INITIAL_COMMIT_COUNTER = 5;
const TEMPLATE_COMMIT_COUNTER = 8;

function fastImportData(text: string): string
{
	return `data ${String(Buffer.byteLength(text))}\n${text}\n`;
}

function fastImportCommit(ref: string, counter: number, message: string, body: string): string
{
	const identity = `Alice <alice@example.com> ${String(Date.parse("2026-01-01T00:00:00Z") / 1000 + counter)} +0000`;
	return `commit ${ref}\nauthor ${identity}\ncommitter ${identity}\n${fastImportData(message)}${body}`;
}

beforeAll(() =>
{
	templateRepository = mkdtempSync(join(tmpdir(), "api-session-diff-template-"));
	runGit(templateRepository, ["init", "--quiet", "--initial-branch=feature"]);
	appendFileSync(join(templateRepository, ".git", "config"), "[user]\n\temail = alice@example.com\n\tname = Alice\n");
	runGit(
		templateRepository,
		["fast-import", "--quiet"],
		{
			input: [
				`blob\nmark :1\n${fastImportData("one\ntwo\n")}`,
				fastImportCommit(
					"refs/heads/main",
					INITIAL_COMMIT_COUNTER,
					"Initial commit.\n",
					"M 100644 :1 keep.txt\n\n",
				),
				`blob\nmark :2\n${fastImportData("one\nTWO\n")}`,
				fastImportCommit(
					"refs/heads/feature",
					TEMPLATE_COMMIT_COUNTER,
					"Edit keep.\n",
					"from refs/heads/main\nM 100644 :2 keep.txt\n\n",
				),
			].join(""),
		},
	);
	runGit(templateRepository, ["reset", "--quiet", "--hard"]);
});

afterAll(() =>
{
	rmSync(
		templateRepository,
		{
			recursive: true,
			force: true,
		},
	);
});

beforeEach(() =>
{
	repository = mkdtempSync(join(tmpdir(), "api-session-diff-test-"));
	cpSync(
		templateRepository,
		repository,
		{
			recursive: true,
		},
	);
	commitCounter = TEMPLATE_COMMIT_COUNTER;
	db = openTestDb();
});

afterEach(() =>
{
	db.close();
	rmSync(
		repository,
		{
			recursive: true,
			force: true,
		},
	);
});

describe("parseDiffScope / formatDiffScope", () =>
{
	it("round-trips every scope form", () =>
	{
		const scopes = [
			"branch",
			"uncommitted",
			"commit:0123456789abcdef0123456789abcdef01234567",
			"session",
			"turn:prompt-1",
		];
		expect(
			scopes.map((scope) =>
			{
				const parsed = parseDiffScope(scope);
				return parsed === null ? null : formatDiffScope(parsed);
			}),
		).toStrictEqual(scopes);
	});

	it("rejects malformed scopes", () =>
	{
		expect(["", "commit:", "commit:--output=x", "turn:", "everything"].map(parseDiffScope)).toStrictEqual([
			null,
			null,
			null,
			null,
			null,
		]);
	});
});

describe("handleSessionDiffRequest", () =>
{
	it("returns 404 for an unknown session", async () =>
	{
		const response = await handleSessionDiffRequest("missing", query({}), dependencies());

		expect(response.status).toBe(404);
		expect(await response.json()).toStrictEqual(
			{
				error: "Session not found",
			},
		);
	});

	it("returns 422 when the session has no working directory", async () =>
	{
		insertSession(null);

		const response = await handleSessionDiffRequest(SESSION_ID, query({}), dependencies());

		expect(response.status).toBe(422);
		expect(await response.json()).toStrictEqual(
			{
				error: "Session has no working directory",
			},
		);
	});

	it("returns 400 for an invalid scope or whitespace flag", async () =>
	{
		insertSession(repository);

		const badScope = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: "everything",
				},
			),
			dependencies(),
		);
		const badWhitespace = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					ws: "yes",
				},
			),
			dependencies(),
		);

		expect([badScope.status, badWhitespace.status]).toStrictEqual([400, 400]);
	});

	it("defaults to the branch scope with file list, stats, and patches", async () =>
	{
		insertSession(repository);

		const body = await diffBody(await handleSessionDiffRequest(SESSION_ID, query({}), dependencies()));

		expect(body).toStrictEqual(
			{
				scope: "branch",
				source: "git",
				root: repository,
				stats:
				{
					files: 1,
					additions: 1,
					deletions: 1,
				},
				files: [
					{
						path: "keep.txt",
						status: "modified",
						additions: 1,
						deletions: 1,
						binary: false,
						patchLineCount: 8,
						patch: expect.stringMatching(
							/^diff --git a\/keep\.txt b\/keep\.txt\nindex [0-9a-f]+\.\.[0-9a-f]+ 100644\n--- a\/keep\.txt\n\+\+\+ b\/keep\.txt\n@@ -1,2 \+1,2 @@\n one\n-two\n\+TWO\n$/,
						),
					},
				],
			},
		);
	});

	it("round-trips a commit scope and honours the whitespace flag", async () =>
	{
		write("keep.txt", "one\nTWO  \n");
		write("added.txt", "added\n");
		git("add", ".");
		git("commit", "--message", "Whitespace and add.");
		const sha = git("rev-parse", "HEAD");
		insertSession(repository);

		const withWhitespace = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: `commit:${sha}`,
					},
				),
				dependencies(),
			),
		);
		const withoutWhitespace = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: `commit:${sha}`,
						ws: "1",
					},
				),
				dependencies(),
			),
		);

		expect([
			withWhitespace.scope,
			withWhitespace.files.map((file) => file.path),
			withoutWhitespace.scope,
			withoutWhitespace.files.map((file) => (
			{
				...file,
				patch: file.whitespaceOnly === true ? file.patch : "(patch)",
			})),
		]).toStrictEqual([
			`commit:${sha}`,
			["added.txt", "keep.txt"],
			`commit:${sha}`,
			[
				{
					path: "added.txt",
					status: "added",
					additions: 1,
					deletions: 0,
					binary: false,
					patchLineCount: 7,
					patch: "(patch)",
				},
				{
					path: "keep.txt",
					status: "modified",
					additions: 1,
					deletions: 1,
					binary: false,
					whitespaceOnly: true,
					patchLineCount: 0,
					patch: "",
				},
			],
		]);
	});

	it("carries a mode change through the strict response schema", async () =>
	{
		chmodSync(join(repository, "keep.txt"), 0o755);
		git("update-index", "--chmod=+x", "keep.txt");
		git("commit", "--message", "Make keep executable.");
		const sha = git("rev-parse", "HEAD");
		insertSession(repository);

		const body = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: `commit:${sha}`,
					},
				),
				dependencies(),
			),
		);

		expect(body.files).toStrictEqual([
			{
				path: "keep.txt",
				status: "modified",
				additions: 0,
				deletions: 0,
				binary: false,
				modeChange:
				{
					previous: "100644",
					next: "100755",
				},
				patchLineCount: 3,
				patch: "diff --git a/keep.txt b/keep.txt\nold mode 100644\nnew mode 100755\n",
			},
		]);
	});

	it("returns 404 for a commit that does not exist", async () =>
	{
		insertSession(repository);

		const response = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: `commit:${"f".repeat(40)}`,
				},
			),
			dependencies(),
		);

		expect(response.status).toBe(404);
	});

	it("falls back to session edits when the repository is gone", async () =>
	{
		insertSession(repository);

		const body = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: "branch",
					},
				),
				dependencies(
					{
						resolveDirectory: async () => Promise.resolve(null),
					},
				),
			),
		);

		expect(body).toStrictEqual(
			{
				scope: "session",
				source: "session-edits",
				root: repository,
				stats:
				{
					files: 2,
					additions: 3,
					deletions: 0,
				},
				files: [
					{
						path: "notes.md",
						status: "added",
						additions: 2,
						deletions: 0,
						binary: false,
						patchLineCount: expect.any(Number),
						patch: expect.stringContaining("+second"),
					},
					{
						path: "todo.md",
						status: "added",
						additions: 1,
						deletions: 0,
						binary: false,
						patchLineCount: expect.any(Number),
						patch: expect.stringContaining("+only"),
					},
				],
			},
		);
	});

	it("restricts a turn scope to that turn's edits", async () =>
	{
		insertSession(repository);

		const body = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: "turn:prompt-2",
					},
				),
				dependencies(),
			),
		);

		expect([body.scope, body.source, body.root, body.files.map((file) => file.path)]).toStrictEqual([
			"turn:prompt-2",
			"session-edits",
			repository,
			["todo.md"],
		]);
	});

	it("serves the repository toplevel as the root of a git scope, asking once per request", async () =>
	{
		const calls: string[] = [];
		insertSession(join(repository, "nested"));

		const body = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: "branch",
					},
				),
				dependencies(
					{
						buildScopeDiff: async () =>
							Promise.resolve(
								{
									kind: "ok",
									patch: "",
									files: [],
								},
							),
						resolveRepoRoot: async (directory) =>
						{
							calls.push(directory);
							return Promise.resolve("/repo");
						},
					},
				),
			),
		);

		expect([body.root, calls]).toStrictEqual(["/repo", [join(repository, "nested")]]);
	});

	it("diffs one of the session's repositories named by repo, and refuses any other", async () =>
	{
		insertSession("/w/main");
		const built: [string, string][] = [];
		const overrides: Partial<SessionDiffHandlerDependencies> =
		{
			readEditedFilePaths: async (filePath) =>
				Promise.resolve(filePath === `/transcripts/${SESSION_ID}.jsonl` ? ["/w/peer/b.ts"] : []),
			buildScopeDiff: async (directory, scope) =>
			{
				built.push([directory, formatDiffScope(scope)]);
				return Promise.resolve(
					{
						kind: "ok",
						patch: "",
						files: [],
					},
				);
			},
		};
		const results = [];
		for (const repo of [
			{
				repo: "/w/peer",
			},
			{
				repo: "/w/main",
			},
			{},
			{
				repo: "/w/other",
			},
			{
				repo: "",
			},
		])
		{
			const parameters = query(
				{
					scope: "uncommitted",
					...repo,
				},
			);
			const response = await handleSessionDiffRequest(SESSION_ID, parameters, dependencies(overrides));
			results.push([response.status, await response.json()]);
		}

		const served = (root: string) => [
			200,
			{
				scope: "uncommitted",
				source: "git",
				root,
				stats:
				{
					files: 0,
					additions: 0,
					deletions: 0,
				},
				files: [],
			},
		];
		const refused = [
			400,
			{
				error: "Not one of the session's repositories",
			},
		];
		expect(
			{
				results,
				built,
			},
		).toStrictEqual(
			{
				results: [served("/w/peer"), served("/w/main"), served("/w/main"), refused, refused],
				built: [
					["/w/peer", "uncommitted"],
					["/w/main", "uncommitted"],
					["/w/main", "uncommitted"],
				],
			},
		);
	});

	it("serves the session cwd as the root of session-edit scopes", async () =>
	{
		const calls: string[] = [];
		insertSession(repository);

		const body = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: "session",
					},
				),
				dependencies(
					{
						resolveRepoRoot: async (directory) =>
						{
							calls.push(directory);
							return Promise.resolve("/repo");
						},
					},
				),
			),
		);

		expect([body.root, calls]).toStrictEqual([repository, []]);
	});

	it("lists only the named repository's edits in session-edit scopes, by paths from its root", async () =>
	{
		insertSession(repository);
		const overrides: Partial<SessionDiffHandlerDependencies> =
		{
			readRecords: async () =>
				Promise.resolve([
					userPrompt("prompt-1", "Edit both"),
					writeResult("result-1", join(repository, "notes.md"), "first\n"),
					writeResult("result-2", "/w/peer/src/a.ts", "peer\n"),
					// A repository nested in the peer's directory is another repository.
					writeResult("result-3", "/w/peer/nested/b.ts", "nested\n"),
				]),
			readEditedFilePaths: async () =>
				Promise.resolve([join(repository, "notes.md"), "/w/peer/src/a.ts", "/w/peer/nested/b.ts"]),
			resolveRepoRoot: async (directory) => Promise.resolve(directory === "/w/peer/src" ? "/w/peer" : directory),
		};
		const listed = async (parameters: Record<string, string>) =>
		{
			const {root, files} = await diffBody(
				await handleSessionDiffRequest(SESSION_ID, query(parameters), dependencies(overrides)),
			);
			return {
				root,
				paths: files.map(({path}) => path),
			};
		};

		expect(
			{
				session: await listed(
					{
						scope: "session",
						repo: "/w/peer",
					},
				),
				turn: await listed(
					{
						scope: "turn:prompt-1",
						repo: "/w/peer",
					},
				),
				withoutRepo: await listed(
					{
						scope: "session",
					},
				),
			},
		).toStrictEqual(
			{
				session:
				{
					root: "/w/peer",
					paths: ["src/a.ts"],
				},
				turn:
				{
					root: "/w/peer",
					paths: ["src/a.ts"],
				},
				withoutRepo:
				{
					root: repository,
					paths: ["notes.md", "/w/peer/nested/b.ts", "/w/peer/src/a.ts"],
				},
			},
		);
	});

	it("returns 404 for an unknown turn", async () =>
	{
		insertSession(repository);

		const response = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: "turn:nope",
				},
			),
			dependencies(),
		);

		expect(response.status).toBe(404);
	});

	it("omits large patches and serves them lazily by file", async () =>
	{
		write(
			"large.txt",
			Array.from(
				{
					length: LARGE_LINE_COUNT,
				},
				(_, i) => `line ${i}`,
			).join("\n"),
		);
		insertSession(repository);

		const list = await diffBody(
			await handleSessionDiffRequest(
				SESSION_ID,
				query(
					{
						scope: "branch",
					},
				),
				dependencies(),
			),
		);
		const lazyResponse = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: "branch",
					file: "large.txt",
				},
			),
			dependencies(),
		);
		const lazy = SessionDiffFileResponseSchema.parse(await lazyResponse.json());
		const missing = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: "branch",
					file: "nope.txt",
				},
			),
			dependencies(),
		);

		const large = list.files.find((file) => file.path === "large.txt");
		expect([
			large?.patch,
			large?.additions,
			lazy.root,
			lazy.scope,
			lazy.file.path,
			lazy.file.patch?.split("\n").filter((line) => line.startsWith("+line ")).length,
			lazy.file.patchLineCount,
			missing.status,
		]).toStrictEqual([
			null,
			LARGE_LINE_COUNT,
			repository,
			"branch",
			"large.txt",
			LARGE_LINE_COUNT,
			large?.patchLineCount,
			404,
		]);
	});
});

describe("handleSessionDiffRequest &lines=1 (upstream getDiffFileContent)", () =>
{
	it("serves both sides of one file of a git scope, read from the repository toplevel", async () =>
	{
		insertSession(repository);
		write("keep.txt", "one\nTWO\nthree\n");

		const response = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: "branch",
					ws: "0",
					file: "keep.txt",
					lines: "1",
				},
			),
			dependencies(),
		);

		expect(
			{
				status: response.status,
				body: SessionDiffFileLinesResponseSchema.parse(await response.json()),
			},
		).toStrictEqual(
			{
				status: 200,
				body:
				{
					scope: "branch",
					oldText: "one\ntwo\n",
					newText: "one\nTWO\nthree\n",
				},
			},
		);
	});

	it("passes the file's old path and status to the reader", async () =>
	{
		insertSession(repository);
		git("mv", "keep.txt", "kept.txt");
		const calls: unknown[] = [];

		const response = await handleSessionDiffRequest(
			SESSION_ID,
			query(
				{
					scope: "uncommitted",
					file: "kept.txt",
					lines: "1",
				},
			),
			dependencies(
				{
					resolveRepoRoot: async () => Promise.resolve("/repo-root"),
					readDiffFileSides: async (root, scope, file) =>
					{
						calls.push(
							{
								root,
								scope,
								file,
							},
						);
						return Promise.resolve(
							{
								oldText: "a\n",
								newText: "b\n",
							},
						);
					},
				},
			),
		);

		expect(
			{
				status: response.status,
				calls,
			},
		).toStrictEqual(
			{
				status: 200,
				calls: [
					{
						root: "/repo-root",
						scope:
						{
							kind: "uncommitted",
						},
						file:
						{
							path: "kept.txt",
							oldPath: "keep.txt",
							status: "renamed",
						},
					},
				],
			},
		);
	});

	it("returns 404 for a file not in the diff, a path the reader refuses, and scopes with no checkout", async () =>
	{
		insertSession(repository);
		const requests: [Record<string, string>, Partial<SessionDiffHandlerDependencies>][] = [
			[
				{
					scope: "branch",
					file: "missing.txt",
					lines: "1",
				},
				{},
			],
			[
				{
					scope: "branch",
					file: "keep.txt",
					lines: "1",
				},
				{
					readDiffFileSides: async () => Promise.resolve(null),
				},
			],
			[
				{
					scope: "session",
					file: "notes.md",
					lines: "1",
				},
				{},
			],
			[
				{
					scope: "turn:prompt-1",
					file: "notes.md",
					lines: "1",
				},
				{},
			],
			[
				{
					scope: "branch",
					file: "notes.md",
					lines: "1",
				},
				{
					resolveDirectory: async () => Promise.resolve(null),
				},
			],
		];
		const results = [];
		for (const [parameters, overrides] of requests)
		{
			const response = await handleSessionDiffRequest(SESSION_ID, query(parameters), dependencies(overrides));
			results.push(
				{
					status: response.status,
					body: await response.json(),
				},
			);
		}

		expect(results).toStrictEqual([
			{
				status: 404,
				body:
				{
					error: "File not in diff",
				},
			},
			{
				status: 404,
				body:
				{
					error: "File not in diff",
				},
			},
			{
				status: 404,
				body:
				{
					error: "No checkout",
				},
			},
			{
				status: 404,
				body:
				{
					error: "No checkout",
				},
			},
			{
				status: 404,
				body:
				{
					error: "No checkout",
				},
			},
		]);
	});
});

describe("handleSessionDiffImagesRequest (upstream fetchFileImages)", () =>
{
	function writeImage(path: string, base64: string): void
	{
		writeFileSync(join(repository, path), Buffer.from(base64, "base64"));
	}

	async function requestImages(
		parameters: Record<string, string>,
		overrides: Partial<SessionDiffHandlerDependencies> = {},
	)
	{
		const response = await handleSessionDiffImagesRequest(SESSION_ID, query(parameters), dependencies(overrides));
		const body: unknown = await response.json();
		return {
			status: response.status,
			body: response.status === 200 ? SessionDiffFileImagesResponseSchema.parse(body) : body,
		};
	}

	it("serves an image's bytes before and after the change, null for a side that doesn't exist", async () =>
	{
		insertSession(repository);
		writeImage("a.png", PNG_1X1);
		writeImage("deleted.png", PNG_1X1);
		writeImage("old.png", PNG_2X1);
		git("add", "a.png", "deleted.png", "old.png");
		git("commit", "--quiet", "--message", "Add images.");
		const sha = git("rev-parse", "HEAD");
		writeImage("a.png", PNG_2X1);
		git("rm", "--quiet", "deleted.png");
		git("mv", "old.png", "renamed.png");
		writeImage("added.png", PNG_2X1);

		const requests = [
			["uncommitted", "a.png"],
			["uncommitted", "added.png"],
			["uncommitted", "deleted.png"],
			["uncommitted", "renamed.png"],
			// The commit's own bytes, not the working tree's.
			[`commit:${sha}`, "a.png"],
		] as const;
		const results = [];
		for (const [scope, path] of requests)
			results.push(
				await requestImages(
					{
						scope,
						path,
					},
				),
			);

		const small = `data:image/png;base64,${PNG_1X1}`;
		const wide = `data:image/png;base64,${PNG_2X1}`;
		expect(results).toStrictEqual(
			[
				[small, wide],
				[null, wide],
				[small, null],
				[wide, wide],
				[null, small],
			].map(([before, after]) => (
			{
				status: 200,
				body:
				{
					before,
					after,
				},
			})),
		);
	});

	it("refuses a path that isn't an image, and answers other refusals as &lines=1 does", async () =>
	{
		insertSession(repository);
		writeImage("a.png", PNG_1X1);
		const requests: [Record<string, string>, Partial<SessionDiffHandlerDependencies>][] = [
			[
				{
					scope: "uncommitted",
				},
				{},
			],
			[
				{
					scope: "branch",
					path: "keep.txt",
				},
				{},
			],
			[
				{
					scope: "everything",
					path: "a.png",
				},
				{},
			],
			[
				{
					scope: "uncommitted",
					path: "../outside.png",
				},
				{},
			],
			[
				{
					scope: "uncommitted",
					path: "a.png",
				},
				{
					readDiffFileImages: async () => Promise.resolve(null),
				},
			],
			[
				{
					scope: "uncommitted",
					path: "a.png",
					repo: "/w/other",
				},
				{},
			],
			[
				{
					scope: "session",
					path: "chart.png",
				},
				{
					readRecords: async () =>
						Promise.resolve([
							userPrompt("prompt-1", "Add chart"),
							writeResult("result-1", join(repository, "chart.png"), "fake\n"),
						]),
				},
			],
		];
		const results = [];
		for (const [parameters, overrides] of requests) results.push(await requestImages(parameters, overrides));

		expect(results).toStrictEqual(
			(
				[
					[400, "Not an image path"],
					[400, "Not an image path"],
					[400, "Invalid diff scope"],
					[404, "File not in diff"],
					[404, "File not in diff"],
					[400, "Not one of the session's repositories"],
					[404, "No checkout"],
				] as const
			).map(([status, error]) => (
			{
				status,
				body:
				{
					error,
				},
			})),
		);
	});
});

describe("resolveRepoRoot", () =>
{
	it("resolves a subdirectory to the realpath of the repository toplevel", async () =>
	{
		mkdirSync(join(repository, "nested"));

		expect(await resolveRepoRoot(join(repository, "nested"))).toBe(realpathSync(repository));
	});

	it("returns null outside a repository", async () =>
	{
		const outside = mkdtempSync(join(tmpdir(), "api-session-diff-outside-"));
		try
		{
			expect(await resolveRepoRoot(outside)).toBeNull();
		}
		finally
		{
			rmSync(
				outside,
				{
					recursive: true,
					force: true,
				},
			);
		}
	});
});

describe("sessionRepos", () =>
{
	it("lists the cwd's repository first, then each other repository the session edited once", async () =>
	{
		const roots: Record<string, string> =
		{
			"/w/main": "/w/main",
			"/w/main/src": "/w/main",
			"/w/peer": "/w/peer",
			"/w/peer/src": "/w/peer",
		};
		const paths = ["/w/peer/b.ts", "/w/main/a.ts", "/w/main/src/c.ts", "/w/peer/src/d.ts", "/outside/e.ts"];
		const resolver =
		{
			resolveRepoRoot: async (directory: string) => Promise.resolve(roots[directory] ?? null),
		};
		const main =
		{
			root: "/w/main",
			primary: true,
		};
		const peer =
		{
			root: "/w/peer",
			primary: false,
		};

		expect(
			await Promise.all([
				sessionRepos(paths, "/w/main", resolver),
				sessionRepos([], "/w/main/src", resolver),
				sessionRepos(paths.slice(0, 1), "/outside", resolver),
			]),
		).toStrictEqual([[main, peer], [main], [peer]]);
	});
});

describe("resolveAbsoluteDiffPath", () =>
{
	it("joins a relative path onto the root and passes an absolute path through", () =>
	{
		expect([
			resolveAbsoluteDiffPath("/repo", "src/a.ts"),
			resolveAbsoluteDiffPath("/repo/", "src/a.ts"),
			resolveAbsoluteDiffPath("/repo", "/elsewhere/b.ts"),
		]).toStrictEqual(["/repo/src/a.ts", "/repo/src/a.ts", "/elsewhere/b.ts"]);
	});
});

describe("handleSessionDiffScopesRequest", () =>
{
	it("returns 404 for an unknown session", async () =>
	{
		const response = await handleSessionDiffScopesRequest("missing", query({}), dependencies());

		expect(response.status).toBe(404);
	});

	it("returns 422 when the session has no working directory", async () =>
	{
		insertSession(null);

		const response = await handleSessionDiffScopesRequest(SESSION_ID, query({}), dependencies());

		expect(response.status).toBe(422);
	});

	it("lists git scopes for the session checkout", async () =>
	{
		write("untracked.txt", "fresh\n");
		insertSession(repository);

		const body = SessionDiffScopesResponseSchema.parse(
			await (await handleSessionDiffScopesRequest(SESSION_ID, query({}), dependencies())).json(),
		);

		expect(body).toStrictEqual(
			{
				kind: "git",
				base: "main",
				baseRef: "main",
				mergeBase: git("merge-base", "main", "HEAD"),
				head: "feature",
				uncommittedAvailable: true,
				commits: [
					{
						sha: git("rev-parse", "HEAD"),
						shortSha: git("rev-parse", "--short", "HEAD"),
						subject: "Edit keep.",
						author: "Alice",
						date: expect.stringMatching(/^2026-01-01T00:00:\d\d/),
					},
				],
				totalCommits: 1,
				repos: [
					{
						root: repository,
						primary: true,
					},
				],
			},
		);
	});

	it("lists the scopes of the repository named by repo, and refuses one that isn't the session's", async () =>
	{
		insertSession("/w/main");
		const listed: string[] = [];
		const results = [];
		for (const repo of ["/w/peer", "/w/other"])
		{
			const response = await handleSessionDiffScopesRequest(
				SESSION_ID,
				query(
					{
						repo,
					},
				),
				dependencies(
					{
						readEditedFilePaths: async () => Promise.resolve(["/w/peer/b.ts"]),
						listScopes: async (directory) =>
						{
							listed.push(directory);
							return Promise.resolve(
								{
									kind: "no-git",
								},
							);
						},
					},
				),
			);
			results.push([response.status, await response.json()]);
		}

		expect(
			{
				results,
				listed,
			},
		).toStrictEqual(
			{
				results: [
					[
						200,
						{
							kind: "no-git",
							repos: [
								{
									root: "/w/main",
									primary: true,
								},
								{
									root: "/w/peer",
									primary: false,
								},
							],
						},
					],
					[
						400,
						{
							error: "Not one of the session's repositories",
						},
					],
				],
				listed: ["/w/peer"],
			},
		);
	});

	it("reports no-git when the repository is gone", async () =>
	{
		insertSession(repository);

		const response = await handleSessionDiffScopesRequest(
			SESSION_ID,
			query({}),
			dependencies(
				{
					resolveDirectory: async () => Promise.resolve(null),
					readEditedFilePaths: async () => Promise.resolve([join(repository, "gone.ts"), "/w/peer/b.ts"]),
					resolveRepoRoot: async (directory) => Promise.resolve(directory === "/w/peer" ? directory : null),
				},
			),
		);

		expect(await response.json()).toStrictEqual(
			{
				kind: "no-git",
				repos: [
					{
						root: "/w/peer",
						primary: false,
					},
				],
			},
		);
	});
});

describe("handleSessionDiffScopesRequest over a transcript file", () =>
{
	it("reads only what was appended since the session detail or an earlier request read it, and a replaced transcript in full", async () =>
	{
		resetSessionProvenanceCache();
		const transcript = join(repository, "transcript.jsonl");
		const lines = (...records: JsonlRecord[]) => records.map((entry) => JSON.stringify(entry) + "\n").join("");
		const first = lines(userPrompt("prompt-1", "Edit both"), writeResult("result-1", "/w/peer/b.ts", "b\n"));
		const appended = lines(
			userPrompt("prompt-2", 'Mention "toolUseResult" and "filePath"'),
			writeResult("result-2", "/w/other/c.ts", "c\n"),
		);
		const replaced = lines(writeResult("result-3", "/w/third/d.ts", "d\n"));
		writeFileSync(transcript, first);
		insertSession("/w/main", transcript);
		const request = async () =>
			withPerfScope("test", async () =>
			{
				const response = await handleSessionDiffScopesRequest(
					SESSION_ID,
					query({}),
					dependencies(
						{
							resolveDirectory: async () => Promise.resolve(null),
							readEditedFilePaths,
						},
					),
				);
				const {repos} = SessionDiffScopesResponseSchema.parse(await response.json());
				return {
					roots: repos.map(({root}) => root),
					...currentPerfCounters()!.jsonl,
				};
			});

		await readSessionProvenance(transcript);
		const unchanged = await request();
		appendFileSync(transcript, appended);
		const grown = await request();
		writeFileSync(transcript, replaced);
		const truncated = await request();
		rmSync(transcript);
		const missing = await request();

		expect(
			{
				unchanged,
				grown,
				truncated,
				missing,
			},
		).toStrictEqual(
			{
				unchanged:
				{
					roots: ["/w/main", "/w/peer"],
					bytesRead: SIGNATURE_BYTES,
					fullScans: 0,
				},
				grown:
				{
					roots: ["/w/main", "/w/peer", "/w/other"],
					bytesRead: SIGNATURE_BYTES + Buffer.byteLength(appended),
					fullScans: 0,
				},
				truncated:
				{
					roots: ["/w/main", "/w/third"],
					bytesRead: Buffer.byteLength(replaced),
					fullScans: 1,
				},
				missing:
				{
					roots: ["/w/main"],
					bytesRead: 0,
					fullScans: 0,
				},
			},
		);
	});
});

describe("session diff query options", () =>
{
	it("requests the named repository and keys it apart from the cwd's, whose requests name none", async () =>
	{
		const requested: string[] = [];
		vi.stubGlobal("fetch", async (input: string) =>
		{
			const url = new URL(input, "http://localhost");
			requested.push(`${url.pathname}${decodeURIComponent(url.search)}`);
			return Promise.resolve(
				Response.json(
					{
						error: "fake",
					},
					{
						status: 404,
					},
				),
			);
		});
		const optionsFor = (repo?: string) =>
		{
			const flags =
				repo === undefined
					? {}
					:
						{
							repo,
						};
			return [
				sessionDiffQueryOptions(SESSION_ID, "branch", flags),
				sessionDiffFileQueryOptions(
					SESSION_ID,
					"branch",
					"a.ts",
					{
						contentKey: "k",
						...flags,
					},
				),
				sessionDiffFileLinesQueryOptions(
					SESSION_ID,
					"branch",
					"a.ts",
					{
						contentKey: "k",
						...flags,
					},
				),
				sessionDiffFileImagesQueryOptions(SESSION_ID, "branch", "a.png", repo),
				sessionDiffScopesQueryOptions(SESSION_ID, repo),
			];
		};
		const all = [...optionsFor("/w/peer"), ...optionsFor()];
		const queryClient = new QueryClient();
		try
		{
			for (const {queryKey, queryFn} of all)
			{
				await queryClient
					.query(
						{
							queryKey,
							queryFn: queryFn as () => Promise<unknown>,
							retry: false,
						},
					)
					.catch(() => undefined);
			}
		}
		finally
		{
			vi.unstubAllGlobals();
		}

		const base = `/api/sessions/${SESSION_ID}/diff`;
		const key = (repo: string | null, ...rest: unknown[]) => ["sessions", SESSION_ID, "diff", repo, ...rest];
		const keys = (repo: string | null) => [
			key(repo, "branch", false),
			key(repo, "branch", false, "file", "a.ts", "k"),
			key(repo, "branch", "lines", "a.ts", "k"),
			key(repo, "branch", "images", "a.png"),
			key(repo, "scopes"),
		];
		expect(
			{
				keys: all.map(({queryKey}) => queryKey),
				requested,
			},
		).toStrictEqual(
			{
				keys: [...keys("/w/peer"), ...keys(null)],
				requested: [
					`${base}?scope=branch&ws=0&repo=/w/peer`,
					`${base}?scope=branch&ws=0&file=a.ts&repo=/w/peer`,
					`${base}?scope=branch&ws=0&file=a.ts&lines=1&repo=/w/peer`,
					`${base}/images?path=a.png&scope=branch&repo=/w/peer`,
					`${base}/scopes?repo=/w/peer`,
					`${base}?scope=branch&ws=0`,
					`${base}?scope=branch&ws=0&file=a.ts`,
					`${base}?scope=branch&ws=0&file=a.ts&lines=1`,
					`${base}/images?path=a.png&scope=branch`,
					`${base}/scopes`,
				],
			},
		);
	});

	it("keys on session, scope, whitespace flag, and file", () =>
	{
		const fileOptions = sessionDiffFileQueryOptions(
			SESSION_ID,
			"branch",
			"src/a.ts",
			{
				contentKey: "modified:3:1:",
			},
		);
		expect([
			sessionDiffQueryOptions(SESSION_ID, "turn:prompt-1").queryKey,
			sessionDiffQueryOptions(
				SESSION_ID,
				"branch",
				{
					hideWhitespace: true,
				},
			).queryKey,
			fileOptions.queryKey,
			sessionDiffScopesQueryOptions(SESSION_ID).queryKey,
		]).toStrictEqual([
			["sessions", SESSION_ID, "diff", null, "turn:prompt-1", false],
			["sessions", SESSION_ID, "diff", null, "branch", true],
			["sessions", SESSION_ID, "diff", null, "branch", false, "file", "src/a.ts", "modified:3:1:"],
			["sessions", SESSION_ID, "diff", null, "scopes"],
		]);

		const response = (patch: string | null): SessionDiffFileResponse => (
		{
			scope: "branch",
			root: "/repo",
			file:
			{
				path: "src/a.ts",
				status: "modified",
				additions: 3,
				deletions: 1,
				binary: false,
				patchLineCount: 4,
				patch,
			},
		});
		const {staleTime, placeholderData} = fileOptions;
		if (typeof staleTime !== "function" || typeof placeholderData !== "function")
		{
			throw new Error("expected staleTime and placeholderData functions");
		}
		const staleTimeOf = (patch: string | null) =>
			staleTime(
				{
					state:
					{
						data: response(patch),
					},
				} as Parameters<typeof staleTime>[0],
			);
		const previous = response("fake patch");
		const placeholderFrom = (sessionId: string, path: string, flags: SessionDiffQueryFlags = {}) =>
			placeholderData(
				previous,
				{
					queryKey: sessionDiffFileQueryOptions(
						sessionId,
						"uncommitted",
						path,
						{
							contentKey: "modified:2:1:",
							...flags,
						},
					).queryKey,
				} as unknown as Parameters<typeof placeholderData>[1],
			);
		expect(
			{
				staleTimes: [staleTimeOf("fake patch"), staleTimeOf(null)],
				placeholders:
				{
					sameFile: placeholderFrom(SESSION_ID, "src/a.ts"),
					otherPath: placeholderFrom(SESSION_ID, "src/b.ts"),
					otherSession: placeholderFrom("other-session", "src/a.ts"),
					otherRepo: placeholderFrom(
						SESSION_ID,
						"src/a.ts",
						{
							repo: "/w/peer",
						},
					),
					noPrevious: placeholderData(undefined, undefined),
				},
			},
		).toStrictEqual(
			{
				staleTimes: [30_000, 0],
				placeholders:
				{
					sameFile: previous,
					otherPath: undefined,
					otherSession: undefined,
					otherRepo: undefined,
					noPrevious: undefined,
				},
			},
		);
	});

	it("keys a file's lines on session, scope, path and patch content, kept 5 minutes (upstream td)", () =>
	{
		const options = sessionDiffFileLinesQueryOptions(
			SESSION_ID,
			"branch",
			"src/a.ts",
			{
				contentKey: "ids:1..2",
			},
		);
		expect(
			{
				key: options.queryKey,
				gcTime: options.gcTime,
			},
		).toStrictEqual(
			{
				key: ["sessions", SESSION_ID, "diff", null, "branch", "lines", "src/a.ts", "ids:1..2"],
				gcTime: 300_000,
			},
		);
	});

	it("keeps both sides forever and rechecks a missing expected side after 30s (upstream id)", () =>
	{
		const staleTime = (
			data:
			{
				oldText: string | null;
				newText: string | null;
			},
			status: string,
		) =>
		{
			const options = sessionDiffFileLinesQueryOptions(
				SESSION_ID,
				"branch",
				"src/a.ts",
				{
					contentKey: "k",
					status: status as "modified",
				},
			);
			const value = options.staleTime;
			if (typeof value !== "function") return value;
			return value(
				{
					state:
					{
						data:
						{
							scope: "branch",
							...data,
						},
					},
				} as Parameters<typeof value>[0],
			);
		};
		expect([
			staleTime(
				{
					oldText: "a",
					newText: "b",
				},
				"modified",
			),
			staleTime(
				{
					oldText: null,
					newText: "b",
				},
				"modified",
			),
			staleTime(
				{
					oldText: "a",
					newText: null,
				},
				"modified",
			),
			staleTime(
				{
					oldText: null,
					newText: "b",
				},
				"added",
			),
			staleTime(
				{
					oldText: "a",
					newText: null,
				},
				"deleted",
			),
		]).toStrictEqual([Infinity, 30_000, 30_000, Infinity, Infinity]);
	});
});
