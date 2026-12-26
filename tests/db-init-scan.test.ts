import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {sql} from "drizzle-orm";
import {describe, expect, it, vi, beforeEach, type Mock} from "vite-plus/test";
import {openTestDb, type AppDb, type openAppDb as realOpenAppDb} from "../src/lib/db/connection";
import type {fullScan, indexFileContentRoots, scanFileContentRoots} from "../src/lib/db/indexer";
import {encodeProjectPath} from "../src/lib/memory";
import type {RecursiveWatcher} from "../src/lib/recursive-watch";
import {initEmptyRepository, runGit} from "./git-fixture";

type FullScan = typeof fullScan;
type ScanFileContentRoots = typeof scanFileContentRoots;
type IndexFileContentRoots = typeof indexFileContentRoots;

/**
 * Tests for the post-watcher-ready boot ordering implemented in
 * `src/lib/db/index.ts` (`initDb` / `runInitialScan` / `awaitInitialScan`).
 *
 * The production boot order is:
 *   1. `initDb()` — opens the DB, runs schema migrations, returns.
 *   2. `createWatcher(...)` + `await watcher.whenReady()`
 *   3. `runInitialScan()` — runs `fullScan` (which now includes `scanPlansDir`), then resolves the
 *      file-content folders from the projects it indexed and scans those.
 *   4. `startSweep()`
 *
 * Watcher event handlers `await awaitInitialScan()` before touching the DB
 * so events fired between `'ready'` and scan completion are serialized
 * behind the scan instead of racing it.
 *
 * Because `runInitialScan`'s in-flight promise is memoized on globalThis,
 * every test clears that slot, calls `vi.resetModules()` and re-imports a
 * fresh copy of `src/lib/db/index.ts` so the state starts empty.
 */
describe("db boot ordering", () =>
{
	let testDb: AppDb;

	beforeEach(() =>
	{
		vi.resetModules();
		Reflect.deleteProperty(globalThis, Symbol.for("claude-code-browser.db-state"));
		vi.doUnmock("../src/lib/db/connection");
		vi.doUnmock("../src/lib/db/indexer");
		testDb = openTestDb();
	});

	function mockDbModule(opts: {
		fullScan?: Mock<FullScan>;
		scanFileContentRoots?: Mock<ScanFileContentRoots>;
		indexFileContentRoots?: Mock<IndexFileContentRoots>;
	}): void
	{
		const fullScan = opts.fullScan ?? vi.fn<FullScan>(async () => {});
		const scanFileContentRoots = opts.scanFileContentRoots ?? vi.fn<ScanFileContentRoots>(async () => {});

		vi.doMock("../src/lib/db/connection", async () =>
		{
			const actual = await vi.importActual<typeof import("../src/lib/db/connection")>("../src/lib/db/connection");
			return {
				...actual,
				openAppDb: () => testDb,
			};
		});

		vi.doMock("../src/lib/db/indexer", async () =>
		{
			const actual = await vi.importActual<typeof import("../src/lib/db/indexer")>("../src/lib/db/indexer");
			return {
				...actual,
				fullScan,
				scanFileContentRoots,
				indexFileContentRoots: opts.indexFileContentRoots ?? actual.indexFileContentRoots,
			};
		});
	}

	it("initDb() returns without running fullScan and leaves awaitInitialScan() a no-op", async () =>
	{
		const fullScan = vi.fn<FullScan>(async () => {});
		mockDbModule(
			{
				fullScan,
			},
		);

		const {initDb, awaitInitialScan} = await import("../src/lib/db");

		await initDb();

		expect(fullScan).not.toHaveBeenCalled();

		// awaitInitialScan() must be safe to call before any scan has started.
		// It resolves immediately (the holder's promise is null).
		let resolved = false;
		await Promise.race([
			awaitInitialScan().then(() =>
			{
				resolved = true;
			}),
			new Promise<void>((resolve) =>
			{
				setTimeout(resolve, 0);
			}),
		]);
		expect(resolved).toBe(true);

		// Confirm awaiting again before runInitialScan() still does no work.
		await awaitInitialScan();
		expect(fullScan).not.toHaveBeenCalled();
	});

	it("runInitialScan() is idempotent — concurrent calls share one promise and run fullScan once", async () =>
	{
		const fullScan = vi.fn<FullScan>(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 5);
			});
		});
		mockDbModule(
			{
				fullScan,
			},
		);

		const {runInitialScan} = await import("../src/lib/db");

		const a = runInitialScan();
		const b = runInitialScan();

		expect(a).toBe(b);

		await Promise.all([a, b]);

		expect(fullScan).toHaveBeenCalledTimes(1);

		// A third call after completion should still return the same memoized
		// promise — no second scan kicks off.
		const c = runInitialScan();
		expect(c).toBe(a);
		await c;
		expect(fullScan).toHaveBeenCalledTimes(1);
	});

	it("handler awaiting awaitInitialScan() before runInitialScan() resolves runs exactly once, after the scan", async () =>
	{
		const order: string[] = [];
		let scanResolve: () => void = () =>
		{
		};
		const fullScan = vi.fn<FullScan>(async () =>
		{
			order.push("scan:start");
			await new Promise<void>((resolve) =>
			{
				scanResolve = resolve;
			});
			order.push("scan:end");
		});
		mockDbModule(
			{
				fullScan,
			},
		);

		const {runInitialScan, awaitInitialScan} = await import("../src/lib/db");

		// Simulate the watcher pattern: a handler that `await`s the scan
		// before doing any DB work.
		const handlerCalls: number[] = [];
		const handler = async (): Promise<void> =>
		{
			await awaitInitialScan();
			order.push("handler");
			handlerCalls.push(Date.now());
		};

		// Kick the scan, then queue a handler invocation while the scan is
		// still in-flight. The handler must observe the post-scan state.
		const scanPromise = runInitialScan();
		const handlerPromise = handler();

		// Let microtasks settle so the handler reaches its `await`.
		await Promise.resolve();
		await Promise.resolve();

		// Confirm the handler hasn't yet logged itself — it's blocked on the
		// in-flight scan promise.
		expect(order).toStrictEqual(["scan:start"]);

		// Release the scan; the handler should resolve in order.
		scanResolve();
		await Promise.all([scanPromise, handlerPromise]);

		expect(order).toStrictEqual(["scan:start", "scan:end", "handler"]);
		expect(handlerCalls.length).toBe(1);
	});

	it("handler awaiting awaitInitialScan() after the scan resolves runs immediately", async () =>
	{
		const fullScan = vi.fn<FullScan>(async () => {});
		mockDbModule(
			{
				fullScan,
			},
		);

		const {runInitialScan, awaitInitialScan} = await import("../src/lib/db");

		await runInitialScan();

		// After the scan completes, `awaitInitialScan()` should resolve
		// immediately for handlers that fire later.
		let resolved = false;
		await Promise.race([
			awaitInitialScan().then(() =>
			{
				resolved = true;
			}),
			new Promise<void>((resolve) =>
			{
				setTimeout(resolve, 0);
			}),
		]);
		expect(resolved).toBe(true);
	});

	it("awaitInitialIndexScan() settles once fullScan ends, while the file-content scan still runs", async () =>
	{
		const order: string[] = [];
		let fileContentStarted: () => void = () =>
		{
		};
		const started = new Promise<void>((resolve) =>
		{
			fileContentStarted = resolve;
		});
		let finishFileContent: () => void = () =>
		{
		};
		const fullScan = vi.fn<FullScan>(async () =>
		{
			await Promise.resolve();
			order.push("index-scan:done");
		});
		const scanFileContentRoots = vi.fn<ScanFileContentRoots>(
			async () =>
				new Promise<void>((resolve) =>
				{
					finishFileContent = () =>
					{
						order.push("file-content-scan:done");
						resolve();
					};
					fileContentStarted();
				}),
		);
		mockDbModule(
			{
				fullScan,
				scanFileContentRoots,
			},
		);

		const {runInitialScan, awaitInitialIndexScan} = await import("../src/lib/db");
		const scan = runInitialScan(async () => Promise.resolve(["/root"]), new Set());
		await awaitInitialIndexScan();
		order.push("index-waiter");
		await started;
		finishFileContent();
		await scan;

		expect(order).toStrictEqual(["index-scan:done", "index-waiter", "file-content-scan:done"]);
	});

	it("finds the projects' folders after the index scan and as new projects appear, so their files are searched and watched at once", async () =>
	{
		const fixture = realpathSync(mkdtempSync(join(tmpdir(), "initial-scan-roots-test-")));
		vi.stubEnv("HOME", fixture);
		vi.stubEnv("XDG_CONFIG_HOME", join(fixture, "config"));
		const repository = join(fixture, "repository");
		const trackedFile = join(repository, "notes.txt");
		initEmptyRepository(repository);
		writeFileSync(trackedFile, "first tracked text\n");
		runGit(repository, ["add", "notes.txt"]);
		const projectsDirectory = join(fixture, ".claude", "projects");

		function writeSession(cwd: string, sessionId: string): string
		{
			const sessionFile = join(projectsDirectory, encodeProjectPath(cwd), `${sessionId}.jsonl`);
			mkdirSync(
				dirname(sessionFile),
				{
					recursive: true,
				},
			);
			writeFileSync(
				sessionFile,
				`${JSON.stringify(
					{
						type: "user",
						uuid: `message-${sessionId}`,
						parentUuid: null,
						sessionId,
						cwd,
						timestamp: "1999-12-31T00:00:00.000Z",
						message:
						{
							role: "user",
							content: "Hello",
						},
					},
				)}\n`,
			);
			return sessionFile;
		}

		/** A repository no session has run in yet, with one tracked file. */
		function createLaterRepository(name: string): string
		{
			const laterRepository = join(fixture, name);
			initEmptyRepository(laterRepository);
			writeFileSync(join(laterRepository, "later.txt"), `${name} text\n`);
			runGit(laterRepository, ["add", "later.txt"]);
			return laterRepository;
		}

		writeSession(repository, "session-1");

		/**
		 * Boots as src/server.ts does, in a fresh process's module state, and reports what got scanned and watched, then
		 * what each of `laterSessions`, first written while the server runs, added to that.
		 */
		async function start(
			laterSessions: readonly
			{
				cwd: string;
				sessionId: string;
			}[],
		): Promise<unknown>
		{
			vi.resetModules();
			Reflect.deleteProperty(globalThis, Symbol.for("claude-code-browser.db-state"));
			const indexer = await vi.importActual<typeof import("../src/lib/db/indexer")>("../src/lib/db/indexer");
			const fullScan = vi.fn<FullScan>(indexer.fullScan);
			const scanFileContentRoots = vi.fn<ScanFileContentRoots>(indexer.scanFileContentRoots);
			const indexFileContentRoots = vi.fn<IndexFileContentRoots>(indexer.indexFileContentRoots);
			mockDbModule(
				{
					fullScan,
					scanFileContentRoots,
					indexFileContentRoots,
				},
			);
			const {getDb, runInitialScan} = await import("../src/lib/db");
			const {resolveFileSearchRoots} = await import("../src/lib/config");
			const recursiveWatch = await import("../src/lib/recursive-watch");
			const {__testing, closeWatcher, createWatcher, refreshFileContentRoots} =
				await import("../src/lib/watcher");
			const addRoots = vi.fn<RecursiveWatcher["addRoots"]>(async () => {});
			const recursiveWatcher: RecursiveWatcher =
			{
				once: () => recursiveWatcher,
				on: () => recursiveWatcher,
				whenReady: async () =>
				{
				},
				addRoots,
				close: async () =>
				{
				},
			};
			const createRecursiveWatcher = vi
				.spyOn(recursiveWatch, "createRecursiveWatcher")
				.mockReturnValue(recursiveWatcher);
			const content = (): unknown[] => testDb.index.all(sql`SELECT path, content FROM file_content`);
			try
			{
				const rootsBeforeScan = await resolveFileSearchRoots(getDb().index);
				await createWatcher([], projectsDirectory, undefined, undefined, rootsBeforeScan);
				await runInitialScan(async () => refreshFileContentRoots(getDb().index), new Set());
				const scanned = content();
				writeFileSync(trackedFile, "text edited while the server runs\n");
				await __testing.handleFileChange(trackedFile);
				const afterEdit = content();
				const watchedAfterIndexScan = [...addRoots.mock.calls];
				const later: unknown[] = [];
				for (const {cwd, sessionId} of laterSessions)
				{
					addRoots.mockClear();
					indexFileContentRoots.mockClear();
					await __testing.handleFileChange(writeSession(cwd, sessionId));
					await __testing.settleDetachedWork();
					later.push(
						{
							watched: [...addRoots.mock.calls],
							fileContentScans: indexFileContentRoots.mock.calls.map(([, roots]) => roots),
							content: content(),
						},
					);
				}
				return {
					watchedAtStart: createRecursiveWatcher.mock.calls.map(([roots]) => roots),
					watchedAfterIndexScan,
					indexScans: fullScan.mock.calls.length,
					fileContentScans: scanFileContentRoots.mock.calls.map(([, roots]) => roots),
					scanned,
					afterEdit,
					later,
				};
			}
			finally
			{
				await closeWatcher();
				createRecursiveWatcher.mockRestore();
			}
		}

		try
		{
			const emptyIndex = await start([]);
			writeFileSync(trackedFile, "edited while stopped\n");
			const laterRepository = createLaterRepository("later-repository");
			const filledIndex = await start([
				{
					cwd: laterRepository,
					sessionId: "session-2",
				},
				{
					cwd: laterRepository,
					sessionId: "session-3",
				},
			]);
			mkdirSync(
				join(fixture, "config", "claude-code-plans"),
				{
					recursive: true,
				},
			);
			writeFileSync(
				join(fixture, "config", "claude-code-plans", "config.json"),
				JSON.stringify(
					{
						file_roots: [repository],
					},
				),
			);
			const configuredRoots = await start([
				{
					cwd: createLaterRepository("unlisted-repository"),
					sessionId: "session-4",
				},
			]);

			const row = (content: string, path = trackedFile): unknown => (
			{
				path,
				content,
			});
			const editedRow = row("text edited while the server runs\n");
			const laterRow = row("later-repository text\n", join(laterRepository, "later.txt"));
			expect(
				{
					emptyIndex,
					filledIndex,
					configuredRoots,
				},
			).toStrictEqual(
				{
					emptyIndex:
					{
						watchedAtStart: [[]],
						watchedAfterIndexScan: [[[repository]]],
						indexScans: 1,
						fileContentScans: [[repository]],
						scanned: [row("first tracked text\n")],
						afterEdit: [editedRow],
						later: [],
					},
					filledIndex:
					{
						watchedAtStart: [[repository]],
						watchedAfterIndexScan: [],
						indexScans: 1,
						fileContentScans: [[repository]],
						scanned: [row("edited while stopped\n")],
						afterEdit: [editedRow],
						later: [
							{
								watched: [[[repository, laterRepository].toSorted()]],
								fileContentScans: [[laterRepository]],
								content: [editedRow, laterRow],
							},
							{
								watched: [],
								fileContentScans: [],
								content: [editedRow, laterRow],
							},
						],
					},
					configuredRoots:
					{
						watchedAtStart: [[repository]],
						watchedAfterIndexScan: [],
						indexScans: 1,
						fileContentScans: [[repository]],
						scanned: [editedRow],
						afterEdit: [editedRow],
						later: [
							{
								watched: [],
								fileContentScans: [],
								content: [editedRow],
							},
						],
					},
				},
			);
		}
		finally
		{
			vi.unstubAllEnvs();
			rmSync(
				fixture,
				{
					recursive: true,
					force: true,
				},
			);
		}
	});

	function busyError(): Error
	{
		return Object.assign(
			new Error("database is locked"),
			{
				code: "SQLITE_BUSY",
			},
		);
	}

	it("logs a busy scan failure once without rerunning the scan, and still marks the file-content scan done", async () =>
	{
		// The process holds the only connection and scan steps run once, so a
		// busy error reaching runInitialScan is final.
		const indexBusy = busyError();
		const fullScan = vi.fn<FullScan>().mockRejectedValue(indexBusy);
		// Drizzle wraps the SqliteError, so the busy code sits on the cause.
		const fileContentBusy = new Error(
			"Failed to run the query",
			{
				cause: busyError(),
			},
		);
		const scanFileContentRoots = vi.fn<ScanFileContentRoots>().mockRejectedValue(fileContentBusy);
		mockDbModule(
			{
				fullScan,
				scanFileContentRoots,
			},
		);
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

		const {runInitialScan, isFileContentScanDone} = await import("../src/lib/db");
		await runInitialScan(async () => Promise.resolve(["/root"]), new Set());

		expect(
			{
				fullScanCalls: fullScan.mock.calls.length,
				fileContentCalls: scanFileContentRoots.mock.calls.length,
				errors: consoleError.mock.calls,
				fileContentScanDone: isFileContentScanDone(),
			},
		).toStrictEqual(
			{
				fullScanCalls: 1,
				fileContentCalls: 1,
				errors: [
					["Initial database scan failed:", indexBusy],
					["Initial file-content scan failed:", fileContentBusy],
				],
				fileContentScanDone: true,
			},
		);
		consoleError.mockRestore();
	});

	it("logs a scan that failed for a reason other than a busy lock and still marks the file-content scan done", async () =>
	{
		const failure = new Error("disk I/O error");
		const fullScan = vi.fn<FullScan>().mockRejectedValue(failure);
		mockDbModule(
			{
				fullScan,
			},
		);
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

		const {runInitialScan, isFileContentScanDone} = await import("../src/lib/db");
		await runInitialScan();

		expect(
			{
				fullScanCalls: fullScan.mock.calls.length,
				errors: consoleError.mock.calls,
				fileContentScanDone: isFileContentScanDone(),
			},
		).toStrictEqual(
			{
				fullScanCalls: 1,
				errors: [["Initial database scan failed:", failure]],
				fileContentScanDone: true,
			},
		);
		consoleError.mockRestore();
	});

	it("shutdownDb() aborts the in-flight scan, waits for it, then closes the database", async () =>
	{
		const order: string[] = [];
		const fullScan = vi.fn<FullScan>(async (...args) =>
		{
			const signal = args[6];
			if (signal === undefined) throw new Error("fullScan needs an abort signal");
			await new Promise<void>((resolve) =>
			{
				signal.addEventListener("abort", () =>
				{
					resolve();
				});
			});
			order.push("scan:aborted");
			signal.throwIfAborted();
		});
		const scanFileContentRoots = vi.fn<ScanFileContentRoots>(async () => {});
		mockDbModule(
			{
				fullScan,
				scanFileContentRoots,
			},
		);
		const close = vi.spyOn(testDb, "close").mockImplementation(() =>
		{
			order.push("db:closed");
		});
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

		const {runInitialScan, shutdownDb} = await import("../src/lib/db");
		const scan = runInitialScan();
		await shutdownDb();
		await scan;

		expect(
			{
				order,
				closeCalls: close.mock.calls.length,
				fileContentCalls: scanFileContentRoots.mock.calls.length,
				errors: consoleError.mock.calls,
			},
		).toStrictEqual(
			{
				order: ["scan:aborted", "db:closed"],
				closeCalls: 1,
				fileContentCalls: 0,
				errors: [],
			},
		);
		consoleError.mockRestore();
	});

	it("shutdownDb() stops waiting for a scan stuck on a file read that never resolves, then closes the database", async () =>
	{
		// A machine-wide filesystem stall: the scan's next read never settles, so it never reaches its abort check.
		const fullScan = vi.fn<FullScan>(async () => new Promise<void>(() => {}));
		mockDbModule(
			{
				fullScan,
			},
		);
		const close = vi.spyOn(testDb, "close").mockImplementation(() => {});
		const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.useFakeTimers();
		try
		{
			const {SHUTDOWN_DRAIN_MS} = await import("../src/lib/server-shutdown");
			const {isFileContentScanDone, runInitialScan, shutdownDb} = await import("../src/lib/db");
			void runInitialScan();
			let shutDown = false;
			const shutdown = shutdownDb().then(() =>
			{
				shutDown = true;
			});
			await vi.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_MS - 1);
			const closedEarly = close.mock.calls.length;
			await vi.advanceTimersByTimeAsync(1);
			await shutdown;

			expect(
				{
					closedEarly,
					shutDown,
					closeCalls: close.mock.calls.length,
					fileContentScanDone: isFileContentScanDone(),
					warnings: consoleWarn.mock.calls,
				},
			).toStrictEqual(
				{
					closedEarly: 0,
					shutDown: true,
					closeCalls: 1,
					fileContentScanDone: false,
					warnings: [[`Shutdown stopped waiting for the initial scan after ${SHUTDOWN_DRAIN_MS}ms`]],
				},
			);
		}
		finally
		{
			vi.useRealTimers();
			consoleWarn.mockRestore();
		}
	});

	it("shutdownDb() before any DB or scan exists returns cleanly without opening a database", async () =>
	{
		const openAppDb = vi.fn<typeof realOpenAppDb>(() => testDb);
		mockDbModule({});
		vi.doMock("../src/lib/db/connection", async () =>
		{
			const actual = await vi.importActual<typeof import("../src/lib/db/connection")>("../src/lib/db/connection");
			return {
				...actual,
				openAppDb,
			};
		});

		const {shutdownDb} = await import("../src/lib/db");
		await shutdownDb();

		expect(openAppDb.mock.calls.length).toBe(0);
	});

	it("shutdownDb() closes an open database whose scan has not started", async () =>
	{
		mockDbModule({});
		const close = vi.spyOn(testDb, "close").mockImplementation(() => {});

		const {initDb, shutdownDb} = await import("../src/lib/db");
		await initDb();
		await shutdownDb();

		expect(close.mock.calls.length).toBe(1);
	});

	it("getDb() after shutdownDb() throws instead of reopening the database, until initDb() opens it again", async () =>
	{
		const openAppDb = vi.fn<typeof realOpenAppDb>(() => testDb);
		mockDbModule({});
		vi.doMock("../src/lib/db/connection", async () =>
		{
			const actual = await vi.importActual<typeof import("../src/lib/db/connection")>("../src/lib/db/connection");
			return {
				...actual,
				openAppDb,
			};
		});
		vi.spyOn(testDb, "close").mockImplementation(() => {});

		const {getDb, initDb, shutdownDb} = await import("../src/lib/db");
		getDb();
		await shutdownDb();
		const afterShutdown = (() =>
		{
			try
			{
				getDb();
				return "reopened";
			}
			catch (err)
			{
				return (err as Error).message;
			}
		})();
		const opensAfterShutdown = openAppDb.mock.calls.length;
		const reopened = await initDb();

		expect(
			{
				afterShutdown,
				opensAfterShutdown,
				reopened: reopened === testDb,
				opens: openAppDb.mock.calls.length,
			},
		).toStrictEqual(
			{
				afterShutdown:
					"The databases are closed: this server instance shut down or has not finished taking over from the previous one",
				opensAfterShutdown: 1,
				reopened: true,
				opens: 2,
			},
		);
	});

	it("holdDbUntilInit() keeps getDb() from opening the database until initDb() runs after the takeover", async () =>
	{
		const openAppDb = vi.fn<typeof realOpenAppDb>(() => testDb);
		mockDbModule({});
		vi.doMock("../src/lib/db/connection", async () =>
		{
			const actual = await vi.importActual<typeof import("../src/lib/db/connection")>("../src/lib/db/connection");
			return {
				...actual,
				openAppDb,
			};
		});

		const {getDb, holdDbUntilInit, initDb} = await import("../src/lib/db");
		holdDbUntilInit();
		const whileHeld = (() =>
		{
			try
			{
				getDb();
				return "opened";
			}
			catch (err)
			{
				return (err as Error).message;
			}
		})();
		const opensWhileHeld = openAppDb.mock.calls.length;
		await initDb();

		expect(
			{
				whileHeld,
				opensWhileHeld,
				afterInit: getDb() === testDb,
				opens: openAppDb.mock.calls.length,
			},
		).toStrictEqual(
			{
				whileHeld:
					"The databases are closed: this server instance shut down or has not finished taking over from the previous one",
				opensWhileHeld: 0,
				afterInit: true,
				opens: 1,
			},
		);
	});

	it("separately bundled copies of the db module share one connection and one shutdown", async () =>
	{
		// The production build bundles the nitro WebSocket routes apart from the
		// SSR entry, so each evaluates its own copy of src/lib/db/index.ts.
		const openAppDb = vi.fn<typeof realOpenAppDb>(() => testDb);
		mockDbModule({});
		vi.doMock("../src/lib/db/connection", async () =>
		{
			const actual = await vi.importActual<typeof import("../src/lib/db/connection")>("../src/lib/db/connection");
			return {
				...actual,
				openAppDb,
			};
		});
		const close = vi.spyOn(testDb, "close").mockImplementation(() => {});

		const ssrCopy = await import("../src/lib/db");
		const ssrDb = ssrCopy.getDb();
		vi.resetModules();
		const routeCopy = await import("../src/lib/db");
		const routeDb = routeCopy.getDb();
		await ssrCopy.shutdownDb();
		await routeCopy.shutdownDb();

		expect(
			{
				sameConnection: routeDb === ssrDb,
				opens: openAppDb.mock.calls.length,
				closes: close.mock.calls.length,
			},
		).toStrictEqual(
			{
				sameConnection: true,
				opens: 1,
				closes: 1,
			},
		);
	});
});
