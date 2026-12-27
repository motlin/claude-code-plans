import {mkdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {eq} from "drizzle-orm";
import {markSessionActive, markSessionEnded} from "../src/lib/active-session-store";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import {sessions, subagents} from "../src/lib/db/schema";
import type {PrStatusWithCheckRuns} from "../src/lib/pr-status";
import {clearSessionRegistry, refreshSessionRegistry} from "../src/lib/session-registry-store";
import {addClient, removeClient} from "../src/lib/sse-broadcast";
import {connectEvents} from "../src/lib/sse-connect-events";
import {Route} from "../src/routes/api/sessions.$id";
import {Route as TranscriptRoute} from "../src/routes/api/sessions.$id.transcript";

/**
 * `/api/sessions/$id` while the first full index is still running. A session
 * whose JSONL is on disk but not indexed yet is pending, not missing; an id
 * with no transcript anywhere is still `null` once indexing finishes.
 */

type ApiHandler = (context: {
	params:
	{
		id: string;
	};
	request: Request;
}) => Response | Promise<Response>;

// The route's module graph loads once, at file import, where no test or hook timeout applies: a cold import on a
// loaded machine can take longer than a whole test's budget. Each test swaps the database and indexing flag instead.
const state = vi.hoisted(() => (
{
	home: "",
	db: undefined as AppDb | undefined,
	indexing: false,
	ghStatus: null as "ok" | "missing" | "auth" | null,
	prStatus: null as PrStatusWithCheckRuns | null,
}));

vi.mock("node:os", async () =>
{
	const os = await vi.importActual<typeof import("node:os")>("node:os");
	state.home = `${os.tmpdir()}/claude-session-detail-indexing-${process.pid}`;
	const homedir = (): string => state.home;
	return {
		...os,
		homedir,
		default:
		{
			...os,
			homedir,
		},
	};
});
vi.mock("../src/lib/db", () => (
{
	getDb: () => state.db,
}));
vi.mock("../src/lib/db/indexer", async () => (
{
	...(await vi.importActual<typeof import("../src/lib/db/indexer")>("../src/lib/db/indexer")),
	isCurrentlyIndexing: () => state.indexing,
}));

vi.mock("../src/lib/pr-status-service", async () => (
{
	...(await vi.importActual<typeof import("../src/lib/pr-status-service")>("../src/lib/pr-status-service")),
	ghStatus: () => state.ghStatus,
	lookupPrStatusWithCheckRuns: () => state.prStatus,
	recheckGh: async () =>
	{
		state.ghStatus = "ok";
		return Promise.resolve();
	},
}));

const projectId = "-Users-alice-projects-workflowy";
const sessionId = "6f1d2c3b-4a5e-4f60-9a1b-2c3d4e5f6a7b";

if (state.home === "") throw new Error("node:os was not mocked before the route loaded");

let db: AppDb;

beforeEach(() =>
{
	db = openTestDb();
	state.db = db;
	const projectDir = join(state.home, ".claude", "projects", projectId);
	mkdirSync(
		projectDir,
		{
			recursive: true,
		},
	);
	const checkout = join(state.home, "projects", "workflowy");
	mkdirSync(
		join(checkout, ".git"),
		{
			recursive: true,
		},
	);
	writeFileSync(join(checkout, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:alice/workflowy.git\n');
	writeFileSync(
		join(projectDir, `${sessionId}.jsonl`),
		JSON.stringify(
			{
				type: "user",
				uuid: "u1",
				sessionId,
				cwd: checkout,
				timestamp: "2026-10-31T12:00:00.000Z",
				message:
				{
					role: "user",
					content: "Fix the flaky sync test",
				},
			},
		) + "\n",
	);
});

afterEach(() =>
{
	db.close();
	rmSync(
		state.home,
		{
			recursive: true,
			force: true,
		},
	);
});

async function getDetail(id: string, indexing: boolean): Promise<unknown>
{
	state.indexing = indexing;
	return get(Route, id);
}

async function get(route: unknown, id: string, query = ""): Promise<unknown>
{
	const handlers = (
		route as
		{
			options:
			{
				server:
				{
					handlers: Record<string, ApiHandler>;
				};
			};
		}
	).options.server.handlers;
	const response = await handlers["GET"]!(
		{
			params:
			{
				id,
			},
			request: new Request(`http://localhost/api/sessions/${id}${query}`),
		},
	);
	return response.json();
}

describe("GET /api/sessions/$id during the first index build", () =>
{
	it("finds a session whose transcript is on disk but not indexed yet", async () =>
	{
		state.ghStatus = "auth";
		const prStatus: PrStatusWithCheckRuns =
		{
			number: 42,
			state: "open",
			url: "https://github.com/alice/workflowy/pull/42",
			checkRuns:
			{
				truncated: true,
				runs: [
					{
						name: "test",
						bucket: "fail",
						url: "https://example.com/runs/test",
					},
					{
						name: "ci/legacy",
						bucket: "cancel",
					},
				],
			},
		};
		state.prStatus = prStatus;
		onTestFinished(() =>
		{
			state.ghStatus = null;
			state.prStatus = null;
		});
		interface Detail
		{
			title: string;
			projectId: string;
			ghStatus: string;
			prStatus: unknown;
			githubRemote: boolean;
			forks?: unknown;
		}
		const body = (await getDetail(sessionId, true)) as Detail | null;
		const forkId = "1a2b3c4d-0000-4000-8000-000000000003";
		writeFileSync(
			join(state.home, ".claude", "projects", projectId, `${forkId}.jsonl`),
			JSON.stringify(
				{
					type: "user",
					uuid: "u1",
					sessionId: forkId,
					timestamp: "2026-10-31T12:00:00.000Z",
					forkedFrom:
					{
						sessionId,
						messageUuid: "u1",
					},
					message:
					{
						role: "user",
						content: "Fix the flaky sync test",
					},
				},
			) + "\n",
		);
		await getDetail(forkId, true);
		const rechecked = (await get(Route, sessionId, "?refreshGh=1")) as Detail | null;

		expect(
			body === null
				? null
				:
					{
						title: body.title,
						projectId: body.projectId,
						ghStatus: body.ghStatus,
						prStatus: body.prStatus,
						githubRemote: body.githubRemote,
						recheckedGhStatus: rechecked?.ghStatus,
						forks: [body.forks, rechecked?.forks],
					},
		).toStrictEqual(
			{
				title: "Fix the flaky sync test",
				projectId,
				ghStatus: "auth",
				prStatus,
				githubRemote: true,
				recheckedGhStatus: "ok",
				forks: [
					undefined,
					[
						{
							sessionId: forkId,
							messageUuid: "u1",
						},
					],
				],
			},
		);
	});

	it("tells tabs that read a transcript before its session was indexed once the session is", async () =>
	{
		const sent: string[] = [];
		const decoder = new TextDecoder();
		const client =
		{
			desiredSize: 1,
			enqueue: (chunk: Uint8Array) => sent.push(decoder.decode(chunk)),
		} as unknown as ReadableStreamDefaultController;
		addClient(client);
		onTestFinished(() =>
		{
			removeClient(client);
		});
		const read = async () =>
		{
			const {records, unindexed} = (await get(TranscriptRoute, sessionId)) as
			{
				records:
				{
					uuid: string;
				}[];
				unindexed?: boolean;
			};
			return {
				uuids: records.map(({uuid}) => uuid),
				unindexed,
			};
		};

		const before = await read();
		await getDetail(sessionId, true);
		const after = await read();
		const {size} = statSync(join(state.home, ".claude", "projects", projectId, `${sessionId}.jsonl`));
		const tails = `{"tails":[{"sessionId":"${sessionId}","byteOffset":${size}}]}`;

		expect(
			{
				before,
				after,
				sent,
				// A tab whose stream opens only now missed the event above.
				onConnect: connectEvents().filter(({type}) => type === "session:transcript-tails"),
			},
		).toStrictEqual(
			{
				before:
				{
					uuids: [],
					unindexed: true,
				},
				after:
				{
					uuids: ["u1"],
					unindexed: undefined,
				},
				sent: [`event: session:transcript-tails\ndata: ${tails}\n\n`],
				onConnect: [
					{
						type: "session:transcript-tails",
						data: tails,
					},
				],
			},
		);
	});

	it("says whether the session has a Claude open, for its subagents too, and nothing while it cannot know", async () =>
	{
		const agentId = "agent-a1";
		const registryDir = join(state.home, "registry");
		mkdirSync(registryDir);
		const readRegistry = async (dir = registryDir) =>
			refreshSessionRegistry(
				dir,
				{
					isAlive: () => true,
					readStartTimes: async () => Promise.resolve(null),
				},
			);
		const live = async () =>
		{
			const answers: unknown[] = [];
			for (const id of [sessionId, agentId])
			{
				const body = (await getDetail(id, true)) as
				{
					live?: boolean;
				} | null;
				answers.push(body?.live);
			}
			return answers;
		};
		clearSessionRegistry();
		onTestFinished(() =>
		{
			clearSessionRegistry();
			markSessionEnded(sessionId);
		});
		await getDetail(sessionId, true);
		db.index
			.insert(subagents)
			.values(
				{
					id: agentId,
					sessionId,
					projectId,
					filePath: `/tmp/test/${agentId}.jsonl`,
					mtimeMs: 1_000,
				},
			)
			.run();

		const lastRecordAt = (mtimeMs: number) =>
			db.index
				.update(sessions)
				.set(
					{
						mtimeMs,
					},
				)
				.where(eq(sessions.id, sessionId))
				.run();

		await readRegistry();
		lastRecordAt(Date.now());
		const recentTranscript = await live();
		lastRecordAt(1_000);
		const closed = await live();
		await readRegistry(join(state.home, "missing"));
		const unreadableRegistry = await live();
		clearSessionRegistry();
		const unreadRegistry = await live();
		markSessionActive(
			sessionId,
			{
				cwd: "/tmp/test",
			},
		);
		const hooked = await live();
		markSessionEnded(sessionId);
		writeFileSync(
			join(registryDir, "4242.json"),
			JSON.stringify(
				{
					pid: 4242,
					sessionId,
					cwd: "/tmp/test",
					startedAt: 946_598_400_000,
					procStart: "Fri Dec 31 00:00:00 1999",
					version: "2.0.0",
					kind: "interactive",
					entrypoint: "cli",
					pidDomain: "darwin",
					status: "idle",
					updatedAt: 946_598_401_000,
					statusUpdatedAt: 946_598_401_000,
				},
			),
		);
		await readRegistry();
		const registered = await live();

		expect(
			{
				recentTranscript,
				closed,
				unreadableRegistry,
				unreadRegistry,
				hooked,
				registered,
			},
		).toStrictEqual(
			{
				recentTranscript: [undefined, undefined],
				closed: [false, false],
				unreadableRegistry: [undefined, undefined],
				unreadRegistry: [undefined, undefined],
				hooked: [true, true],
				registered: [true, true],
			},
		);
	});

	it("names a session with no title source by its folder, else Untitled, never by its id", async () =>
	{
		const projectDir = join(state.home, ".claude", "projects", projectId);
		const folderId = "1a2b3c4d-0000-4000-8000-000000000001";
		const emptyId = "1a2b3c4d-0000-4000-8000-000000000002";
		writeFileSync(
			join(projectDir, `${folderId}.jsonl`),
			JSON.stringify(
				{
					type: "permission-mode",
					permissionMode: "auto",
					sessionId: folderId,
					cwd: "/fake/projects/example-repo",
				},
			) + "\n",
		);
		writeFileSync(
			join(projectDir, `${emptyId}.jsonl`),
			JSON.stringify(
				{
					type: "permission-mode",
					permissionMode: "auto",
					sessionId: emptyId,
				},
			) + "\n",
		);
		const titleOf = async (id: string) =>
		{
			const body = (await getDetail(id, true)) as
			{
				title: string;
				titleIsStandIn?: boolean;
			} | null;
			return body === null
				? null
				:
					{
						title: body.title,
						titleIsStandIn: body.titleIsStandIn,
					};
		};

		expect(
			{
				named: await titleOf(sessionId),
				folder: await titleOf(folderId),
				empty: await titleOf(emptyId),
			},
		).toStrictEqual(
			{
				named:
				{
					title: "Fix the flaky sync test",
					titleIsStandIn: undefined,
				},
				folder:
				{
					title: "example-repo",
					titleIsStandIn: true,
				},
				empty:
				{
					title: "Untitled",
					titleIsStandIn: true,
				},
			},
		);
	});

	it("still reports an unknown id as not found once indexing is done", async () =>
	{
		expect(await getDetail("0a0b0c0d-1e1f-4a2b-8c3d-4e5f6a7b8c9d", false)).toStrictEqual(null);
	});

	it("reports an unknown id as not found while indexing when no transcript exists", async () =>
	{
		expect(await getDetail("0a0b0c0d-1e1f-4a2b-8c3d-4e5f6a7b8c9d", true)).toStrictEqual(null);
	});
});
