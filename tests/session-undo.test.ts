import {expect, it} from "vite-plus/test";

import
{
	offerSessionUndo,
	type SessionUndoEntry,
	sessionUndoNotice,
	sessionUndoTitle,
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
