import {describe, expect, it, vi} from "vite-plus/test";

import type {ActiveSessionEntry} from "../src/lib/active-session-store";
import {ghPrLookup, parseGhPrList, parseGhPrView} from "../src/lib/gh-pr-lookup";
import {ghPrDetailsLookup, parseGhPrDetails} from "../src/lib/pr-details";
import {parseGhPrStatusCache, prGlyph, resolvePrStatus, type PrStatus} from "../src/lib/pr-status";
import {createPrStatusService, runGhCommand, type GhRunner} from "../src/lib/pr-status-service";
import {sessionRowIconKind} from "../src/lib/session-state";
import {toSessionSummaryPayload} from "../src/lib/session-summary";
import type {SessionEntry} from "../src/lib/sessions";

const NOW = 946_598_400_000;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const PR_LINK =
{
	number: 42,
	url: "https://github.com/alice/widgets/pull/42",
	repository: "alice/widgets",
};

/** A CheckRun as `gh pr list|view --json statusCheckRollup` prints it: `conclusion` is empty until it finishes. */
function checkRun(status: string, conclusion: string)
{
	return {
		__typename: "CheckRun",
		completedAt: "2000-01-01T00:01:00Z",
		conclusion,
		detailsUrl: "https://example.com/check",
		name: "check",
		startedAt: "2000-01-01T00:00:00Z",
		status,
		workflowName: "workflow",
	};
}

/** A StatusContext as `gh pr list|view --json statusCheckRollup` prints it. */
function statusContext(state: string)
{
	return {
		__typename: "StatusContext",
		context: "context",
		startedAt: "2000-01-01T00:00:00Z",
		state,
		targetUrl: "https://example.com/status",
	};
}

/** A CheckRun as the `gh api graphql` details query returns it: `conclusion` is null until it finishes. */
function detailsCheckRun(
	name: string,
	status: string,
	conclusion: string | null,
	url = `https://example.com/runs/${name}`,
)
{
	return {
		__typename: "CheckRun",
		name,
		status,
		conclusion,
		url,
	};
}

/** A StatusContext as the `gh api graphql` details query returns it: `targetUrl` is null when its creator gave none. */
function detailsStatusContext(context: string, state: string, targetUrl: string | null = null)
{
	return {
		__typename: "StatusContext",
		context,
		state,
		targetUrl,
	};
}

describe("parseGhPrList", () =>
{
	it("maps `gh pr list --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup` rows to a PR status", () =>
	{
		expect(
			[
				'[{"number":6,"state":"OPEN","isDraft":true,"additions":12345,"deletions":678,"headRefOid":"head-1","mergeable":"CONFLICTING","mergeStateStatus":"DIRTY","reviewDecision":"","statusCheckRollup":[]}]',
				'[{"number":7,"state":"OPEN","isDraft":false,"additions":10,"deletions":2,"headRefOid":"head-1","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"","statusCheckRollup":[]}]',
				'[{"number":8,"state":"MERGED","isDraft":false,"additions":0,"deletions":0,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[]}]',
				'[{"number":9,"state":"CLOSED","isDraft":false,"additions":1,"deletions":1,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[]}]',
				"[]",
			].map(parseGhPrList),
		).toStrictEqual([
			{
				status:
				{
					number: 6,
					state: "draft",
					additions: 12345,
					deletions: 678,
					review: null,
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "CONFLICTING",
					mergeStateStatus: "DIRTY",
				},
			},
			{
				status:
				{
					number: 7,
					state: "open",
					additions: 10,
					deletions: 2,
					review: null,
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "MERGEABLE",
					mergeStateStatus: "CLEAN",
				},
			},
			{
				status:
				{
					number: 8,
					state: "merged",
					additions: 0,
					deletions: 0,
					review: null,
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "UNKNOWN",
					mergeStateStatus: "UNKNOWN",
				},
			},
			{
				status:
				{
					number: 9,
					state: "closed",
					additions: 1,
					deletions: 1,
					review: null,
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "UNKNOWN",
					mergeStateStatus: "UNKNOWN",
				},
			},
			null,
		]);
	});

	it("counts the check rollup in upstream's buckets, and leaves `checks` out when nothing counts", () =>
	{
		const statusOf = (reviewDecision: string, statusCheckRollup: unknown[]) =>
			parseGhPrView(
				JSON.stringify(
					{
						number: 42,
						state: "OPEN",
						isDraft: false,
						additions: 5,
						deletions: 1,
						headRefOid: "head-1",
						mergeable: "UNKNOWN",
						mergeStateStatus: "UNKNOWN",
						reviewDecision,
						statusCheckRollup,
					},
				),
			).status;
		const status =
		{
			number: 42,
			state: "open",
			additions: 5,
			deletions: 1,
		};

		expect([
			statusOf("APPROVED", [
				checkRun("COMPLETED", "SUCCESS"),
				statusContext("SUCCESS"),
				checkRun("COMPLETED", "FAILURE"),
				checkRun("COMPLETED", "TIMED_OUT"),
				checkRun("COMPLETED", "ACTION_REQUIRED"),
				checkRun("COMPLETED", "STARTUP_FAILURE"),
				statusContext("FAILURE"),
				statusContext("ERROR"),
				checkRun("COMPLETED", "STALE"),
				checkRun("QUEUED", ""),
				checkRun("IN_PROGRESS", ""),
				checkRun("PENDING", ""),
				checkRun("REQUESTED", ""),
				checkRun("WAITING", ""),
				statusContext("PENDING"),
				statusContext("EXPECTED"),
				checkRun("COMPLETED", "CANCELLED"),
				checkRun("COMPLETED", "NEUTRAL"),
				checkRun("COMPLETED", "SKIPPED"),
			]),
			statusOf("REVIEW_REQUIRED", [checkRun("COMPLETED", "SKIPPED"), checkRun("COMPLETED", "CANCELLED")]),
			statusOf("", []),
		]).toStrictEqual([
			{
				...status,
				checks:
				{
					passed: 2,
					failed: 6,
					pending: 8,
				},
				review: "APPROVED",
			},
			{
				...status,
				review: "REVIEW_REQUIRED",
			},
			{
				...status,
				review: null,
			},
		]);
	});

	it("prefers an open PR over newer closed ones on the same branch", () =>
	{
		expect(
			parseGhPrList(
				'[{"number":12,"state":"CLOSED","isDraft":false,"additions":1,"deletions":0,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[]},{"number":11,"state":"OPEN","isDraft":false,"additions":4,"deletions":5,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[]}]',
			),
		).toStrictEqual(
			{
				status:
				{
					number: 11,
					state: "open",
					additions: 4,
					deletions: 5,
					review: null,
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "UNKNOWN",
					mergeStateStatus: "UNKNOWN",
				},
			},
		);
	});

	it("rejects output that does not match the strict schema", () =>
	{
		expect(() => parseGhPrList('[{"number":6,"state":"OPEN"}]')).toThrow(
			"Invalid input: expected boolean, received undefined",
		);
		expect(() => parseGhPrList('[{"number":6,"state":"OPEN","isDraft":false}]')).toThrow(
			"Invalid input: expected number, received undefined",
		);
		expect(() =>
			parseGhPrList(
				'[{"number":6,"state":"OPEN","isDraft":false,"additions":1,"deletions":1,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[],"x":1}]',
			),
		).toThrow(/Unrecognized key: \\"x\\"/);
		expect(() => parseGhPrList("not json")).toThrow("is not valid JSON");
	});
});

describe("parseGhPrView", () =>
{
	it("maps `gh pr view --json number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup` to a PR status", () =>
	{
		expect(
			parseGhPrView(
				'{"number":42,"state":"OPEN","isDraft":true,"additions":5,"deletions":1,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[]}',
			),
		).toStrictEqual(
			{
				status:
				{
					number: 42,
					state: "draft",
					additions: 5,
					deletions: 1,
					review: null,
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "UNKNOWN",
					mergeStateStatus: "UNKNOWN",
				},
			},
		);
	});
});

describe("parseGhPrStatusCache", () =>
{
	it("reads ~/.claude/gh-pr-status-cache.json entries keyed by PR url", () =>
	{
		const text = JSON.stringify(
			{
				[PR_LINK.url]:
				{
					number: 42,
					title: "Add widgets",
					state: "DRAFT",
					checks:
					{
						passed: 1,
						failed: 0,
						pending: 0,
					},
					review: null,
					additions: 3,
					deletions: 1,
				},
				"https://github.com/alice/widgets/pull/41":
				{
					number: 41,
					title: "Old",
					state: "MERGED",
					checks:
					{
						passed: 0,
						failed: 0,
						pending: 0,
					},
					review: "APPROVED",
					additions: 0,
					deletions: 0,
				},
				"https://github.com/alice/widgets/pull/40":
				{
					number: 40,
					state: "BOGUS",
				},
			},
		);
		expect([...parseGhPrStatusCache(text)]).toStrictEqual([
			[
				PR_LINK.url,
				{
					number: 42,
					state: "draft",
					url: PR_LINK.url,
					title: "Add widgets",
					checks:
					{
						passed: 1,
						failed: 0,
						pending: 0,
					},
					review: null,
					additions: 3,
					deletions: 1,
				},
			],
			[
				"https://github.com/alice/widgets/pull/41",
				{
					number: 41,
					state: "merged",
					url: "https://github.com/alice/widgets/pull/41",
					title: "Old",
					checks:
					{
						passed: 0,
						failed: 0,
						pending: 0,
					},
					review: "APPROVED",
					additions: 0,
					deletions: 0,
				},
			],
		]);
	});

	it("treats unparseable JSON as an empty cache", () =>
	{
		expect(parseGhPrStatusCache("{")).toStrictEqual(new Map());
	});
});

describe("parseGhPrDetails", () =>
{
	it("reads the head branch, diff stat, failing check names, every check's bucket and link, and unresolved review threads from the graphql reply", () =>
	{
		const reply =
		{
			data:
			{
				repository:
				{
					pullRequest:
					{
						headRefName: "feature",
						headRefOid: "head-1",
						mergeable: "UNKNOWN",
						mergeStateStatus: "UNKNOWN",
						additions: 12,
						deletions: 3,
						reviewThreads:
						{
							nodes: [
								{
									isResolved: false,
								},
								{
									isResolved: true,
								},
								{
									isResolved: false,
								},
							],
						},
						commits:
						{
							nodes: [
								{
									commit:
									{
										statusCheckRollup:
										{
											contexts:
											{
												pageInfo:
												{
													hasNextPage: true,
												},
												nodes: [
													detailsCheckRun("lint", "COMPLETED", "SUCCESS"),
													detailsCheckRun("test", "COMPLETED", "FAILURE"),
													detailsCheckRun("build", "IN_PROGRESS", null),
													detailsCheckRun("queued", "QUEUED", null),
													detailsCheckRun("e2e", "COMPLETED", "TIMED_OUT"),
													detailsCheckRun("approve", "COMPLETED", "ACTION_REQUIRED"),
													detailsCheckRun("boot", "COMPLETED", "STARTUP_FAILURE"),
													detailsCheckRun("deploy", "COMPLETED", "SKIPPED"),
													detailsCheckRun("notes", "COMPLETED", "NEUTRAL"),
													detailsCheckRun("docs", "COMPLETED", "CANCELLED"),
													detailsCheckRun("old", "COMPLETED", "STALE"),
													detailsStatusContext(
														"ci/error",
														"ERROR",
														"https://example.com/status",
													),
													detailsStatusContext("ci/failure", "FAILURE"),
													detailsStatusContext("ci/ok", "SUCCESS"),
													detailsStatusContext("ci/pending", "PENDING"),
													detailsStatusContext("ci/expected", "EXPECTED"),
												],
											},
										},
									},
								},
							],
						},
					},
				},
			},
		};
		expect(parseGhPrDetails(JSON.stringify(reply))).toStrictEqual(
			{
				details:
				{
					headBranch: "feature",
					additions: 12,
					deletions: 3,
					failingChecks: ["test", "e2e", "approve", "boot", "docs", "ci/error", "ci/failure"],
					unresolvedReviewThreads: 2,
				},
				checkRuns:
				{
					truncated: true,
					runs: [
						{
							name: "lint",
							bucket: "pass",
							url: "https://example.com/runs/lint",
						},
						{
							name: "test",
							bucket: "fail",
							url: "https://example.com/runs/test",
						},
						{
							name: "build",
							bucket: "pending",
							url: "https://example.com/runs/build",
						},
						{
							name: "queued",
							bucket: "pending",
							url: "https://example.com/runs/queued",
						},
						{
							name: "e2e",
							bucket: "fail",
							url: "https://example.com/runs/e2e",
						},
						{
							name: "approve",
							bucket: "fail",
							url: "https://example.com/runs/approve",
						},
						{
							name: "boot",
							bucket: "fail",
							url: "https://example.com/runs/boot",
						},
						{
							name: "deploy",
							bucket: "skipping",
							url: "https://example.com/runs/deploy",
						},
						{
							name: "notes",
							bucket: "skipping",
							url: "https://example.com/runs/notes",
						},
						{
							name: "docs",
							bucket: "cancel",
							url: "https://example.com/runs/docs",
						},
						{
							name: "old",
							bucket: "pending",
							url: "https://example.com/runs/old",
						},
						{
							name: "ci/error",
							bucket: "fail",
							url: "https://example.com/status",
						},
						{
							name: "ci/failure",
							bucket: "fail",
						},
						{
							name: "ci/ok",
							bucket: "pass",
						},
						{
							name: "ci/pending",
							bucket: "pending",
						},
						{
							name: "ci/expected",
							bucket: "pending",
						},
					],
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "UNKNOWN",
					mergeStateStatus: "UNKNOWN",
				},
			},
		);
	});

	it("treats a commit without a check rollup as no failing checks", () =>
	{
		const reply =
		{
			data:
			{
				repository:
				{
					pullRequest:
					{
						headRefName: "feature",
						headRefOid: "head-1",
						mergeable: "UNKNOWN",
						mergeStateStatus: "UNKNOWN",
						additions: 0,
						deletions: 0,
						reviewThreads:
						{
							nodes: [],
						},
						commits:
						{
							nodes: [
								{
									commit:
									{
										statusCheckRollup: null,
									},
								},
							],
						},
					},
				},
			},
		};
		expect(parseGhPrDetails(JSON.stringify(reply))).toStrictEqual(
			{
				details:
				{
					headBranch: "feature",
					additions: 0,
					deletions: 0,
					failingChecks: [],
					unresolvedReviewThreads: 0,
				},
				checkRuns:
				{
					truncated: false,
					runs: [],
				},
				verdict:
				{
					headSha: "head-1",
					mergeable: "UNKNOWN",
					mergeStateStatus: "UNKNOWN",
				},
			},
		);
	});

	it("rejects a reply that does not match the strict schema", () =>
	{
		expect(() =>
			parseGhPrDetails(
				JSON.stringify(
					{
						data:
						{
							repository: null,
						},
					},
				),
			),
		).toThrow("Invalid input: expected object, received null");
	});
});

describe("ghPrDetailsLookup", () =>
{
	it("builds a gh api graphql argv from a GitHub PR url, and nothing for other urls", () =>
	{
		const lookup = ghPrDetailsLookup(PR_LINK.url);
		expect(
			{
				key: lookup?.key,
				head: lookup?.args.slice(0, 8),
				query: lookup?.args[9]?.startsWith("query=query("),
				other: ghPrDetailsLookup("https://example.com/not-a-pr"),
			},
		).toStrictEqual(
			{
				key: `details:${PR_LINK.url}`,
				head: ["api", "graphql", "-f", "owner=alice", "-f", "repo=widgets", "-F", "number=42"],
				query: true,
				other: null,
			},
		);
	});
});

describe("resolvePrStatus", () =>
{
	const cacheFile = new Map<string, PrStatus>([
		[
			PR_LINK.url,
			{
				number: 41,
				state: "open",
				url: PR_LINK.url,
				title: "Add widgets",
				checks:
				{
					passed: 2,
					failed: 0,
					pending: 1,
				},
				review: "APPROVED",
			},
		],
	]);

	it("uses the pr-link number and url with the cache file state and details first", () =>
	{
		expect(
			resolvePrStatus(
				{
					prLink: PR_LINK,
					cacheFile,
					gh:
					{
						number: 42,
						state: "merged",
					},
				},
			),
		).toStrictEqual(
			{
				number: 42,
				state: "open",
				url: PR_LINK.url,
				title: "Add widgets",
				checks:
				{
					passed: 2,
					failed: 0,
					pending: 1,
				},
				review: "APPROVED",
			},
		);
	});

	it("falls back to gh when the cache file has no entry for the pr-link", () =>
	{
		expect(
			resolvePrStatus(
				{
					prLink: PR_LINK,
					cacheFile: new Map(),
					gh:
					{
						number: 42,
						state: "open",
						additions: 5,
						deletions: 1,
						conflicting: true,
					},
				},
			),
		).toStrictEqual(
			{
				number: 42,
				state: "open",
				url: PR_LINK.url,
				additions: 5,
				deletions: 1,
				conflicting: true,
			},
		);
	});

	it("keeps the pr-link number over a gh branch lookup", () =>
	{
		expect(
			resolvePrStatus(
				{
					prLink: PR_LINK,
					cacheFile: new Map(),
					gh:
					{
						number: 7,
						state: "draft",
					},
				},
			),
		).toStrictEqual(
			{
				number: 42,
				state: "draft",
				url: PR_LINK.url,
			},
		);
	});

	it("uses gh alone without a pr-link, and nothing without any source", () =>
	{
		expect([
			resolvePrStatus(
				{
					prLink: undefined,
					cacheFile,
					gh:
					{
						number: 7,
						state: "open",
					},
				},
			),
			resolvePrStatus(
				{
					prLink: undefined,
					cacheFile,
					gh: null,
				},
			),
			resolvePrStatus(
				{
					prLink: PR_LINK,
					cacheFile: new Map(),
					gh: null,
				},
			),
		]).toStrictEqual([
			{
				number: 7,
				state: "open",
			},
			null,
			null,
		]);
	});
});

describe("ghPrLookup", () =>
{
	it("builds argv: pr view for a pr-link, pr list --head for a feature branch", () =>
	{
		expect([
			ghPrLookup(
				{
					prLink: PR_LINK,
					cwd: "/repo",
					branch: "feature",
				},
			),
			ghPrLookup(
				{
					prLink: undefined,
					cwd: "/repo",
					branch: "feature/x",
				},
			),
			ghPrLookup(
				{
					prLink: undefined,
					cwd: "/repo",
					branch: "main",
				},
			),
			ghPrLookup(
				{
					prLink: undefined,
					cwd: undefined,
					branch: "feature",
				},
			),
			ghPrLookup(
				{
					prLink: undefined,
					cwd: "/repo",
					branch: undefined,
				},
			),
		]).toStrictEqual([
			{
				key: `url:${PR_LINK.url}`,
				args: [
					"pr",
					"view",
					PR_LINK.url,
					"--json",
					"number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup",
				],
				cwd: undefined,
				kind: "view",
			},
			{
				key: "branch:/repo\u0000feature/x",
				args: [
					"pr",
					"list",
					"--head",
					"feature/x",
					"--state",
					"all",
					"--limit",
					"10",
					"--json",
					"number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup",
				],
				cwd: "/repo",
				kind: "list",
			},
			null,
			null,
			null,
		]);
	});
});

describe("createPrStatusService", () =>
{
	function setup(runGh: GhRunner, cacheText: string | null = null)
	{
		let now = NOW;
		const onChange = vi.fn<(projectIds: ReadonlySet<string>) => void>();
		const onCheckRunsChange = vi.fn<(url: string) => void>();
		const service = createPrStatusService(
			{
				runGh,
				readCacheFile: async () => Promise.resolve(cacheText),
				now: () => now,
				onChange,
				onCheckRunsChange,
			},
		);
		return {
			service,
			onChange,
			onCheckRunsChange,
			advance: (ms: number) =>
			{
				now += ms;
			},
		};
	}

	const target =
	{
		projectId: "-repo",
		prLink: undefined,
		cwd: "/repo",
		branch: "feature",
		mtimeMs: NOW - MINUTE,
	};

	it("answers from memory without blocking, then refreshes via gh in the background", async () =>
	{
		const runGh = vi.fn<GhRunner>(async () =>
			Promise.resolve(
				JSON.stringify([
					{
						number: 6,
						state: "OPEN",
						isDraft: false,
						additions: 2,
						deletions: 1,
						headRefOid: "head-1",
						mergeable: "UNKNOWN",
						mergeStateStatus: "UNKNOWN",
						reviewDecision: "CHANGES_REQUESTED",
						statusCheckRollup: [
							checkRun("COMPLETED", "SUCCESS"),
							checkRun("COMPLETED", "FAILURE"),
							checkRun("IN_PROGRESS", ""),
						],
					},
				]),
			),
		);
		const {service, onChange} = setup(runGh);

		expect(service.lookup(target)).toBeNull();
		await service.idle();

		expect(
			{
				status: service.lookup(target),
				calls: runGh.mock.calls,
				changed: onChange.mock.calls,
			},
		).toStrictEqual(
			{
				status:
				{
					number: 6,
					state: "open",
					additions: 2,
					deletions: 1,
					checks:
					{
						passed: 1,
						failed: 1,
						pending: 1,
					},
					review: "CHANGES_REQUESTED",
				},
				calls: [
					[
						[
							"pr",
							"list",
							"--head",
							"feature",
							"--state",
							"all",
							"--limit",
							"10",
							"--json",
							"number,state,isDraft,additions,deletions,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup",
						],
						"/repo",
						expect.any(AbortSignal),
					],
				],
				changed: [[new Set(["-repo"])]],
			},
		);
	});

	it("counts a DIRTY branch PR as conflicting, and keeps that only for the same open PR and head commit", async () =>
	{
		let answer = "[]";
		const {service, advance} = setup(async () => Promise.resolve(answer));
		const conflicting: unknown[] = [];
		for (const [number, state, headRefOid, mergeStateStatus] of [
			[6, "OPEN", "head-1", "DIRTY"],
			[6, "OPEN", "head-1", "UNKNOWN"],
			[7, "OPEN", "head-1", "UNKNOWN"],
			[7, "OPEN", "head-1", "DIRTY"],
			[7, "OPEN", "head-2", "UNKNOWN"],
			[7, "OPEN", "head-2", "DIRTY"],
			[7, "MERGED", "head-2", "UNKNOWN"],
		])
		{
			answer = JSON.stringify([
				{
					number,
					state,
					isDraft: false,
					additions: 2,
					deletions: 1,
					headRefOid,
					mergeable: "UNKNOWN",
					mergeStateStatus,
					reviewDecision: "",
					statusCheckRollup: [],
				},
			]);
			advance(5 * MINUTE);
			service.lookup(target);
			await service.idle();
			conflicting.push(service.lookup(target)?.conflicting);
		}

		expect(conflicting).toStrictEqual([true, true, undefined, true, undefined, true, undefined]);
	});

	it("says whether gh is missing or signed out, and a re-check runs gh once and resumes lookups", async () =>
	{
		const missing = Object.assign(
			new Error("spawn gh ENOENT"),
			{
				code: "ENOENT",
			},
		);
		const signedOut = Object.assign(
			new Error("Command failed: gh pr list\nTo get started with GitHub CLI, please run:  gh auth login"),
			{
				code: 4,
			},
		);
		let answer: () => string = () => "[]";
		const fail = (error: Error) => () =>
		{
			throw error;
		};
		const runGh = vi.fn<GhRunner>(async () => Promise.resolve().then(() => answer()));
		const {service, advance} = setup(runGh);
		const statuses: unknown[] = [service.ghStatus()];
		const step = async (next: () => string, run: () => unknown) =>
		{
			answer = next;
			const callsBefore = runGh.mock.calls.length;
			await run();
			await service.idle();
			statuses.push([service.ghStatus(), runGh.mock.calls.slice(callsBefore).map(([args]) => args.slice(0, 2))]);
		};
		const lookUp = () => service.lookup(target);
		const recheck = async () => service.recheckGh();

		await step(fail(new Error("rate limited")), lookUp);
		advance(60 * MINUTE);
		await step(fail(signedOut), lookUp);
		await step(fail(new Error("rate limited")), recheck);
		await step(() => "", recheck);
		await step(() => "[]", lookUp);
		advance(60 * MINUTE);
		await step(fail(missing), lookUp);
		advance(60 * MINUTE);
		await step(() => "[]", lookUp);
		await step(fail(missing), recheck);
		await step(fail(new Error("offline")), recheck);
		await step(() => "[]", lookUp);

		expect(statuses).toStrictEqual([
			null,
			[null, [["pr", "list"]]],
			["auth", [["pr", "list"]]],
			["auth", [["api", "rate_limit"]]],
			["ok", [["api", "rate_limit"]]],
			// The failures above left the branch backing off; signing in ends that wait.
			["ok", [["pr", "list"]]],
			["missing", [["pr", "list"]]],
			["missing", []],
			["missing", [["api", "rate_limit"]]],
			// gh ran but could not answer: it is installed, and whether it is signed in is unknown.
			[null, [["api", "rate_limit"]]],
			["ok", [["pr", "list"]]],
		]);
	});

	it("says a PR's checks are being asked for until gh first answers or fails", async () =>
	{
		const cacheText = JSON.stringify(
			{
				[PR_LINK.url]:
				{
					number: 42,
					title: "Add widgets",
					state: "OPEN",
					checks:
					{
						passed: 0,
						failed: 0,
						pending: 0,
					},
					review: null,
					additions: 12,
					deletions: 3,
				},
			},
		);
		const failures = [
			new Error("offline"),
			new Error("offline"),
			new Error("please run:  gh auth login"),
			new Error("please run:  gh auth login"),
		];
		const {service, onCheckRunsChange, advance} = setup(async () => Promise.reject(failures.shift()!), cacheText);
		const linked =
		{
			...target,
			prLink: PR_LINK,
		};
		service.lookupWithCheckRuns(linked);
		await service.idle();
		const steps: unknown[] = [];
		while (failures.length > 0)
		{
			const asked = service.lookupWithCheckRuns(linked)?.checkRunsPending;
			await service.idle();
			steps.push([
				asked,
				service.lookupWithCheckRuns(linked)?.checkRunsPending,
				service.ghStatus(),
				onCheckRunsChange.mock.calls.length,
			]);
			advance(60 * MINUTE);
		}

		expect(steps).toStrictEqual([
			[true, undefined, null, 1],
			[true, undefined, null, 2],
			[true, undefined, "auth", 3],
			// Signed out is the reason to show, though a scheduled lookup is asking again.
			[undefined, undefined, "auth", 4],
		]);
	});

	it("does not take a deleted working directory for a missing gh", async () =>
	{
		await expect(runGhCommand(["--version"], "/nonexistent/worktree")).rejects.toStrictEqual(
			new Error("gh cannot run in /nonexistent/worktree: no such directory"),
		);
	});

	it("reports the projects changed by a queue of refreshes together, at most every ten seconds", async () =>
	{
		const {service, onChange, advance} = setup(async () =>
		{
			advance(4000);
			return Promise.resolve(
				'[{"number":6,"state":"MERGED","isDraft":false,"additions":2,"deletions":1,"headRefOid":"head-1","mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN","reviewDecision":"","statusCheckRollup":[]}]',
			);
		});

		for (const name of ["a", "b", "c", "d", "e", "f"])
		{
			service.lookup(
				{
					...target,
					projectId: `-repo-${name}`,
					branch: `feature-${name}`,
				},
			);
		}
		await service.idle();

		expect(onChange.mock.calls).toStrictEqual([
			[new Set(["-repo-a", "-repo-b", "-repo-c", "-repo-d"])],
			[new Set(["-repo-e", "-repo-f"])],
		]);
	});

	it("stop kills the running gh and drops the refreshes queued behind it", async () =>
	{
		// A gh that never answers on its own, as when GitHub or its auth stalls; only its signal ends it.
		const runGh = vi.fn<GhRunner>(
			async (_args, _cwd, signal) =>
				new Promise((_resolve, reject) =>
				{
					signal?.addEventListener("abort", () =>
					{
						reject(new Error("aborted"));
					});
				}),
		);
		const {service} = setup(runGh);

		service.lookup(target);
		service.lookup(
			{
				...target,
				branch: "queued",
			},
		);
		await vi.waitFor(() =>
		{
			expect(runGh).toHaveBeenCalledTimes(1);
		});
		service.stop();
		await service.idle();
		service.lookup(
			{
				...target,
				branch: "after-stop",
			},
		);
		await service.idle();

		expect(runGh.mock.calls.map(([args, , signal]) => [args[3], signal?.aborted])).toStrictEqual([
			["feature", true],
		]);
	});

	it("caches gh results until the TTL and backs off after failures", async () =>
	{
		const runGh = vi.fn<GhRunner>(async () => Promise.reject(new Error("rate limited")));
		const {service, advance} = setup(runGh);

		service.lookup(target);
		await service.idle();
		service.lookup(target);
		await service.idle();
		advance(30 * 1000);
		service.lookup(target);
		await service.idle();
		expect(runGh).toHaveBeenCalledTimes(1);

		advance(2 * MINUTE);
		service.lookup(target);
		await service.idle();
		expect(runGh).toHaveBeenCalledTimes(2);
	});

	it("prefers the cache file for pr-link sessions and asks gh only for review details, conflicts and check runs included", async () =>
	{
		let verdict = ["head-1", "CONFLICTING", "DIRTY"];
		let checks = [detailsCheckRun("test", "COMPLETED", "FAILURE"), detailsCheckRun("deploy", "IN_PROGRESS", null)];
		const runGh = vi.fn<GhRunner>(async () =>
			Promise.resolve(
				JSON.stringify(
					{
						data:
						{
							repository:
							{
								pullRequest:
								{
									headRefName: "widgets",
									headRefOid: verdict[0],
									mergeable: verdict[1],
									mergeStateStatus: verdict[2],
									additions: 12,
									deletions: 3,
									reviewThreads:
									{
										nodes: [
											{
												isResolved: false,
											},
											{
												isResolved: false,
											},
										],
									},
									commits:
									{
										nodes: [
											{
												commit:
												{
													statusCheckRollup:
													{
														contexts:
														{
															pageInfo:
															{
																hasNextPage: false,
															},
															nodes: checks,
														},
													},
												},
											},
										],
									},
								},
							},
						},
					},
				),
			),
		);
		const cacheText = JSON.stringify(
			{
				[PR_LINK.url]:
				{
					number: 42,
					title: "Add widgets",
					state: "OPEN",
					checks:
					{
						passed: 0,
						failed: 0,
						pending: 0,
					},
					review: null,
					additions: 0,
					deletions: 0,
				},
			},
		);
		const {service, onChange, onCheckRunsChange, advance} = setup(runGh, cacheText);
		const linked =
		{
			...target,
			prLink: PR_LINK,
		};

		service.lookup(linked);
		await service.idle();
		service.lookup(linked);
		await service.idle();
		const status = service.lookup(linked);
		const withCheckRuns = service.lookupWithCheckRuns(linked);
		const checkRunsChanged = [...onCheckRunsChange.mock.calls];
		const calls = runGh.mock.calls.map(([args]) => args.slice(0, 2));
		const laterAnswers: unknown[] = [];
		for (const answer of [
			["head-1", "UNKNOWN", "UNKNOWN"],
			["head-1", "UNKNOWN", "UNKNOWN"],
			["head-2", "UNKNOWN", "UNKNOWN"],
			["head-2", "UNKNOWN", "DIRTY"],
			["head-2", "UNKNOWN", "BLOCKED"],
			["head-2", "MERGEABLE", "CLEAN"],
			["head-2", "UNKNOWN", "UNKNOWN"],
		])
		{
			verdict = answer;
			onChange.mockClear();
			advance(5 * MINUTE);
			service.lookup(linked);
			await service.idle();
			laterAnswers.push([service.lookup(linked)?.conflicting, onChange.mock.calls]);
		}
		// None of these change the session row, so only the open session's detail hears of them.
		const laterCheckRuns: unknown[] = [];
		for (const deploy of [
			detailsCheckRun("deploy", "IN_PROGRESS", null),
			detailsCheckRun("deploy", "COMPLETED", "SKIPPED"),
			detailsCheckRun("deploy", "COMPLETED", "SKIPPED", "https://example.com/runs/again"),
		])
		{
			checks = [detailsCheckRun("test", "COMPLETED", "FAILURE"), deploy];
			onChange.mockClear();
			onCheckRunsChange.mockClear();
			advance(5 * MINUTE);
			service.lookup(linked);
			await service.idle();
			laterCheckRuns.push([
				service.lookupWithCheckRuns(linked)?.checkRuns?.runs[1],
				onChange.mock.calls,
				onCheckRunsChange.mock.calls,
			]);
		}

		const expectedStatus: PrStatus =
		{
			number: 42,
			state: "open",
			url: PR_LINK.url,
			title: "Add widgets",
			checks:
			{
				passed: 0,
				failed: 0,
				pending: 0,
			},
			review: null,
			additions: 12,
			deletions: 3,
			headBranch: "widgets",
			failingChecks: ["test"],
			unresolvedReviewThreads: 2,
			conflicting: true,
		};

		expect(
			{
				status,
				checkRuns: withCheckRuns?.checkRuns,
				restOfStatus:
				{
					...withCheckRuns,
					checkRuns: undefined,
				},
				checkRunsChanged,
				calls,
				laterAnswers,
				laterCheckRuns,
			},
		).toStrictEqual(
			{
				status: expectedStatus,
				checkRuns:
				{
					truncated: false,
					runs: [
						{
							name: "test",
							bucket: "fail",
							url: "https://example.com/runs/test",
						},
						{
							name: "deploy",
							bucket: "pending",
							url: "https://example.com/runs/deploy",
						},
					],
				},
				restOfStatus:
				{
					...expectedStatus,
					checkRuns: undefined,
				},
				checkRunsChanged: [[PR_LINK.url]],
				calls: [["api", "graphql"]],
				laterAnswers: [
					// GitHub is working it out again: the conflict stands while the head commit does.
					[true, []],
					[true, []],
					[undefined, [[new Set(["-repo"])]]],
					[true, [[new Set(["-repo"])]]],
					// Upstream only keeps a conflict while both fields are unknown.
					[undefined, [[new Set(["-repo"])]]],
					[false, [[new Set(["-repo"])]]],
					[undefined, [[new Set(["-repo"])]]],
				],
				laterCheckRuns: [
					[
						{
							name: "deploy",
							bucket: "pending",
							url: "https://example.com/runs/deploy",
						},
						[],
						[],
					],
					[
						{
							name: "deploy",
							bucket: "skipping",
							url: "https://example.com/runs/deploy",
						},
						[],
						[[PR_LINK.url]],
					],
					[
						{
							name: "deploy",
							bucket: "skipping",
							url: "https://example.com/runs/again",
						},
						[],
						[[PR_LINK.url]],
					],
				],
			},
		);
	});

	it("reports a change when only a cached PR's checks, review or diff stat change", async () =>
	{
		const entry = (failed: number, deletions = 0) =>
			JSON.stringify(
				{
					[PR_LINK.url]:
					{
						number: 42,
						title: "Add widgets",
						state: "OPEN",
						checks:
						{
							passed: 1,
							failed,
							pending: 0,
						},
						review: null,
						additions: 0,
						deletions,
					},
				},
			);
		let cacheText = entry(0);
		let now = NOW;
		const onChange = vi.fn<(projectIds: ReadonlySet<string>) => void>();
		const service = createPrStatusService(
			{
				runGh: async () => Promise.resolve("{}"),
				readCacheFile: async () => Promise.resolve(cacheText),
				now: () => now,
				onChange,
				onCheckRunsChange: () =>
				{
				},
			},
		);
		const linked =
		{
			...target,
			prLink: PR_LINK,
		};

		service.lookup(linked);
		await service.idle();
		onChange.mockClear();
		cacheText = entry(1);
		now += 2 * MINUTE;
		service.lookup(linked);
		await service.idle();
		const checks = service.lookup(linked)?.checks;
		const checksChanged = [...onChange.mock.calls];
		onChange.mockClear();
		cacheText = entry(1, 4);
		now += 2 * MINUTE;
		service.lookup(linked);
		await service.idle();

		expect(
			{
				checks,
				checksChanged,
				deletions: service.lookup(linked)?.deletions,
				deletionsChanged: onChange.mock.calls,
			},
		).toStrictEqual(
			{
				checks:
				{
					passed: 1,
					failed: 1,
					pending: 0,
				},
				checksChanged: [[new Set(["-repo"])]],
				deletions: 4,
				deletionsChanged: [[new Set(["-repo"])]],
			},
		);
	});

	it("skips gh for sessions idle longer than the lookup window", async () =>
	{
		const runGh = vi.fn<GhRunner>(async () => Promise.resolve("[]"));
		const {service} = setup(runGh);

		service.lookup(
			{
				...target,
				mtimeMs: NOW - 30 * DAY,
			},
		);
		await service.idle();

		expect(runGh).not.toHaveBeenCalled();
	});
});

describe("PR state in the session summary", () =>
{
	const entry: SessionEntry =
	{
		id: "session-pr",
		title: "Add widgets",
		mtime: new Date(NOW - MINUTE),
		created: new Date(NOW - DAY),
		project: "-repo",
		projectName: "repo",
		messageCount: 3,
		gitBranch: "feature",
		isSidechain: false,
	};
	const idleSession: ActiveSessionEntry =
	{
		sessionId: "session-pr",
		state: "idle",
		cwd: "/repo",
		model: "claude-sonnet-4-6",
		startedAt: NOW - DAY,
		lastActivity: NOW - MINUTE,
		claudeEnv: {},
		tmuxPane: "",
		tmuxServerSocket: "",
		herdrPane: "",
		herdrWorkspace: "",
		herdrSocketPath: "",
		lastSubagentActivityAt: null,
		backgroundTasks: [],
	};

	it("puts an idle session with an open or draft PR in Ready for review", () =>
	{
		const summarize = (prStatus: PrStatus | null) =>
		{
			const payload = toSessionSummaryPayload(
				entry,
				{
					activeSession: idleSession,
					now: NOW,
					prStatus,
				},
			);
			return {
				bucket: payload.bucket,
				prStatus: payload.prStatus,
			};
		};
		expect([
			summarize(
				{
					number: 6,
					state: "draft",
				},
			),
			summarize(
				{
					number: 7,
					state: "open",
				},
			),
			summarize(
				{
					number: 8,
					state: "merged",
				},
			),
			summarize(null),
		]).toStrictEqual([
			{
				bucket: "review",
				prStatus:
				{
					number: 6,
					state: "draft",
				},
			},
			{
				bucket: "review",
				prStatus:
				{
					number: 7,
					state: "open",
				},
			},
			{
				bucket: "done",
				prStatus:
				{
					number: 8,
					state: "merged",
				},
			},
			{
				bucket: "done",
				prStatus: undefined,
			},
		]);
	});
});

describe("PR row glyph", () =>
{
	it("maps each PR state to its upstream state, an open PR's requested changes before its conflict before its approval (upstream A_)", () =>
	{
		expect(
			(
				[
					{
						number: 6,
						state: "draft",
					},
					{
						number: 7,
						state: "open",
					},
					{
						number: 8,
						state: "merged",
					},
					{
						number: 9,
						state: "closed",
					},
					{
						number: 10,
						state: "open",
						review: "APPROVED",
						conflicting: true,
					},
					{
						number: 11,
						state: "open",
						review: "CHANGES_REQUESTED",
						conflicting: true,
					},
					{
						number: 12,
						state: "open",
						conflicting: false,
					},
					{
						number: 13,
						state: "draft",
						conflicting: true,
					},
					{
						number: 14,
						state: "open",
						review: "APPROVED",
					},
					{
						number: 15,
						state: "open",
						review: "CHANGES_REQUESTED",
					},
					{
						number: 16,
						state: "open",
						review: "REVIEW_REQUIRED",
					},
					{
						number: 17,
						state: "merged",
						review: "APPROVED",
					},
				] as const
			).map(prGlyph),
		).toStrictEqual([
			{
				number: 6,
				state: "draft",
			},
			{
				number: 7,
				state: "open",
			},
			{
				number: 8,
				state: "merged",
			},
			{
				number: 9,
				state: "closed",
			},
			{
				number: 10,
				state: "conflicting",
			},
			{
				number: 11,
				state: "changesRequested",
			},
			{
				number: 12,
				state: "open",
			},
			{
				number: 13,
				state: "draft",
			},
			{
				number: 14,
				state: "approved",
			},
			{
				number: 15,
				state: "changesRequested",
			},
			{
				number: 16,
				state: "open",
			},
			{
				number: 17,
				state: "merged",
			},
		]);
	});

	it("never puts a PR in the status slot: live states, then the unread dot, else the env glyph (upstream jX)", () =>
	{
		const draft =
		{
			number: 6,
			state: "draft",
		} as const;
		const merged =
		{
			number: 8,
			state: "merged",
		} as const;
		const kind = (
			bucket: "blocked" | "review" | "working" | "done",
			unseen: boolean,
			prStatus: PrStatus | undefined,
			showPrStatus = true,
			unseenError = false,
		) =>
			sessionRowIconKind(
				{
					bucket,
					unseen,
					serverUnseen: false,
					unseenError,
					prStatus,
					showPrStatus,
				},
			);
		expect([
			kind("blocked", false, draft),
			kind("working", false, draft),
			kind("review", false, draft),
			kind("review", true, draft),
			kind("done", true, merged),
			kind("done", false, undefined),
			kind("review", false, draft, false),
			kind("done", true, undefined),
			kind("blocked", true, undefined, true, true),
		]).toStrictEqual(["awaiting", "running", "idle", "ready", "ready", "idle", "ready", "ready", "error"]);
	});
});
