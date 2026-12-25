// @vitest-environment jsdom

import {act, cleanup, renderHook} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import type {ToastOptions} from "../src/components/toast-context";
import
{
	BACKGROUND_TASK_STOP_CONFIRM_MS,
	resetStoppingTasks,
	useBackgroundTaskStop,
	useStoppingTaskIds,
	type BackgroundTaskStopOptions,
} from "../src/hooks/use-background-task-stop";
import {resetStoppingLoops, useLoopStop, useLoopStopAnnouncement, useStoppingLoops} from "../src/hooks/use-loop-stop";
import type {BackgroundTask} from "../src/lib/background-tasks";
import type {SendHerdrPromptOptions, StoppableTask} from "../src/lib/api/herdr";
import type {SessionLoop} from "../src/lib/routines";

afterEach(() =>
{
	cleanup();
	resetStoppingTasks();
	resetStoppingLoops();
	vi.useRealTimers();
});

function task(id: string, status: BackgroundTask["status"] = "running"): BackgroundTask
{
	return {
		id,
		parentTaskId: null,
		toolUseId: null,
		kind: "bash",
		description: `Task ${id}`,
		command: `sleep ${id}`,
		status,
		output: null,
		summary: null,
		outputFile: null,
		startedAt: null,
		stopsAt: null,
		completedAt: null,
		durationMs: null,
	};
}

type Props = Omit<BackgroundTaskStopOptions, "toast" | "stop">;
type StopFn = (sessionId: string, target: StoppableTask) => Promise<void>;

/** The stop hook and two readers of the stopping set (the pane and the rail), rendered together. */
function setup(stop: StopFn, initial: Partial<Props> = {})
{
	const toasts: ToastOptions[] = [];
	const toast = (options: ToastOptions) =>
	{
		toasts.push(options);
	};
	const props: Props =
	{
		sessionId: "session-1",
		enabled: true,
		running: [task("a"), task("b")],
		...initial,
	};
	const view = renderHook(
		(next: Props) =>
		{
			const control = useBackgroundTaskStop(
				{
					...next,
					toast,
					stop,
				},
			);
			const pane = useStoppingTaskIds(next.sessionId);
			const rail = useStoppingTaskIds(next.sessionId);
			return {
				control,
				pane: [...pane],
				rail: [...rail],
			};
		},
		{
			initialProps: props,
		},
	);
	return {
		toasts,
		view,
		props,
	};
}

async function settle()
{
	await act(async () =>
	{
		await Promise.resolve();
	});
}

const FAILED = "Couldn’t stop the task — check your connection and try again.";

describe("useBackgroundTaskStop", () =>
{
	it("offers no stop while the session can't take writes", () =>
	{
		const stop = vi.fn<StopFn>(async () => Promise.resolve());
		expect(
			setup(
				stop,
				{
					enabled: false,
				},
			).view.result.current.control,
		).toBeNull();
	});

	it("puts a pressed task in both readers' stopping set and sends what the dialog matches on", () =>
	{
		const stop = vi.fn<StopFn>(async () => new Promise<void>(() => {}));
		const {view} = setup(stop);
		act(() =>
		{
			view.result.current.control?.stop(task("a"));
			view.result.current.control?.stop(task("a"));
		});
		expect(
			{
				pane: view.result.current.pane,
				rail: view.result.current.rail,
				calls: stop.mock.calls,
			},
		).toStrictEqual(
			{
				pane: ["a"],
				rail: ["a"],
				calls: [
					[
						"session-1",
						{
							id: "a",
							kind: "bash",
							description: "Task a",
							command: "sleep a",
						},
					],
				],
			},
		);
	});

	it("drops a failed stop from the set with upstream's error toast", async () =>
	{
		const stop = vi.fn<StopFn>(async () =>
			Promise.reject(new Error("That task isn’t in the terminal’s task list")),
		);
		const {view, toasts} = setup(stop);
		act(() =>
		{
			view.result.current.control?.stop(task("a"));
		});
		await settle();
		expect(
			{
				pane: view.result.current.pane,
				toasts,
			},
		).toStrictEqual(
			{
				pane: [],
				toasts: [
					{
						kind: "error",
						message: FAILED,
						description: "That task isn’t in the terminal’s task list",
					},
				],
			},
		);
	});

	it("keeps a sent stop until the transcript shows the task no longer running", async () =>
	{
		const stop = vi.fn<StopFn>(async () => Promise.resolve());
		const {view, toasts, props} = setup(stop);
		act(() =>
		{
			view.result.current.control?.stop(task("a"));
		});
		await settle();
		const whileConfirming = view.result.current.pane;
		view.rerender(
			{
				...props,
				running: [task("b")],
			},
		);
		expect(
			{
				whileConfirming,
				after: view.result.current.pane,
				toasts,
			},
		).toStrictEqual(
			{
				whileConfirming: ["a"],
				after: [],
				toasts: [],
			},
		);
	});

	it("gives up with the error toast when the task still runs after the confirm window", async () =>
	{
		vi.useFakeTimers();
		const stop = vi.fn<StopFn>(async () => Promise.resolve());
		const {view, toasts} = setup(stop);
		act(() =>
		{
			view.result.current.control?.stop(task("a"));
		});
		await settle();
		act(() =>
		{
			vi.advanceTimersByTime(BACKGROUND_TASK_STOP_CONFIRM_MS);
		});
		expect(
			{
				pane: view.result.current.pane,
				toasts,
			},
		).toStrictEqual(
			{
				pane: [],
				toasts: [
					{
						kind: "error",
						message: FAILED,
					},
				],
			},
		);
	});

	it("stops every task one at a time, and reports all stopped once the transcript shows each one gone", async () =>
	{
		const stop = vi.fn<StopFn>(async () => Promise.resolve());
		const {view, props} = setup(stop);
		const stopped = vi.fn<(stopped: boolean) => void>();
		const sent = () => stop.mock.calls.map(([, target]) => target.id);
		act(() =>
		{
			void view.result.current.control?.stopAll().then(stopped);
		});
		await settle();
		const first = sent();
		view.rerender(
			{
				...props,
				running: [task("b")],
			},
		);
		await settle();
		const second =
		{
			sent: sent(),
			stopped: stopped.mock.calls,
		};
		expect(second).toStrictEqual(
			{
				sent: ["a", "b"],
				stopped: [],
			},
		);
		view.rerender(
			{
				...props,
				running: [],
			},
		);
		await settle();
		expect(
			{
				first,
				stopped: stopped.mock.calls,
			},
		).toStrictEqual(
			{
				first: ["a"],
				stopped: [[true]],
			},
		);
	});

	it("ends a stop of every task at the first one that fails, with one toast", async () =>
	{
		const stop = vi.fn<StopFn>(async () => Promise.reject(new Error("Fabricated refusal")));
		const {view, toasts} = setup(stop);
		const stopped = vi.fn<(stopped: boolean) => void>();
		act(() =>
		{
			void view.result.current.control?.stopAll().then(stopped);
		});
		await settle();
		expect(
			{
				sent: stop.mock.calls.map(([, target]) => target.id),
				stopped: stopped.mock.calls,
				toasts,
			},
		).toStrictEqual(
			{
				sent: ["a"],
				stopped: [[false]],
				toasts: [
					{
						kind: "error",
						message: FAILED,
						description: "Fabricated refusal",
					},
				],
			},
		);
	});

	it("keeps each session's stopping set apart", () =>
	{
		const stop = vi.fn<StopFn>(async () => new Promise<void>(() => {}));
		const {view} = setup(stop);
		act(() =>
		{
			view.result.current.control?.stop(task("a"));
		});
		const other = renderHook(() => [...useStoppingTaskIds("session-2")]);
		expect(other.result.current).toStrictEqual([]);
	});
});

describe("useLoopStop", () =>
{
	it("releases a loop whose send failed, says nothing for a prompt that ran out, and offers no stop without writes", async () =>
	{
		const now = Date.UTC(2000, 0, 1);
		vi.useFakeTimers(
			{
				toFake: ["Date"],
				now,
			},
		);
		const once: SessionLoop =
		{
			id: "abc123",
			cron: "0 0 1 1 *",
			humanSchedule: null,
			recurring: false,
			prompt: "Check the fabricated deploy",
			nextRunAt: now,
		};
		const toasts: ToastOptions[] = [];
		const toast = (options: ToastOptions) =>
		{
			toasts.push(options);
		};
		const send = vi
			.fn<(sessionId: string, prompt: string, options: SendHerdrPromptOptions) => Promise<void>>()
			.mockRejectedValueOnce(new Error("The session opened a dialog or stopped working"))
			.mockResolvedValue(undefined);
		const {result, rerender} = renderHook(
			({loops, enabled}: {loops: readonly SessionLoop[]; enabled: boolean}) => (
			{
				control: useLoopStop(
					{
						sessionId: "session-1",
						enabled,
						loops,
						toast,
						send,
					},
				),
				stopping: [...useStoppingLoops("session-1").keys()],
				announced: useLoopStopAnnouncement("session-1"),
			}),
			{
				initialProps:
				{
					loops: [once],
					enabled: true,
				},
			},
		);
		const accepted: Array<boolean | undefined> = [];
		const press = () =>
		{
			act(() =>
			{
				accepted.push(result.current.control?.stop(once), result.current.control?.stop(once));
			});
		};
		press();
		const sending = result.current.stopping;
		await settle();
		const failed = result.current.stopping;
		press();
		await settle();
		const requested = result.current.stopping;
		vi.setSystemTime(now + 120_000);
		rerender(
			{
				loops: [],
				enabled: false,
			},
		);

		expect(
			{
				accepted,
				sending,
				failed,
				toasts,
				requested,
				sends: send.mock.calls,
				ranOut: result.current,
			},
		).toStrictEqual(
			{
				accepted: [true, false, true, false],
				sending: ["abc123"],
				failed: [],
				toasts: [
					{
						kind: "error",
						message: "Message couldn’t be sent. Try again.",
						description: "The session opened a dialog or stopped working",
					},
				],
				requested: ["abc123"],
				sends: Array.from(
					{
						length: 2,
					},
					() => [
						"session-1",
						"Cancel the recurring loop with job ID `abc123` by calling CronDelete, then confirm.",
						{
							midTurn: true,
						},
					],
				),
				ranOut:
				{
					control: null,
					stopping: [],
					announced: "",
				},
			},
		);
	});
});
