// @vitest-environment jsdom

import {cleanup, renderHook} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";

import {useDiffFetchScheduler} from "../src/hooks/use-diff-fetch-scheduler";
import {type FetchKind, type FetchSchedulerView, createFetchScheduler} from "../src/lib/diff-fetch-scheduler";

interface RunningJob
{
	resolve: (value: string) => void;
	reject: (reason: Error) => void;
}

/** Schedules jobs that stay running until settled by name, and records the order they start in. */
function recordJobs()
{
	const started: string[] = [];
	const running = new Map<string, RunningJob>();
	function runningJob(name: string): RunningJob
	{
		const job = running.get(name);
		if (job === undefined) throw new Error(`${name} has not started`);
		return job;
	}
	return {
		started,
		async schedule(
			view: FetchSchedulerView,
			fileKey: string,
			kind: FetchKind = "patch",
			signal?: AbortSignal,
		): Promise<string>
		{
			const name = `${fileKey} ${kind}`;
			return view.schedule(
				{
					fileKey,
					kind,
					signal,
				},
				async () =>
				{
					started.push(name);
					return new Promise<string>((resolve, reject) =>
					{
						running.set(
							name,
							{
								resolve,
								reject,
							},
						);
					});
				},
			);
		},
		resolve(name: string): void
		{
			runningJob(name).resolve(name);
		},
		reject(name: string, reason: Error): void
		{
			runningJob(name).reject(reason);
		},
	};
}

/** Lets a settled job give its slot back, which takes a few microtasks. */
async function slotsFreed(): Promise<void>
{
	await new Promise((resolve) =>
	{
		setImmediate(resolve);
	});
}

describe("createFetchScheduler (upstream ws)", () =>
{
	it("starts a job only once its file is visible or asked for", () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(4).attach();
		void jobs.schedule(view, "a");
		void jobs.schedule(view, "b");
		expect(jobs.started).toStrictEqual([]);

		view.setVisible("b", true);
		expect(jobs.started).toStrictEqual(["b patch"]);

		view.prioritize("a");
		expect(jobs.started).toStrictEqual(["b patch", "a patch"]);
	});

	it("runs four jobs at once, first come first served, and hands on each slot whether a job succeeds or fails", async () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(4).attach();
		const files = ["a", "b", "c", "d", "e", "f"];
		for (const file of files) view.setVisible(file, true);
		const [first, second] = files.map(async (file) => jobs.schedule(view, file));
		const firstFour = ["a patch", "b patch", "c patch", "d patch"];
		expect(jobs.started).toStrictEqual(firstFour);

		jobs.resolve("a patch");
		await expect(first).resolves.toBe("a patch");
		await slotsFreed();
		expect(jobs.started).toStrictEqual([...firstFour, "e patch"]);

		const failure = new Error("fetch failed");
		jobs.reject("b patch", failure);
		await expect(second).rejects.toBe(failure);
		await slotsFreed();
		expect(jobs.started).toStrictEqual([...firstFour, "e patch", "f patch"]);
	});

	it("fetches a file's patch before its lines", () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(4).attach();
		void jobs.schedule(view, "a", "lines");
		void jobs.schedule(view, "a", "patch");
		view.setVisible("a", true);
		expect(jobs.started).toStrictEqual(["a patch", "a lines"]);
	});

	it("puts asked files ahead of visible ones, newest ask first, and spends the ask on the first job it starts", async () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(1).attach();
		for (const file of ["busy", "a"]) view.setVisible(file, true);
		void jobs.schedule(view, "busy");
		void jobs.schedule(view, "a");
		void jobs.schedule(view, "b");
		void jobs.schedule(view, "c");
		void jobs.schedule(view, "c", "lines");
		view.prioritize("b");
		view.prioritize("c");
		for (const name of ["busy patch", "c patch", "b patch"])
		{
			jobs.resolve(name);
			await slotsFreed();
		}
		// c is neither asked for nor visible any more, so its lines wait.
		expect(jobs.started).toStrictEqual(["busy patch", "c patch", "b patch", "a patch"]);

		jobs.resolve("a patch");
		await slotsFreed();
		view.setVisible("c", true);
		expect(jobs.started).toStrictEqual(["busy patch", "c patch", "b patch", "a patch", "c lines"]);
	});

	it("drops an ask once its file has been shown and hidden again", async () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(1).attach();
		for (const file of ["busy", "shown before the ask"]) view.setVisible(file, true);
		void jobs.schedule(view, "busy");
		for (const file of ["shown before the ask", "shown after the ask", "never shown"])
		{
			void jobs.schedule(view, file);
			view.prioritize(file);
		}
		view.setVisible("shown after the ask", true);
		for (const file of ["shown before the ask", "shown after the ask", "never shown"]) view.setVisible(file, false);
		for (const name of ["busy patch", "never shown patch"])
		{
			jobs.resolve(name);
			await slotsFreed();
		}
		expect(jobs.started).toStrictEqual(["busy patch", "never shown patch"]);
	});

	it("rejects an aborted job with its reason while it waits, and leaves a running one alone", async () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(1).attach();
		for (const file of ["a", "b", "c", "d"]) view.setVisible(file, true);
		const reason = new Error("query cancelled");
		const runningAbort = new AbortController();
		const waitingAbort = new AbortController();
		const running = jobs.schedule(view, "a", "patch", runningAbort.signal);
		const waiting = jobs.schedule(view, "b", "patch", waitingAbort.signal);
		const abortedBefore = jobs.schedule(view, "c", "patch", AbortSignal.abort(reason));
		void jobs.schedule(view, "d");
		waitingAbort.abort(reason);
		runningAbort.abort(reason);
		await expect(waiting).rejects.toBe(reason);
		await expect(abortedBefore).rejects.toBe(reason);
		await slotsFreed();
		expect(jobs.started).toStrictEqual(["a patch"]);

		jobs.resolve("a patch");
		await expect(running).resolves.toBe("a patch");
		await slotsFreed();
		expect(jobs.started).toStrictEqual(["a patch", "d patch"]);
	});

	it("forgets a detached view's asks and visible files, but not another view's", () =>
	{
		const jobs = recordJobs();
		const scheduler = createFetchScheduler(4);
		const leaving = scheduler.attach();
		const staying = scheduler.attach();
		leaving.setVisible("seen by one", true);
		leaving.setVisible("seen by both", true);
		staying.setVisible("seen by both", true);
		leaving.prioritize("asked by one");
		staying.prioritize("asked by the other");
		leaving.detach();
		for (const file of ["seen by one", "seen by both", "asked by one", "asked by the other"])
		{
			void jobs.schedule(staying, file);
		}
		expect(jobs.started).toStrictEqual(["seen by both patch", "asked by the other patch"]);
	});

	it("keeps the eight newest asks", () =>
	{
		const jobs = recordJobs();
		const view = createFetchScheduler(9).attach();
		const files = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
		for (const file of files) view.prioritize(file);
		for (const file of files) void jobs.schedule(view, file);
		expect(jobs.started).toStrictEqual(files.slice(1).map((file) => `${file} patch`));
	});
});

describe("useDiffFetchScheduler (upstream Ds)", () =>
{
	afterEach(cleanup);

	it("shares one session's four slots between its views until the last one unmounts", () =>
	{
		const jobs = recordJobs();
		const mount = (sessionId: string) => renderHook(() => useDiffFetchScheduler(sessionId));
		const show = (view: FetchSchedulerView, file: string) =>
		{
			view.setVisible(file, true);
			void jobs.schedule(view, file);
		};
		const first = mount("session-1");
		const second = mount("session-1");
		for (const file of ["a", "b", "c"]) show(first.result.current, file);
		for (const file of ["d", "e"]) show(second.result.current, file);
		const sharedFour = ["a patch", "b patch", "c patch", "d patch"];
		expect(jobs.started).toStrictEqual(sharedFour);

		show(mount("session-2").result.current, "other session");
		expect(jobs.started).toStrictEqual([...sharedFour, "other session patch"]);

		first.unmount();
		const third = mount("session-1");
		show(third.result.current, "f");
		expect(jobs.started).toStrictEqual([...sharedFour, "other session patch"]);

		second.unmount();
		third.unmount();
		show(mount("session-1").result.current, "g");
		expect(jobs.started).toStrictEqual([...sharedFour, "other session patch", "g patch"]);
	});

	it("keeps one handle across renders and takes a new one when the session changes", () =>
	{
		const {result, rerender} = renderHook(
			({sessionId}) => useDiffFetchScheduler(sessionId),
			{
				initialProps:
				{
					sessionId: "session-1",
				},
			},
		);
		const first = result.current;
		rerender(
			{
				sessionId: "session-1",
			},
		);
		const again = result.current;
		rerender(
			{
				sessionId: "session-2",
			},
		);
		expect([again === first, result.current === first]).toStrictEqual([true, false]);
	});
});
