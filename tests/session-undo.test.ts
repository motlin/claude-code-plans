import {expect, it, onTestFinished, vi} from "vite-plus/test";

import
{
	dismissSessionUndo,
	offerSessionUndo,
	type SessionUndoEntry,
	sessionUndoNotice,
	sessionUndoTitle,
	showUndoPlace,
	undoSessions,
} from "../src/lib/session-undo";

it("stacks archives, restores them newest first, and drops them when another kind is offered", async () =>
{
	const restored: string[] = [];
	const entry = (kind: SessionUndoEntry["kind"], id: string, label?: string): SessionUndoEntry => (
	{
		kind,
		sessionIds: [id],
		restore: () =>
		{
			restored.push(id);
		},
		...(label === undefined
			? {}
			:
				{
					label,
				}),
	});
	const shown = () =>
	{
		const notice = sessionUndoNotice();
		return {
			notice,
			title: notice === null ? null : sessionUndoTitle(notice),
		};
	};

	offerSessionUndo(entry("archive", "a", "Archived 1 older session"));
	const labelled = shown();
	offerSessionUndo(entry("archive", "b"));
	const stacked = shown();
	await undoSessions();
	const undone = shown();
	const restoredByUndo = [...restored];

	offerSessionUndo(entry("archive", "a"));
	offerSessionUndo(entry("archive", "b"));
	offerSessionUndo(entry("complete", "c"));
	const replaced = shown();
	await undoSessions();

	expect(
		{
			labelled,
			stacked,
			undone,
			restoredByUndo,
			replaced,
			restored,
		},
	).toStrictEqual(
		{
			labelled:
			{
				notice:
				{
					kind: "archive",
					count: 1,
					label: "Archived 1 older session",
				},
				title: "Archived 1 older session",
			},
			stacked:
			{
				notice:
				{
					kind: "archive",
					count: 2,
				},
				title: "Archived 2 sessions",
			},
			undone:
			{
				notice: null,
				title: null,
			},
			restoredByUndo: ["b", "a"],
			replaced:
			{
				notice:
				{
					kind: "complete",
					count: 1,
				},
				title: "Marked 1 session as completed",
			},
			restored: ["b", "a", "c"],
		},
	);
});

it("sets closed side chats aside for another kind and offers them again 500ms after it ends", async () =>
{
	vi.useFakeTimers();
	onTestFinished(() =>
	{
		vi.useRealTimers();
	});
	const restored: string[] = [];
	const offer = (kind: SessionUndoEntry["kind"], id: string) =>
	{
		offerSessionUndo(
			{
				kind,
				sessionIds: [id],
				restore: () =>
				{
					restored.push(id);
				},
			},
		);
	};
	const title = () =>
	{
		const notice = sessionUndoNotice();
		return notice === null ? null : sessionUndoTitle(notice);
	};

	offer("close_side_chat", "side-chat-close:100");
	const one = title();
	offer("complete", "a");
	const covered = title();
	dismissSessionUndo();
	vi.advanceTimersByTime(499);
	const waiting = title();
	vi.advanceTimersByTime(1);
	const back = title();

	offer("archive", "b");
	offer("close_side_chat", "side-chat-close:101");
	const joined = title();
	await undoSessions();
	vi.advanceTimersByTime(500);

	expect(
		{
			one,
			covered,
			waiting,
			back,
			joined,
			after: title(),
			restored,
		},
	).toStrictEqual(
		{
			one: "Closed 1 side chat",
			covered: "Marked 1 session as completed",
			waiting: null,
			back: "Closed 1 side chat",
			joined: "Closed 2 side chats",
			after: null,
			restored: ["side-chat-close:101", "side-chat-close:100"],
		},
	);
});

it("counts, undoes and dismisses only the entries whose place is showing", async () =>
{
	const restored: string[] = [];
	const offer = (id: string, place?: string) =>
	{
		offerSessionUndo(
			{
				kind: "close_side_chat",
				sessionIds: [id],
				restore: () =>
				{
					restored.push(id);
				},
				...(place === undefined
					? {}
					:
						{
							place,
						}),
			},
		);
	};
	const count = () => sessionUndoNotice()?.count ?? 0;

	offer("a", "page-100");
	const hidden = count();
	const hideFirst = showUndoPlace("page-100");
	const shown = count();
	const notice = sessionUndoNotice();
	showUndoPlace("page-102")();
	const keptNotice = sessionUndoNotice() === notice;
	hideFirst();
	const hideSecond = showUndoPlace("page-101");
	offer("b", "page-101");
	offer("c");
	const second = count();
	dismissSessionUndo();
	const dismissed = count();
	await undoSessions();
	hideSecond();
	showUndoPlace("page-100");
	const back = count();
	await undoSessions();

	expect(
		{
			hidden,
			shown,
			keptNotice,
			second,
			dismissed,
			back,
			after: count(),
			restored,
		},
	).toStrictEqual(
		{
			hidden: 0,
			shown: 1,
			keptNotice: true,
			second: 2,
			dismissed: 0,
			back: 1,
			after: 0,
			restored: ["a"],
		},
	);
});
