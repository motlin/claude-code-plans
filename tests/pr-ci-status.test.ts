import {describe, expect, it} from "vite-plus/test";

import {prCiSummary} from "../src/lib/pr-ci-status";
import type {PrCheckRuns, PrStatusWithCheckRuns} from "../src/lib/pr-status";

type Bucket = PrCheckRuns["runs"][number]["bucket"];

function prWithRuns(buckets: Partial<Record<Bucket, number>>, truncated = false): PrStatusWithCheckRuns
{
	return {
		number: 56,
		state: "open",
		// Disagrees with every list below, so a summary that read it would show.
		checks:
		{
			passed: 100,
			failed: 100,
			pending: 100,
		},
		checkRuns:
		{
			truncated,
			runs: Object.entries(buckets).flatMap(([bucket, count]) =>
				Array.from(
					{
						length: count,
					},
					(_, index) => (
					{
						name: `${bucket} ${index}`,
						bucket: bucket as Bucket,
					}),
				),
			),
		},
	};
}

function prWithCounts(passed: number, failed: number, pending: number): PrStatusWithCheckRuns
{
	return {
		number: 56,
		state: "open",
		checks:
		{
			passed,
			failed,
			pending,
		},
	};
}

describe("prCiSummary", () =>
{
	it.each([
		[
			"failures",
			prWithRuns(
				{
					fail: 3,
					pending: 1,
					pass: 1,
				},
			),
			["failed", "CI: 3 checks failing", "3", [5, 1, 3, 1, 0, 0, false]],
		],
		[
			"one failure in a cut list",
			prWithRuns(
				{
					fail: 1,
				},
				true,
			),
			["failed", "CI: 1 check failing", "1", [1, 0, 1, 0, 0, 0, true]],
		],
		[
			"checks in progress",
			prWithRuns(
				{
					pass: 11,
					skipping: 1,
					cancel: 1,
					pending: 17,
				},
			),
			["pending", "CI: checks in progress", "13/30", [30, 11, 0, 17, 1, 1, false]],
		],
		[
			"checks in progress in a cut list",
			prWithRuns(
				{
					pass: 13,
					pending: 17,
				},
				true,
			),
			["pending", "CI: checks in progress", null, [30, 13, 0, 17, 0, 0, true]],
		],
		[
			"all passed beside a skipped check",
			prWithRuns(
				{
					pass: 2,
					skipping: 1,
				},
			),
			["passed", "CI: all checks passed", null, [3, 2, 0, 0, 1, 0, false]],
		],
		[
			"a finished but cut list",
			prWithRuns(
				{
					pass: 2,
				},
				true,
			),
			["unavailable", "CI: status unavailable", null, [2, 2, 0, 0, 0, 0, true]],
		],
		[
			"skipped and cancelled",
			prWithRuns(
				{
					skipping: 2,
					cancel: 1,
				},
			),
			["skipped", "CI: 2 skipped, 1 cancelled", null, [3, 0, 0, 0, 2, 1, false]],
		],
		[
			"one skipped",
			prWithRuns(
				{
					skipping: 1,
				},
			),
			["skipped", "CI: 1 check skipped", null, [1, 0, 0, 0, 1, 0, false]],
		],
		[
			"only cancelled",
			prWithRuns(
				{
					cancel: 2,
				},
			),
			["skipped", "CI: 2 checks cancelled", null, [2, 0, 0, 0, 0, 2, false]],
		],
		["no checks", prWithRuns({}), ["unavailable", "CI: status unavailable", null, [0, 0, 0, 0, 0, 0, false]]],
		["counts only", prWithCounts(1, 0, 2), ["pending", "CI: checks in progress", "1/3", [3, 1, 0, 2, 0, 0, false]]],
		[
			"no check data",
			{
				number: 56,
				state: "open",
			} as const,
			["unavailable", "CI: status unavailable", null, [0, 0, 0, 0, 0, 0, false]],
		],
		[
			"no check data while gh is being asked",
			{
				...prWithCounts(0, 0, 0),
				checkRunsPending: true,
			} as const,
			["loading", "CI: checks in progress", null, [0, 0, 0, 0, 0, 0, false]],
		],
		[
			"counts while gh is being asked for the list",
			{
				...prWithCounts(1, 0, 0),
				checkRunsPending: true,
			} as const,
			["passed", "CI: all checks passed", null, [1, 1, 0, 0, 0, 0, false]],
		],
	] as const)("sums up %s", (_name, pr, [status, label, text, counts]) =>
	{
		const [total, passed, failed, pending, skipped, cancelled, partial] = counts;
		expect(prCiSummary(pr)).toStrictEqual(
			{
				status,
				label,
				text,
				counts:
				{
					total,
					passed,
					failed,
					pending,
					skipped,
					cancelled,
					partial,
				},
			},
		);
	});
});
