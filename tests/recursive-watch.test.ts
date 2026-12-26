import {EventEmitter} from "node:events";
import type {FSWatcher} from "node:fs";
import {appendFile, mkdir, mkdtemp, readdir, realpath, rm, unlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

const watchMock = vi.hoisted(() => vi.fn<typeof import("node:fs").watch>());
const writeFileMock = vi.hoisted(() => vi.fn<typeof import("node:fs/promises").writeFile>());

vi.mock("node:fs", async (importOriginal) =>
{
	const actual = await importOriginal<typeof import("node:fs")>();
	watchMock.mockImplementation(actual.watch);
	return {
		...actual,
		watch: watchMock,
	};
});

vi.mock("node:fs/promises", async (importOriginal) =>
{
	const actual = await importOriginal<typeof import("node:fs/promises")>();
	writeFileMock.mockImplementation(actual.writeFile);
	return {
		...actual,
		writeFile: writeFileMock,
	};
});

import {createRecursiveWatcher, type RecursiveWatcher} from "../src/lib/recursive-watch";

const PROBE_TIMEOUT_MS = 1000;
const PROBE_PREFIX = ".claude-code-browser-watch-probe-";

function probeWriteDirectories(): Set<string>
{
	return new Set(
		writeFileMock.mock.calls
			.map(([path]) => String(path))
			.filter((path) => basename(path).startsWith(PROBE_PREFIX))
			.map((path) => dirname(path)),
	);
}

async function waitForReady(watcher: RecursiveWatcher): Promise<void>
{
	return new Promise((resolve) =>
	{
		watcher.once("ready", resolve);
	});
}

async function delay(milliseconds: number): Promise<void>
{
	return new Promise((resolve) =>
	{
		setTimeout(resolve, milliseconds);
	});
}

/** A native watcher that accepts listeners but never delivers a single event. */
function createDeafNativeWatcher(): FSWatcher
{
	const emitter = new EventEmitter();
	return Object.assign(
		emitter,
		{
			close: () =>
			{
			},
		},
	) as unknown as FSWatcher;
}

/** Resolves on the watcher's own event for `expectedPath`; the test timeout bounds the wait. */
async function waitForPath(
	watcher: RecursiveWatcher,
	event: "change" | "unlink",
	expectedPath: string,
): Promise<string>
{
	return new Promise((resolve) =>
	{
		watcher.on(event, (path) =>
		{
			if (path === expectedPath) resolve(path);
		});
	});
}

/** Longer than the watcher's debounce, so each rewrite of the sentinel is reported on its own. */
const SENTINEL_REWRITE_MS = 250;

/**
 * Under heavy load the watcher's readiness probe can time out and announce `ready` before FSEvents is armed, which
 * drops a write issued right after it. Rewrite a sentinel until the watcher reports it back, then drain its unlink, so
 * a test's own writes only start once event delivery is proven.
 */
async function waitUntilDelivering(watcher: RecursiveWatcher, directory: string): Promise<void>
{
	await waitForReady(watcher);
	const sentinelPath = join(directory, "delivery-sentinel.txt");
	let delivered = false;
	const observed = waitForPath(watcher, "change", sentinelPath).then(() =>
	{
		delivered = true;
	});
	while (!delivered)
	{
		await writeFile(sentinelPath, `${Date.now()}\n`, "utf8");
		await Promise.race([observed, delay(SENTINEL_REWRITE_MS)]);
	}
	const removed = waitForPath(watcher, "unlink", sentinelPath);
	await unlink(sentinelPath);
	await removed;
}

// FSEvents delivery waits on a busy machine: at load average 100+ with three verifies running at once, the
// create/modify/unlink round trip overran the 15s default. A healthy run still finishes in well under a second.
describe(
	"createRecursiveWatcher",
	{
		timeout: 45_000,
	},
	() =>
	{
		let fixtureDirectory: string;
		let watcher: RecursiveWatcher | undefined;

		/**
		 * Creates the watcher on a fake clock, runs out the probe's budget, then reports whether ready settled, giving it
		 * one more budget of real time. Waiting out the budget on the wall clock cost each test a second.
		 */
		async function readyAfterProbeBudget(create: () => RecursiveWatcher): Promise<boolean>
		{
			vi.useFakeTimers(
				{
					toFake: ["setTimeout", "clearTimeout"],
				},
			);
			let ready: Promise<boolean>;
			try
			{
				const created = create();
				watcher = created;
				ready = created.whenReady().then(() => true);
				// The budget's timer starts once the watcher has attached, which takes real filesystem calls.
				while (vi.getTimerCount() === 0)
				{
					await new Promise((resolve) =>
					{
						setImmediate(resolve);
					});
				}
				await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS);
			}
			finally
			{
				vi.useRealTimers();
			}
			return Promise.race([ready, delay(PROBE_TIMEOUT_MS).then(() => false)]);
		}

		beforeEach(async () =>
		{
			fixtureDirectory = await realpath(await mkdtemp(join(tmpdir(), "recursive-watch-test-")));
			const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
			watchMock.mockReset();
			watchMock.mockImplementation(actual.watch);
			writeFileMock.mockClear();
		});

		afterEach(async () =>
		{
			await watcher?.close();
			watcher = undefined;
			await rm(
				fixtureDirectory,
				{
					recursive: true,
					force: true,
				},
			);
		});

		it("emits change for created and modified files, then unlink when deleted", async () =>
		{
			const filePath = join(fixtureDirectory, "alice.md");
			watcher = createRecursiveWatcher([fixtureDirectory], () => false);
			await waitUntilDelivering(watcher, fixtureDirectory);

			const created = waitForPath(watcher, "change", filePath);
			await writeFile(filePath, "first\n", "utf8");
			expect(await created).toBe(filePath);

			const modified = waitForPath(watcher, "change", filePath);
			await appendFile(filePath, "second\n", "utf8");
			expect(await modified).toBe(filePath);

			const deleted = waitForPath(watcher, "unlink", filePath);
			await unlink(filePath);
			expect(await deleted).toBe(filePath);
		});

		it("observes files created inside a newly-created nested directory", async () =>
		{
			const nestedDirectory = join(fixtureDirectory, "nested");
			const filePath = join(nestedDirectory, "bob.json");
			watcher = createRecursiveWatcher([fixtureDirectory], () => false);
			await waitUntilDelivering(watcher, fixtureDirectory);

			const changed = waitForPath(watcher, "change", filePath);
			await mkdir(nestedDirectory);
			await writeFile(filePath, "{}\n", "utf8");

			expect(await changed).toBe(filePath);
		});

		it("filters ignored paths before emitting events", async () =>
		{
			const ignoredDirectory = join(fixtureDirectory, "ignored");
			const ignoredPath = join(ignoredDirectory, "charlie.md");
			const acceptedPath = join(fixtureDirectory, "alice.md");
			const events: string[] = [];
			watcher = createRecursiveWatcher([fixtureDirectory], (path) => path.includes("/ignored/"));
			watcher.on("change", (path) =>
			{
				if (path === ignoredPath) events.push(path);
			});
			watcher.on("unlink", (path) =>
			{
				if (path === ignoredPath) events.push(path);
			});
			await waitUntilDelivering(watcher, fixtureDirectory);

			await mkdir(ignoredDirectory);
			await writeFile(ignoredPath, "ignored\n", "utf8");
			const accepted = waitForPath(watcher, "change", acceptedPath);
			await writeFile(acceptedPath, "accepted\n", "utf8");
			await accepted;

			expect(events).toStrictEqual([]);
		});

		it("attaches one native watcher when roots overlap, and one more for a root added later", async () =>
		{
			const watchedDirectory = join(fixtureDirectory, "watched");
			const nestedDirectory = join(watchedDirectory, "nested");
			const addedDirectory = join(fixtureDirectory, "added");
			const filePath = join(watchedDirectory, "alice.md");
			const addedFilePath = join(addedDirectory, "bob.md");
			await mkdir(
				nestedDirectory,
				{
					recursive: true,
				},
			);
			await mkdir(addedDirectory);

			watcher = createRecursiveWatcher([watchedDirectory, nestedDirectory], () => false);
			await waitUntilDelivering(watcher, watchedDirectory);
			await watcher.addRoots([nestedDirectory, addedDirectory]);

			const options =
			{
				recursive: true,
				persistent: true,
			};
			expect(
				watchMock.mock.calls.map(([root, watchOptions]) => (
				{
					root,
					options: watchOptions,
				})),
			).toStrictEqual([
				{
					root: watchedDirectory,
					options,
				},
				{
					root: addedDirectory,
					options,
				},
			]);

			const changed = waitForPath(watcher, "change", filePath);
			const addedChanged = waitForPath(watcher, "change", addedFilePath);
			await writeFile(filePath, "created outside nested root\n", "utf8");
			await writeFile(addedFilePath, "created in the added root\n", "utf8");
			expect(await Promise.all([changed, addedChanged])).toStrictEqual([filePath, addedFilePath]);
		});

		it("withholds ready until the native watcher proves it delivers events", async () =>
		{
			watchMock.mockImplementation(createDeafNativeWatcher);
			watcher = createRecursiveWatcher([fixtureDirectory], () => false);
			let ready = false;
			watcher.once("ready", () =>
			{
				ready = true;
			});

			await delay(300);

			expect(ready).toBe(false);
		});

		it("emits ready anyway when the native watcher never proves itself", async () =>
		{
			watchMock.mockImplementation(createDeafNativeWatcher);
			const readyAtBudget = await readyAfterProbeBudget(() =>
				createRecursiveWatcher([fixtureDirectory], () => false),
			);

			expect(readyAtBudget).toBe(true);
		});

		it("emits ready within its budget when writing the probe stalls in the filesystem", async () =>
		{
			// An FSEvents stall leaves file operations hanging: the probe write never settles and nothing is delivered.
			watchMock.mockImplementation(createDeafNativeWatcher);
			writeFileMock.mockImplementationOnce(async () => new Promise(() => {}));
			const errors = vi.spyOn(console, "error").mockImplementation(() => {});
			const readyAtBudget = await readyAfterProbeBudget(() =>
				createRecursiveWatcher([fixtureDirectory], () => false),
			);

			expect(
				{
					readyAtBudget,
					errors: errors.mock.calls,
				},
			).toStrictEqual(
				{
					readyAtBudget: true,
					errors: [[`Recursive watcher could not confirm event delivery for root ${fixtureDirectory}`]],
				},
			);
			errors.mockRestore();
		});

		it("keeps its readiness probe out of emitted events and off disk", async () =>
		{
			const events: string[] = [];
			watcher = createRecursiveWatcher([fixtureDirectory], () => false);
			watcher.on("change", (path) => events.push(path));
			watcher.on("unlink", (path) => events.push(path));
			await waitForReady(watcher);

			expect(await readdir(fixtureDirectory)).toStrictEqual([]);
			expect(probeWriteDirectories()).toStrictEqual(new Set([fixtureDirectory]));

			await delay(300);

			expect(events).toStrictEqual([]);
		});

		it("probes inside .git so a watched repository root never looks dirty", async () =>
		{
			const gitDirectory = join(fixtureDirectory, ".git");
			await mkdir(gitDirectory);

			watcher = createRecursiveWatcher([fixtureDirectory], () => false);
			await waitForReady(watcher);

			expect(probeWriteDirectories()).toStrictEqual(new Set([gitDirectory]));
			expect(await readdir(gitDirectory)).toStrictEqual([]);
		});

		it("stops emitting events after close", async () =>
		{
			const filePath = join(fixtureDirectory, "alice.md");
			const events: string[] = [];
			watcher = createRecursiveWatcher([fixtureDirectory], () => false);
			watcher.on("change", (path) => events.push(path));
			watcher.on("unlink", (path) => events.push(path));
			await waitForReady(watcher);
			await watcher.close();

			await writeFile(filePath, "after close\n", "utf8");
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 300);
			});

			expect(events).toStrictEqual([]);
		});
	},
);
