import {describe, expect, it} from "vite-plus/test";

import {taskFamilyGroups, type TaskFamily} from "../src/lib/background-task-families";
import type {BackgroundTask} from "../src/lib/background-tasks";

function task(id: string, overrides: Partial<BackgroundTask> = {}): BackgroundTask
{
	return {
		id,
		parentTaskId: null,
		toolUseId: null,
		kind: "bash",
		description: id,
		command: null,
		status: "running",
		output: null,
		summary: null,
		outputFile: null,
		startedAt: null,
		stopsAt: null,
		completedAt: null,
		durationMs: null,
		...overrides,
	};
}

function outline(families: readonly TaskFamily[])
{
	return families.map((family) => [family.task.id, family.children.map((child) => child.id)]);
}

describe("taskFamilyGroups, as upstream's family builder", () =>
{
	it("nests leaf tasks, lifts nested heads, keeps orphans and cycles flat, and files a family by its live members", () =>
	{
		const {running, finished} = taskFamilyGroups(
			{
				running: [
					task(
						"agent-live",
						{
							kind: "agent",
							startedAt: "2000-01-01T00:00:02.000Z",
						},
					),
					task(
						"child-live",
						{
							parentTaskId: "agent-live",
							startedAt: "2000-01-01T00:00:04.000Z",
						},
					),
					task(
						"orphan",
						{
							parentTaskId: "agent-unlisted",
							startedAt: "2000-01-01T00:00:05.000Z",
						},
					),
					task(
						"late-child",
						{
							parentTaskId: "agent-ended",
							startedAt: "2000-01-01T00:00:06.000Z",
						},
					),
				],
				finished: [
					task(
						"child-new",
						{
							parentTaskId: "agent-live",
							status: "completed",
							completedAt: "2000-01-01T00:00:09.000Z",
						},
					),
					task(
						"child-old",
						{
							parentTaskId: "agent-live",
							status: "completed",
							completedAt: "2000-01-01T00:00:08.000Z",
						},
					),
					task(
						"child-failed",
						{
							parentTaskId: "agent-live",
							status: "failed",
							startedAt: "2000-01-01T00:00:03.000Z",
							completedAt: "2000-01-01T00:00:07.000Z",
						},
					),
					task(
						"solo",
						{
							status: "completed",
							completedAt: "2000-01-01T00:00:06.000Z",
						},
					),
					task(
						"agent-ended",
						{
							kind: "agent",
							status: "completed",
							startedAt: "2000-01-01T00:00:01.000Z",
							completedAt: "2000-01-01T00:00:05.000Z",
						},
					),
					task(
						"agent-nested",
						{
							kind: "agent",
							parentTaskId: "agent-live",
							status: "completed",
							completedAt: "2000-01-01T00:00:04.000Z",
						},
					),
					task(
						"grandchild",
						{
							parentTaskId: "agent-nested",
							status: "completed",
							completedAt: "2000-01-01T00:00:10.000Z",
						},
					),
					task(
						"cycle-a",
						{
							parentTaskId: "cycle-b",
							status: "stopped",
						},
					),
					task(
						"cycle-b",
						{
							parentTaskId: "cycle-a",
							status: "stopped",
						},
					),
				],
			},
		);

		expect(
			{
				running: outline(running),
				finished: outline(finished),
			},
		).toStrictEqual(
			{
				running: [
					["agent-ended", ["late-child"]],
					["agent-live", ["child-failed", "child-live", "child-new", "child-old"]],
					["orphan", []],
				],
				finished: [
					["agent-nested", ["grandchild"]],
					["solo", []],
					["cycle-a", []],
					["cycle-b", []],
				],
			},
		);
	});
});
