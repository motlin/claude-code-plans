import {z} from "zod";
import
{
	queryOptions,
	infiniteQueryOptions,
	skipToken,
	useMutation,
	useQuery,
	useQueryClient,
	type QueryClient,
} from "@tanstack/react-query";
import {apiFetch, apiFetchOptional} from "./client";
import {cursorUuid} from "../transcript-cursor";
import {JsonValueSchema} from "../json-value-schema";
import {SidechainTasksSchema} from "../sidechain-tasks";
import {SlowCommandSchema} from "../slow-commands";
import {SessionViewedStateSchema} from "./viewed-state";
import {RemoteControlStateSchema, SessionBucketSchema} from "../session-state";
import {PermissionAskEntrySchema} from "../permission-ask";
import {GhStatusSchema, PrStatusSchema, PrStatusWithCheckRunsSchema} from "../pr-status";
import {SessionCostStateSchema} from "../session-cost";
import {SessionUsageStatsSchema} from "../session-usage-stats";
import {ApiRequestLogSchema} from "../api-request-log";
import {ApiRequestMessagesSchema} from "../api-request-messages";
import {ClaudeChapterEntrySchema} from "../session-chapters";
import {AutoArchiveHoldSchema} from "../auto-archive-hold";
import {SleepInterruptionSchema} from "../sleep-interruption";
import {GoalStatusRowSchema} from "../session-goal";
import type {SessionStatusFilter} from "../session-groups";

export const SessionSummaryStateSchema = z.enum(["idle", "working", "waiting", "unknown", "ended"]);

const SessionPrLinkSchema = z.object(
	{
		number: z.number(),
		url: z.string(),
		repository: z.string(),
	},
);

const SessionListItemSchema = z.object(
	{
		id: z.string(),
		title: z.string(),
		/** `title` only stands in for a missing one (upstream `titleIsStandIn`): the folder, else "Untitled". */
		titleIsStandIn: z.literal(true).optional(),
		/** The CLI's latest ai-title, shown beside a differing /rename title. */
		aiTitle: z.string().optional(),
		summary: z.string().optional(),
		/** The newest prompt the user typed, on one line and capped at 500 characters plus an ellipsis (`recapText`), the described row's fallback message. */
		lastUserMessage: z.string().optional(),
		/** The newest away summary after the last typed prompt, a settled described row's message. */
		recap: z.string().optional(),
		mtime: z.string(),
		created: z.string(),
		project: z.string(),
		projectName: z.string(),
		messageCount: z.number(),
		gitBranch: z.string().optional(),
		pr: SessionPrLinkSchema.optional(),
		prStatus: PrStatusSchema.optional(),
		forkedFromSessionId: z.string().optional(),
		/** The parent's message the fork was made at; absent when the transcript names only the parent session. */
		forkedFromMessageUuid: z.string().optional(),
		/** When the fork was moved out of its family to the top level (ISO); absent while it nests. */
		detachedFromParentAt: z.string().optional(),
		archived: z.boolean(),
		/** Bridged to claude.ai/code by Remote Control. */
		remoteControl: z.literal(true).optional(),
		/** The live CLI's Remote Control bridge, from its registry entry; absent without a live process. */
		remoteControlState: RemoteControlStateSchema.optional(),
		/** The terminal host the session runs in (`herdr`, `herdr · <session>`, `tmux · <session>`); absent for Local. */
		terminalHost: z.string().optional(),
		/** What keeps the session although it is due for auto-archiving; absent when it isn't due or nothing does. */
		autoArchiveHold: AutoArchiveHoldSchema.optional(),
		/** The computer's sleep that caught the session mid-turn, until its next prompt; absent when none did. */
		sleepInterruption: SleepInterruptionSchema.optional(),
		state: SessionSummaryStateSchema,
		/** Blocked on a tool permission prompt; the session page docks the permission card from it. */
		awaitingPermission: z.literal(true).optional(),
		/** When the live CLI opened a dialog its registry names only "dialog open" (refusal fallback, usage credits, …). */
		dialogOpenAt: z.number().optional(),
		/** Every permission ask the live CLI holds open, oldest first; the session page queues its cards from them. */
		pendingPermissionAsks: z.array(PermissionAskEntrySchema).optional(),
		/** When the session's live CLI process started; in-process teammates from before it are gone. */
		processStartedAt: z.number().optional(),
		bucket: SessionBucketSchema,
		/** Blocked on an unseen errored turn (bucket reason `error`); the row draws a warning triangle. The client widens this to every unacked `failedAt` row (`withFailedError`). */
		unseenError: z.literal(true).optional(),
		/** When the unseen errored turn failed (ISO); present exactly when `unseenError` is. */
		erroredAt: z.string().optional(),
		/** The last main-thread turn ended in an API error within 7 days and nothing has run since (upstream `ql`); present whether or not it was seen. */
		failedAt: z.string().optional(),
		liveAgentCount: z.number(),
		unseen: z.boolean(),
		blockedSince: z.string().nullable(),
	},
);
export type SessionListItem = z.infer<typeof SessionListItemSchema>;
/** Paginated, mtime-desc feed of recent sessions across all projects. */
export const RecentSessionsResponse = z.object(
	{
		sessions: z.array(SessionListItemSchema),
		nextCursor: z.string().nullable(),
	},
);

/** Sessions grouped by project, each capped to a preview slice with a total count. */
const SessionGroupSummarySchema = z.object(
	{
		project: z.string(),
		projectName: z.string(),
		sessionCount: z.number(),
		sessions: z.array(SessionListItemSchema),
	},
);
export type ProjectSessionGroup = z.infer<typeof SessionGroupSummarySchema>;
export const GroupedSessionsResponse = z.array(SessionGroupSummarySchema);

/** Session rows looked up by id, e.g. this browser's pins; unknown ids are omitted. */
export const SessionsByIdsResponse = z.array(SessionListItemSchema);

export const SessionTitlesResponse = z.object(
	{
		titles: z.record(z.string(), z.string()),
	},
);

const ActiveSessionSchema = z.object(
	{
		sessionId: z.string(),
		projectDir: z.string(),
		projectName: z.string(),
		title: z.string(),
		createdAt: z.number(),
		lastModified: z.number(),
		state: z.enum(["idle", "working", "waiting", "unknown"]),
		unseen: z.boolean(),
		blockedSince: z.string().nullable(),
	},
);
export const ActiveSessionListResponse = z.array(ActiveSessionSchema);
export type ActiveSessionListItem = z.infer<typeof ActiveSessionSchema>;

/** A session forked from another, and the parent's message it was forked at. */
const SessionForkSchema = z.strictObject(
	{
		sessionId: z.string(),
		messageUuid: z.string(),
	},
);
export type SessionFork = z.infer<typeof SessionForkSchema>;

export const SessionDetailResponse = z
	.object(
		{
			title: z.string(),
			/** `title` only stands in for a missing one (upstream `standInName`): the folder, else "Untitled". */
			titleIsStandIn: z.literal(true).optional(),
			/** The CLI's latest ai-title, shown beside a differing /rename title. */
			aiTitle: z.string().optional(),
			projectName: z.string(),
			projectId: z.string(),
			homeRoot: z.string(),
			/** Unique Remote Control alias suitable for this local session's URL. */
			canonicalRouteId: z.string().optional(),
			/** This response predates completion of its Remote Control alias backfill. */
			canonicalRoutePending: z.literal(true).optional(),
			imageRoots: z.array(z.string()),
			archived: z.boolean(),
			/** Whether the session (a subagent's parent session) has a Claude open; absent while the server can't tell. */
			live: z.boolean().optional(),
			/** What keeps the session although it is due for auto-archiving, drawn as the transcript's closing line. */
			autoArchiveHold: AutoArchiveHoldSchema.optional(),
			summary: z.string().nullable(),
			projectPath: z.string().nullable(),
			gitBranch: z.string().nullable(),
			cwd: z.string().nullable(),
			gitSha: z.string().nullable(),
			gitClean: z.boolean().nullable(),
			messageCount: z.number(),
			pendingTaskCount: z.number(),
			viewedState: SessionViewedStateSchema,
			parentSessionId: z.string().optional(),
			attributionAgent: z.string().optional(),
			/** Raw model id a subagent session ran on, e.g. `claude-haiku-4-5-20251001`. */
			model: z.string().optional(),
			entrypoint: z.string().optional(),
			sessionKind: z.string().optional(),
			teamNames: z.array(z.string()).optional(),
			forkedFromSessionId: z.string().optional(),
			/** The sessions forked from this one, oldest first; absent when there are none. */
			forks: z.array(SessionForkSchema).optional(),
			pr: SessionPrLinkSchema.optional(),
			/** The PR status service's best answer for this session, when it knows one. */
			prStatus: PrStatusWithCheckRunsSchema.optional(),
			/** Whether `gh` is missing or signed out on the server; absent until a `gh` call has shown which. */
			ghStatus: GhStatusSchema.optional(),
			/** True when the `origin` remote of the session's directory is on GitHub; absent otherwise. */
			githubRemote: z.boolean().optional(),
			/** The plan file linked to this session through `plan_sessions`. */
			planFilename: z.string().optional(),
			costState: SessionCostStateSchema.optional(),
		},
	)
	.nullable();

export const SessionOpenInResponse = z
	.object(
		{
			cwd: z.string().nullable(),
			/** The JSONL's last `bridge-session` id, for the Open in claude.ai menu items. */
			bridgeSessionId: z.string().nullable(),
			/** The live registry entry's Remote Control bridge for the rail's row; null without a live process. */
			remoteControl: z
				.strictObject(
					{
						state: RemoteControlStateSchema,
						url: z.string().nullable(),
					},
				)
				.nullable(),
			/** Non-null when the CLI did not backfill the session's history to claude.ai, with the latest suppression cause's label. */
			remoteHistory: z
				.strictObject(
					{
						reason: z.string().nullable(),
					},
				)
				.nullable(),
			/** The web URL of the session checkout's GitHub `origin`, or null when it has none. */
			githubUrl: z.string().nullable(),
		},
	)
	.strict();

export const SessionIdentityResponse = z
	.object(
		{
			sessionId: z.string(),
		},
	)
	.strict();

export type SessionDetailData = NonNullable<z.infer<typeof SessionDetailResponse>>;

/**
 * One window over a session's JSONL, not the whole file: the endpoint serves
 * the tail so a megabyte-scale session paints its newest messages immediately,
 * and the client pages backwards from `startIndex`.
 */
/** One raw JSONL record as the transcript endpoint serves it. */
export const TranscriptRecordSchema = z.record(z.string(), JsonValueSchema);

/**
 * One abandoned branch off the active chain (transcript-chain.ts): a prompt
 * pulled back or re-sent, whose subtree the reader no longer sees.
 */
const TranscriptCutSchema = z
	.object(
		{
			/** The parent the abandoned prompt and its replacement both hang off. */
			parentUuid: z.string(),
			/** The on-chain prompt that replaced the abandoned one. */
			replacementUuid: z.string(),
			/** The abandoned prompt's timestamp. */
			at: z.string(),
			/** Records in the hidden subtree, its root included. */
			count: z.number(),
		},
	)
	.strict();
export type TranscriptCut = z.infer<typeof TranscriptCutSchema>;

export const TranscriptResponse = z.object(
	{
		/** The index didn't know the session yet: the window is empty until a transcript-tails event says to read again. */
		unindexed: z.literal(true).optional(),
		records: z.array(TranscriptRecordSchema),
		/** Where the held lines end in the JSONL file; an append starting anywhere else means lines were missed. */
		byteOffset: z.number(),
		/** Index of `records[0]` within the session's full JSONL record list. */
		startIndex: z.number(),
		/** Countable messages (message-count.ts) in the records before `startIndex`. */
		precedingMessageCount: z.number(),
		/**
		 * Uuids of this window's records that sit on an abandoned branch. The
		 * server computes the chain over the whole file, so a branch whose fork
		 * point is on an unloaded page is still known.
		 */
		hiddenUuids: z.array(z.string()),
		/** The cuts whose replacement prompt is inside this window. */
		cuts: z.array(TranscriptCutSchema),
		/** Identifies the set of cuts over the whole file; it changes only when the chain forks or switches branch. */
		chainVersion: z.string(),
		/** Claude's chapters across the whole file (session-chapters.ts), so the outline lists those on unloaded pages. */
		chapters: z.array(ClaudeChapterEntrySchema),
		/** The whole file's `goal_status` rows (session-goal.ts), so the rail's Goal card sees a goal set on an unloaded page. */
		goalRows: z.array(GoalStatusRowSchema),
	},
);
export type TranscriptData = z.infer<typeof TranscriptResponse>;

/**
 * Index just past the newest record the window holds. `records.length` is the
 * right basis even though `mergeTranscriptData` may have dropped duplicates:
 * merging re-keys every survivor contiguously from `startIndex`, so a dropped
 * record leaves no hole to account for. Keying an append past this — at the
 * pre-dedupe span instead — would open a gap that the contiguity gate then
 * resolves by discarding the whole window.
 */
export function transcriptEndIndex(transcript: TranscriptData): number
{
	return transcript.startIndex + transcript.records.length;
}

/**
 * Merge two windows into one, keyed by each record's index in the JSONL so an
 * earlier page lands ahead of the tail it was paged back from. `primary` wins
 * every conflict. `byteOffset` comes from the window that ends last, since a
 * refetch can land after appends that are newer than it.
 *
 * Only the contiguous run ending at the newest record survives: if a refetch
 * returns a tail that starts past where the cached window ended, the records in
 * between were never fetched, and rendering across that hole would splice
 * unrelated turns together.
 */
export function mergeTranscriptData(primary: TranscriptData, secondary: TranscriptData): TranscriptData
{
	const byIndex = new Map<number, TranscriptData["records"][number]>();
	for (const source of [secondary, primary])
	{
		source.records.forEach((record, offset) => byIndex.set(source.startIndex + offset, record));
	}
	const indices = [...byIndex.keys()].toSorted((a, b) => a - b);
	let runStart = indices.length - 1;
	for (
		let current = indices[runStart];
		current !== undefined && indices[runStart - 1] === current - 1;
		current = indices[runStart]
	)
	{
		runStart -= 1;
	}
	const contiguous = indices.slice(Math.max(runStart, 0));

	const records: TranscriptData["records"] = [];
	const seenUuids = new Set<string>();
	for (const index of contiguous)
	{
		const record = byIndex.get(index);
		if (record === undefined) continue;
		const uuid = record["uuid"];
		if (typeof uuid === "string")
		{
			if (seenUuids.has(uuid)) continue;
			seenUuids.add(uuid);
		}
		records.push(record);
	}

	const primaryEnd = transcriptEndIndex(primary);
	const secondaryEnd = transcriptEndIndex(secondary);
	const byteOffset =
		primaryEnd === secondaryEnd
			? Math.max(primary.byteOffset, secondary.byteOffset)
			: (primaryEnd > secondaryEnd ? primary : secondary).byteOffset;
	const startIndex = contiguous[0] ?? primary.startIndex;
	// The surviving run always begins at one of the two windows' first records,
	// and that window is the one that knows how many messages precede it.
	const origin = primary.startIndex === startIndex ? primary : secondary;
	const cuts = new Map<string, TranscriptCut>();
	for (const cut of [...primary.cuts, ...secondary.cuts])
	{
		const key = `${cut.replacementUuid}\u0000${cut.parentUuid}\u0000${cut.at}`;
		if (!cuts.has(key)) cuts.set(key, cut);
	}
	return {
		records,
		byteOffset,
		startIndex,
		precedingMessageCount: origin.precedingMessageCount,
		hiddenUuids: [...new Set([...primary.hiddenUuids, ...secondary.hiddenUuids])],
		cuts: [...cuts.values()],
		chainVersion: primary.chainVersion,
		chapters: primary.chapters,
		goalRows: primary.goalRows,
	};
}

const ResourceOccurrenceSchema = z.object(
	{
		source: z.enum(["visible", "tool", "thinking"]),
		anchorIndex: z.number(),
		anchorUuid: z.string().optional(),
		role: z.enum(["user", "assistant"]),
		tool: z.string().optional(),
	},
);

const SessionFilesSchema = z.object(
	{
		files: z.array(
			z.object(
				{
					path: z.string(),
					absolutePath: z.string(),
					occurrences: z.array(ResourceOccurrenceSchema),
				},
			),
		),
		totalCount: z.number(),
		counts: z.object(
			{
				userMessage: z.number(),
				agentMessage: z.number(),
				read: z.number(),
				editWrite: z.number(),
				bash: z.number(),
				grepGlob: z.number(),
				thinking: z.number(),
				other: z.number(),
			},
		),
	},
);

/**
 * The whole session's file and link inventory, scanned on demand.
 *
 * The transcript endpoint serves a window, so the browser's own extraction can
 * only report a floor. A drawer opening asks for this instead. Links arrive
 * uncategorized: which category a URL falls into depends on the host serving
 * this page and on the reader's `linkCategoryRules`, neither of which the
 * server knows, so the browser groups them with `groupSessionLinks`.
 */
export const SessionResourcesResponse = z.object(
	{
		files: SessionFilesSchema,
		links: z.array(
			z.object(
				{
					url: z.string(),
					label: z.string(),
					occurrences: z.array(ResourceOccurrenceSchema),
				},
			),
		),
	},
);

/** Loopback dev servers the session declared or printed, with a liveness probe. */
export const SessionDevServersResponse = z
	.object(
		{
			servers: z.array(
				z
					.object(
						{
							url: z.string(),
							name: z.string().optional(),
							live: z.boolean(),
						},
					)
					.strict(),
			),
		},
	)
	.strict();

/** The MCP servers the session's latest full deferred-tools delta reports as failed to connect. */
export const SessionMcpStatusResponse = z.strictObject(
	{
		failed: z.array(
			z.strictObject(
				{
					name: z.string(),
					errorCode: z.string().optional(),
					error: z.string().optional(),
					/** When the CLI will try the server again, e.g. `on_reach`. */
					willRetry: z.string().optional(),
				},
			),
		),
	},
);
export type SessionMcpStatus = z.infer<typeof SessionMcpStatusResponse>;

/** The `/status` card's inputs only the server can read: the transcript and the settings files. */
export const SessionStatusInfoResponse = z.strictObject(
	{
		/** The newest record's CLI `version`; the live statusline's version wins on the client. */
		cliVersion: z.string().nullable(),
		/** The first record's timestamp, in ms. */
		createdAt: z.number().nullable(),
		forked: z.boolean(),
		/** The first record's cwd: the folder the session started in. */
		cwd: z.string().nullable(),
		homePath: z.string(),
		additionalDirectories: z.array(z.string()),
		/** The MCP servers as `[name, status]` from the transcript's deferred-tools deltas; null with no delta. */
		mcpStatuses: z
			.array(z.tuple([z.string(), z.enum(["connected", "needs-auth", "pending", "failed"])]))
			.nullable(),
		/** The codes on the newest `data-flow-incomplete` record; null when the ledger was never marked incomplete. */
		dataFlowIncompleteCodes: z.array(z.number()).nullable(),
	},
);
export type SessionStatusInfo = z.infer<typeof SessionStatusInfoResponse>;

const DEFAULT_RECENT_PAGE_SIZE = 50;
/**
 * Sessions kept per project group. Deep enough to show what a project was
 * recently doing, shallow enough that seventeen projects still fit a scroll or
 * two; groups past it link out to the project's own session list. Both
 * `/sessions` and the sidebar's Sessions tree share this one query, so they can
 * never disagree about which sessions a project's group holds.
 */
const SESSION_GROUP_PAGE_SIZE = 5;
const SESSION_QUERY_ROOT = ["sessions"] as const;
const RECENT_SESSIONS_QUERY_ROOT = [...SESSION_QUERY_ROOT, "recent"] as const;
const GROUPED_SESSIONS_QUERY_ROOT = [...SESSION_QUERY_ROOT, "grouped"] as const;
const ACTIVE_SESSIONS_QUERY_ROOT = [...SESSION_QUERY_ROOT, "active"] as const;
const SESSION_IDENTITIES_QUERY_ROOT = [...SESSION_QUERY_ROOT, "identity"] as const;

export const sessionQueryKeys =
{
	all: () => SESSION_QUERY_ROOT,
	identities: () => SESSION_IDENTITIES_QUERY_ROOT,
	identity: (routeId: string) => [...SESSION_IDENTITIES_QUERY_ROOT, routeId] as const,
	recentLists: () => RECENT_SESSIONS_QUERY_ROOT,
	recent: (limit: number, status: SessionStatusFilter = "active") =>
		status === "active"
			? ([...RECENT_SESSIONS_QUERY_ROOT, limit] as const)
			: ([...RECENT_SESSIONS_QUERY_ROOT, limit, status] as const),
	recentInfinite: (limit: number = DEFAULT_RECENT_PAGE_SIZE, status: SessionStatusFilter = "active") =>
		[...RECENT_SESSIONS_QUERY_ROOT, "infinite", limit, status] as const,
	groupedLists: () => GROUPED_SESSIONS_QUERY_ROOT,
	grouped: (perProject: number = SESSION_GROUP_PAGE_SIZE) => [...GROUPED_SESSIONS_QUERY_ROOT, perProject] as const,
	byIdLists: () => [...SESSION_QUERY_ROOT, "by-ids"] as const,
	byIds: (ids: readonly string[], status: SessionStatusFilter = "active") =>
		status === "active"
			? ([...SESSION_QUERY_ROOT, "by-ids", ids.toSorted()] as const)
			: ([...SESSION_QUERY_ROOT, "by-ids", ids.toSorted(), status] as const),
	titles: (ids: string[]) => [...SESSION_QUERY_ROOT, "titles", ids.toSorted()] as const,
	activeLists: () => ACTIVE_SESSIONS_QUERY_ROOT,
	active: (activeTimeoutMs?: number) => [...ACTIVE_SESSIONS_QUERY_ROOT, activeTimeoutMs] as const,
	detail: (id: string) => [...SESSION_QUERY_ROOT, id] as const,
	transcript: (id: string) => [...SESSION_QUERY_ROOT, id, "transcript"] as const,
	// A sibling of transcript, not a child: invalidating the transcript must not touch it.
	earlierCursorLost: (id: string) => [...SESSION_QUERY_ROOT, id, "earlier-cursor-lost"] as const,
	resources: (id: string) => [...SESSION_QUERY_ROOT, id, "resources"] as const,
	apiRequests: (id: string) => [...SESSION_QUERY_ROOT, id, "api-requests"] as const,
	// A sibling of apiRequests, not a child: a request's tail never changes, so an appended request mustn't refetch it.
	apiRequestMessages: (id: string, requestId: string) =>
		[...SESSION_QUERY_ROOT, id, "api-request-messages", requestId] as const,
	devServers: (id: string) => [...SESSION_QUERY_ROOT, id, "dev-servers"] as const,
	mcpStatus: (id: string) => [...SESSION_QUERY_ROOT, id, "mcp-status"] as const,
	statusInfo: (id: string) => [...SESSION_QUERY_ROOT, id, "status-info"] as const,
	usageStats: (id: string) => [...SESSION_QUERY_ROOT, id, "usage-stats"] as const,
	branches: (id: string) => [...SESSION_QUERY_ROOT, id, "branches"] as const,
	artifacts: (id: string) => [...SESSION_QUERY_ROOT, id, "artifacts"] as const,
	subagents: (id: string) => [...SESSION_QUERY_ROOT, id, "subagents"] as const,
	loops: (id: string) => [...SESSION_QUERY_ROOT, id, "loops"] as const,
	workflows: (id: string) => [...SESSION_QUERY_ROOT, id, "workflows"] as const,
	contextBreakdown: (id: string) => [...SESSION_QUERY_ROOT, id, "context-breakdown"] as const,
	openIn: (id: string) => [...SESSION_QUERY_ROOT, id, "open-in"] as const,
};

/** Single page of recent sessions (no pagination) — for compact previews. */
export const recentSessionsQueryOptions = (limit: number, status: SessionStatusFilter = "active") =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.recent(limit, status),
			queryFn: async ({client}) =>
				withPendingDetaches(
					client,
					await apiFetch(
						`/api/sessions/recent?limit=${limit}${status === "active" ? "" : `&status=${status}`}`,
						RecentSessionsResponse,
					),
				),
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

/**
 * The feed's first page also carries running sessions older than it, which a later
 * page reaches again by mtime; keep each session's first appearance only.
 */
export function dedupeRecentPages<
	Data extends
	{
		pages: readonly
		{
			sessions: readonly
			{
				id: string;
			}[];
		}[];
	},
>(data: Data): Data
{
	const seen = new Set<string>();
	const pages = data.pages.map((page) =>
	{
		const sessions = page.sessions.filter((session) =>
		{
			if (seen.has(session.id)) return false;
			seen.add(session.id);
			return true;
		});
		return sessions.length === page.sessions.length
			? page
			:
				{
					...page,
					sessions,
				};
	});
	return pages.every((page, index) => page === data.pages[index])
		? data
		:
			{
				...data,
				pages,
			};
}

/** Infinite, cursor-paginated recent sessions — for the main sessions list. */
export const recentSessionsInfiniteQueryOptions = (
	limit: number = DEFAULT_RECENT_PAGE_SIZE,
	status: SessionStatusFilter = "active",
) =>
	infiniteQueryOptions(
		{
			queryKey: sessionQueryKeys.recentInfinite(limit, status),
			queryFn: async ({client, pageParam}) =>
			{
				const cursor = pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : "";
				const statusParam = status === "active" ? "" : `&status=${status}`;
				return withPendingDetaches(
					client,
					await apiFetch(
						`/api/sessions/recent?limit=${limit}${cursor}${statusParam}&live=1`,
						RecentSessionsResponse,
					),
				);
			},
			initialPageParam: null as string | null,
			getNextPageParam: (lastPage) => lastPage.nextCursor,
			select: dedupeRecentPages,
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

type RecentListData =
	|
	  {
			sessions: SessionListItem[];
	  }
	|
	  {
			pages: Array<
			{
				sessions: SessionListItem[];
			}>;
	  };

/** Every session in a cached recent list, paged or not, of any status filter; one row per session. */
export function cachedRecentSessions(queryClient: QueryClient): SessionListItem[]
{
	const byId = new Map<string, SessionListItem>();
	for (const [, data] of queryClient.getQueriesData<RecentListData>(
		{
			queryKey: sessionQueryKeys.recentLists(),
		},
	))
	{
		if (data === undefined) continue;
		for (const page of "pages" in data ? data.pages : [data])
		{
			for (const session of page.sessions)
			{
				if (!byId.has(session.id)) byId.set(session.id, session);
			}
		}
	}
	return [...byId.values()];
}

export const groupedSessionsQueryOptions = (perProject: number = SESSION_GROUP_PAGE_SIZE) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.grouped(perProject),
			queryFn: async () => apiFetch(`/api/sessions/grouped?perProject=${perProject}`, GroupedSessionsResponse),
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

export const sessionsByIdsQueryOptions = (ids: readonly string[], status: SessionStatusFilter = "active") =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.byIds(ids, status),
			queryFn: async () =>
				ids.length === 0
					? Promise.resolve([])
					: apiFetch(
							`/api/sessions/lookup?ids=${encodeURIComponent(ids.toSorted().join(","))}${status === "active" ? "" : `&status=${status}`}`,
							SessionsByIdsResponse,
						),
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

export const sessionTitlesQueryOptions = (ids: string[]) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.titles(ids),
			queryFn: async () =>
				apiFetch(`/api/sessions/titles?ids=${encodeURIComponent(ids.join(","))}`, SessionTitlesResponse),
			enabled: ids.length > 0,
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

export const activeSessionsQueryOptions = (activeTimeoutMs?: number) =>
{
	const url =
		activeTimeoutMs === undefined
			? "/api/sessions/active"
			: `/api/sessions/active?activeTimeoutMs=${activeTimeoutMs}`;
	return queryOptions(
		{
			queryKey: sessionQueryKeys.active(activeTimeoutMs),
			queryFn: async () => apiFetch(url, ActiveSessionListResponse),
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);
};

export const sessionDetailQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.detail(id),
			// oxlint-disable-next-line typescript/promise-function-async -- an async wrapper settles detail a tick after the transcript, splitting the session open into extra commits (client-session-open perf ratchet)
			queryFn: () => apiFetch(`/api/sessions/${encodeURIComponent(id)}`, SessionDetailResponse),
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

/** Has the server check `gh` again, and shows the session with the answer. */
export async function refreshGhStatus(queryClient: QueryClient, id: string): Promise<void>
{
	const detail = await apiFetch(`/api/sessions/${encodeURIComponent(id)}?refreshGh=1`, SessionDetailResponse);
	queryClient.setQueryData(sessionDetailQueryOptions(id).queryKey, detail);
}

export const sessionOpenInQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.openIn(id),
			queryFn: async () => apiFetch(`/api/sessions/${encodeURIComponent(id)}/open-in`, SessionOpenInResponse),
		},
	);

/** Reveal the session's own directory in Finder; the server resolves the path from the index. */
export async function openSessionInFinder(sessionId: string): Promise<unknown>
{
	return apiFetch(
		"/api/open-in-finder",
		z
			.object(
				{
					ok: z.literal(true),
				},
			)
			.strict(),
		{
			method: "POST",
			headers:
			{
				"Content-Type": "application/json",
			},
			body: JSON.stringify(
				{
					sessionId,
				},
			),
		},
	);
}

/** The transcript's tail window, as the session page first loads it. */
export async function fetchTranscriptTail(id: string): Promise<TranscriptData>
{
	return apiFetch(`/api/sessions/${encodeURIComponent(id)}/transcript`, TranscriptResponse);
}

/**
 * The transcript as a refetch should find it: the tail window, extended back by earlier pages until it joins the cached
 * window, since `mergeTranscriptData` drops a cached window the tail doesn't reach. Just the tail when nothing is
 * cached, when the chain moved, or when the file no longer holds the cached window's newest row where the pages pass it
 * (it was rewritten).
 */
async function fetchTranscriptJoiningCache(queryClient: QueryClient, id: string): Promise<TranscriptData>
{
	const tail = await fetchTranscriptTail(id);
	const cached = queryClient.getQueryData<TranscriptData>(sessionQueryKeys.transcript(id));
	if (cached === undefined || cached.chainVersion !== tail.chainVersion) return tail;
	const cachedEnd = transcriptEndIndex(cached);
	if (tail.startIndex <= cachedEnd) return tail;
	const newestUuid = cached.records.map(uuidOf).findLast((uuid) => uuid !== undefined);
	if (newestUuid === undefined) return tail;

	let joined = tail;
	let reachesNewest = false;
	while (!reachesNewest || joined.startIndex > cachedEnd)
	{
		if (joined.startIndex <= cached.startIndex) return tail;
		const page = await apiFetch(
			`/api/sessions/${encodeURIComponent(id)}/transcript?before=${joined.startIndex}`,
			TranscriptResponse,
		);
		// A page that moves nothing (the file is gone or was cut short) would keep paging forever.
		if (page.chainVersion !== tail.chainVersion || page.startIndex >= joined.startIndex) return tail;
		reachesNewest ||= page.records.some((record) => uuidOf(record) === newestUuid);
		joined = mergeTranscriptData(joined, page);
	}
	return joined;
}

/** Windows handed to `replaceTranscriptData`, which `structuralSharing` must store as they are instead of merging. */
const transcriptReplacements = new WeakSet<object>();

/**
 * Replace the cached transcript with `data` outright, dropping every cached
 * page. `setQueryData` runs the query's `structuralSharing`, which would merge
 * the old window back in by index, so the replacement is marked for it to skip.
 */
export function replaceTranscriptData(queryClient: QueryClient, id: string, data: TranscriptData): void
{
	transcriptReplacements.add(data);
	queryClient.setQueryData(sessionQueryKeys.transcript(id), data);
}

export const transcriptQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.transcript(id),
			queryFn: async ({client}) => fetchTranscriptJoiningCache(client, id),
			structuralSharing: (oldData, newData) =>
			{
				const refreshed = TranscriptResponse.parse(newData);
				if (oldData === undefined) return refreshed;
				// The CLI rewrote the file below the cached window (upstream re-snapshots by uuid): nothing cached survives.
				if (typeof newData === "object" && newData !== null && transcriptReplacements.has(newData))
					return refreshed;
				const cached = TranscriptResponse.parse(oldData);
				// The index is being rebuilt and hasn't reached this session again; what is loaded still stands.
				if (refreshed.unindexed) return cached;
				// The chain forked or switched branch since the cached pages were
				// served, so their hidden rows are stale: start again from the tail
				// and let scrolling back fetch earlier pages anew (upstream
				// `verify_rewind` → `fetchFullTranscript` + `retireEarlierTranscript`).
				if (refreshed.chainVersion !== cached.chainVersion) return refreshed;
				return mergeTranscriptData(refreshed, cached);
			},
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

/**
 * Whole-session file and link inventory, fetched only once a drawer wants it.
 *
 * `enabled` is the point of the option: the scan reads and processes the entire
 * JSONL, so it must not run for every session the reader merely opens. A live
 * session's appends invalidate this key (see `applySessionLinesAppended`), and
 * because an inactive query is only marked stale, a closed drawer costs
 * nothing -- the refetch happens when it is next open.
 */
export const sessionResourcesQueryOptions = (id: string, enabled: boolean) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.resources(id),
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(id)}/resources`, SessionResourcesResponse),
			enabled,
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

/**
 * The whole session's API request log (CLI 2.1.300+), fetched only once a
 * Request disclosure opens. Appended api-request records invalidate it.
 */
export const sessionApiRequestsQueryOptions = (id: string, enabled: boolean) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.apiRequests(id),
			queryFn: async () => apiFetch(`/api/sessions/${encodeURIComponent(id)}/api-requests`, ApiRequestLogSchema),
			enabled,
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

/**
 * The messages one API request appended (its tail), fetched only once the
 * Request disclosure's Messages section opens. Immutable once logged.
 */
export const sessionApiRequestMessagesQueryOptions = (id: string, requestId: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.apiRequestMessages(id, requestId),
			queryFn: async () =>
				apiFetch(
					`/api/sessions/${encodeURIComponent(id)}/api-requests/${encodeURIComponent(requestId)}`,
					ApiRequestMessagesSchema,
				),
			staleTime: Infinity,
		},
	);

/**
 * "Open dev server" links for the Links pane, fetched only while it is open.
 * Liveness goes stale quickly, so each opening re-probes.
 */
export const sessionDevServersQueryOptions = (id: string, enabled: boolean) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.devServers(id),
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(id)}/dev-servers`, SessionDevServersResponse),
			enabled,
			staleTime: 0,
		},
	);

/** Refetched only when a new full deferred-tools delta lands (`ClaudeEventsProvider`). */
export const sessionMcpStatusQueryOptions = (id: string, enabled: boolean) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.mcpStatus(id),
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(id)}/mcp-status`, SessionMcpStatusResponse),
			enabled,
			staleTime: Infinity,
		},
	);

/** The `/status` card's server inputs, fetched only while a card is mounted. */
export const sessionStatusInfoQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.statusInfo(id),
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(id)}/status-info`, SessionStatusInfoResponse),
			staleTime: 30_000,
		},
	);

/** The `/usage` card's session stats, fetched only while a card is mounted; refetched as the transcript grows. */
export const sessionUsageStatsQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.usageStats(id),
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(id)}/usage-stats`, SessionUsageStatsSchema),
			staleTime: 60_000,
		},
	);

/**
 * What one `fetchEarlierTranscript` call came to, named after upstream's
 * load-earlier outcome notes (`cef1e6037` `fetchEarlierTranscript`).
 */
export type EarlierTranscriptOutcome = "merged" | "nothing_above" | "cursor_lost" | "discarded_in_flight";

/**
 * Pages already on the wire, keyed by session and by the cursor they were
 * asked for. Two independent readers page backwards -- the scroll sentinel at
 * the top of the transcript and a drawer jump walking towards its message --
 * and they read the same window, so without this they would both ask
 * for the same page at the same time. Held per QueryClient so one client's
 * request is never handed to another's cache.
 */
const earlierTranscriptRequests = new WeakMap<QueryClient, Map<string, Promise<EarlierTranscriptOutcome>>>();

function inFlightEarlierPages(queryClient: QueryClient): Map<string, Promise<EarlierTranscriptOutcome>>
{
	const existing = earlierTranscriptRequests.get(queryClient);
	if (existing) return existing;
	const created = new Map<string, Promise<EarlierTranscriptOutcome>>();
	earlierTranscriptRequests.set(queryClient, created);
	return created;
}

type TranscriptWindowKey = Pick<TranscriptData, "startIndex" | "chainVersion">;

/** Names the window a lost cursor stopped paging at; any later window (a landed page, a new chain) pages again. */
function lostCursorMarker(window: TranscriptWindowKey): string
{
	return `${window.chainVersion}:${window.startIndex}`;
}

/**
 * Whether the server holds records before `window` that paging can still
 * reach (upstream `hasEarlierTranscript`): false at the start of the file, and
 * false once this window's cursor was lost for good.
 */
export function hasEarlierTranscript(queryClient: QueryClient, sessionId: string, window: TranscriptWindowKey): boolean
{
	return (
		window.startIndex > 0 &&
		queryClient.getQueryData(sessionQueryKeys.earlierCursorLost(sessionId)) !== lostCursorMarker(window)
	);
}

/** `hasEarlierTranscript` for a component, re-rendering when the cursor is lost (upstream's `AH` bump). */
export function useHasEarlierTranscript(sessionId: string, window: TranscriptWindowKey): boolean
{
	const {data: lost} = useQuery<string>(
		{
			queryKey: sessionQueryKeys.earlierCursorLost(sessionId),
			queryFn: skipToken,
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);
	return window.startIndex > 0 && lost !== lostCursorMarker(window);
}

function uuidOf(record: Record<string, unknown>): string | undefined
{
	const uuid = record["uuid"];
	return typeof uuid === "string" ? uuid : undefined;
}

/**
 * The uuid each session's last landed page was asked before. A page can stop
 * short at a line over the byte budget and hold no cursor row at all, so the
 * window's first cursor row stays the one that page was served for.
 */
const landedEarlierAnchors = new WeakMap<QueryClient, Map<string, string>>();

function landedAnchors(queryClient: QueryClient): Map<string, string>
{
	const existing = landedEarlierAnchors.get(queryClient);
	if (existing) return existing;
	const created = new Map<string, string>();
	landedEarlierAnchors.set(queryClient, created);
	return created;
}

/**
 * The uuid to page before: the first cursor row among the rows no page was
 * asked before yet, else the first uuid of any kind there, since the server
 * resolves any line's uuid. Undefined when those rows are all metadata lines
 * without one.
 */
function earlierAnchor(
	queryClient: QueryClient,
	sessionId: string,
	records: readonly Record<string, unknown>[],
): string | undefined
{
	const landed = landedAnchors(queryClient).get(sessionId);
	const landedAt = landed === undefined ? -1 : records.findIndex((record) => uuidOf(record) === landed);
	const unasked = landedAt === -1 ? records : records.slice(0, landedAt);
	return cursorUuid(unasked) ?? unasked.map(uuidOf).find((uuid) => uuid !== undefined && !uuid.startsWith("client-"));
}

/**
 * The page before `anchor`, or before record `startIndex` when the window has
 * no uuid to ask by or the file no longer has that one. `anchor` comes back
 * undefined when the page was cut by index.
 */
async function fetchPageBefore(
	sessionId: string,
	anchor: string | undefined,
	startIndex: number,
): Promise<
{
	page: TranscriptData;
	anchor: string | undefined;
}>
{
	const url = `/api/sessions/${encodeURIComponent(sessionId)}/transcript`;
	if (anchor !== undefined)
	{
		const page = await apiFetchOptional(`${url}?beforeUuid=${encodeURIComponent(anchor)}`, TranscriptResponse);
		if (page !== null)
		{
			return {
				page,
				anchor,
			};
		}
	}
	return {
		page: await apiFetch(`${url}?before=${startIndex}`, TranscriptResponse),
		anchor: undefined,
	};
}

/**
 * Pull the page of records immediately before the cached window and splice it
 * in, so scrolling back through a long session keeps walking towards its first
 * message. The page is asked for by the uuid of the window's first cursor row,
 * which the server resolves against the file as it is now, or by the window's
 * record index when no uuid can name it. Paging stops for this window
 * (`hasEarlierTranscript` goes false) only when the file holds no page ending
 * at that index. A no-op once there is nothing earlier to reach. Callers that
 * overlap on the same page share one request; each landed page moves the
 * window, so the next call is a fresh request for the page before it.
 */
export async function fetchEarlierTranscript(
	queryClient: QueryClient,
	sessionId: string,
): Promise<EarlierTranscriptOutcome | undefined>
{
	const queryKey = sessionQueryKeys.transcript(sessionId);
	const cached = queryClient.getQueryData<TranscriptData>(queryKey);
	if (!cached || !hasEarlierTranscript(queryClient, sessionId, cached)) return undefined;
	const markLost = (): "cursor_lost" =>
	{
		queryClient.setQueryData(sessionQueryKeys.earlierCursorLost(sessionId), lostCursorMarker(cached));
		return "cursor_lost";
	};

	const cursor = earlierAnchor(queryClient, sessionId, cached.records);

	const inFlight = inFlightEarlierPages(queryClient);
	const key = `${sessionId}:${cursor ?? `#${cached.startIndex}`}`;
	const existing = inFlight.get(key);
	if (existing) return existing;

	const request = fetchPageBefore(sessionId, cursor, cached.startIndex)
		.then(({page, anchor}): EarlierTranscriptOutcome | "moved" | "page-newer" =>
		{
			const current = queryClient.getQueryData<TranscriptData>(queryKey);
			if (!current || current.chainVersion !== cached.chainVersion) return "moved";
			if (anchor === undefined && current.startIndex !== cached.startIndex) return "moved";
			const anchorAt =
				anchor === undefined ? 0 : current.records.findIndex((record) => uuidOf(record) === anchor);
			if (anchorAt === -1) return "moved";
			if (page.chainVersion !== cached.chainVersion) return "page-newer";
			// The file is shorter than the window's index.
			if (anchor === undefined && (page.records.length === 0 || transcriptEndIndex(page) !== cached.startIndex))
				return markLost();
			// The page ends just before the anchor's line as the file is now, so the
			// window is re-keyed from there: rows the cache held ahead of the anchor
			// are either on the page again or gone from the file.
			const rebased: TranscriptData =
			{
				...current,
				records: current.records.slice(anchorAt),
				startIndex: page.startIndex + page.records.length,
				precedingMessageCount:
					page.records.length === 0 ? page.precedingMessageCount : current.precedingMessageCount,
			};
			queryClient.setQueryData<TranscriptData>(queryKey, mergeTranscriptData(rebased, page));
			if (cursor !== undefined) landedAnchors(queryClient).set(sessionId, cursor);
			return page.records.length === 0 ? "nothing_above" : "merged";
		})
		.finally(() =>
		{
			inFlight.delete(key);
		})
		.then(async (outcome): Promise<EarlierTranscriptOutcome> =>
		{
			// A page cut under a different chain or window than the cache's
			// carries the wrong rows, so it is dropped (upstream
			// `discarded_in_flight`). When the cache already moved, page back from
			// its new window; when only the server has, refetch the tail so the
			// cache catches up and scrolling pages again from there.
			if (outcome === "moved")
			{
				await fetchEarlierTranscript(queryClient, sessionId);
				return "discarded_in_flight";
			}
			if (outcome === "page-newer")
			{
				await queryClient.invalidateQueries(
					{
						queryKey,
					},
				);
				return "discarded_in_flight";
			}
			return outcome;
		});
	inFlight.set(key, request);
	return request;
}

/** Page in every earlier transcript page, for a search that has to see the whole session (upstream's find `loadRest`). */
export async function fetchAllEarlierTranscript(queryClient: QueryClient, sessionId: string): Promise<void>
{
	const queryKey = sessionQueryKeys.transcript(sessionId);
	for (;;)
	{
		const before = queryClient.getQueryData<TranscriptData>(queryKey)?.startIndex ?? 0;
		if (before === 0) return;
		await fetchEarlierTranscript(queryClient, sessionId);
		const after = queryClient.getQueryData<TranscriptData>(queryKey)?.startIndex ?? 0;
		if (after >= before) return;
	}
}

const SessionSubagentSchema = z.object(
	{
		id: z.string(),
		sessionId: z.string(),
		projectId: z.string(),
		parentAgentId: z.string().nullable(),
		agentType: z.string().nullable(),
		attributionAgent: z.string().nullable(),
		slug: z.string().nullable(),
		description: z.string().nullable(),
		model: z.string().nullable(),
		startedAt: z.string().nullable(),
		finishedAt: z.string().nullable(),
		slowCommands: z.array(SlowCommandSchema).optional(),
		backgroundTasks: SidechainTasksSchema.optional(),
		taskKind: z.string().nullish(),
		name: z.string().nullish(),
		stopped: z.literal(true).optional(),
		endedAt: z.string().optional(),
		pendingCommand: z.string().nullish(),
		idle: z.boolean().optional(),
		toolCallCount: z.number().optional(),
		latestToolName: z.string().nullish(),
		workflowRunId: z.string().nullish(),
		workflowPhase: z.string().nullish(),
		workflowPhaseIndex: z.number().nullish(),
		workflowIsolation: z.string().nullish(),
		workflowState: z.enum(["done", "failed", "running", "ended"]).optional(),
		workflowAttempt: z.enum(["final", "superseded"]).optional(),
	},
);
export const SessionSubagentsResponse = z.array(SessionSubagentSchema);
export type SessionSubagentsData = z.infer<typeof SessionSubagentsResponse>;

export const sessionSubagentsQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.subagents(id),
			queryFn: async () =>
				apiFetch(`/api/sessions/${encodeURIComponent(id)}/subagents`, SessionSubagentsResponse),
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

export type {SessionWorkflowRun} from "./session-workflow-runs";

/** The response schema loads with the first fetch, so pages without workflows never download it. */
export const sessionWorkflowRunsQueryOptions = (id: string) =>
	queryOptions(
		{
			queryKey: sessionQueryKeys.workflows(id),
			queryFn: async () =>
			{
				const {SessionWorkflowRunsResponse} = await import("./session-workflow-runs");
				return apiFetch(`/api/sessions/${encodeURIComponent(id)}/workflows`, SessionWorkflowRunsResponse);
			},
			staleTime: Infinity,
			gcTime: Infinity,
		},
	);

export const ArchivedMutationResponse = z.object(
	{
		archived: z.boolean(),
	},
);

export const DetachedMutationResponse = z.object(
	{
		detached: z.boolean(),
	},
);

/** Set or clear the app-side archive flag, then refetch every list and the session's detail. */
export async function requestSessionArchived(qc: QueryClient, sessionId: string, archived: boolean): Promise<void>
{
	await apiFetch(
		`/api/sessions/${encodeURIComponent(sessionId)}/archived`,
		ArchivedMutationResponse,
		{
			method: archived ? "PUT" : "DELETE",
		},
	);
	refetchSessionLists(qc);
}

/** Sessions whose detach the server has yet to confirm, held per QueryClient like the lists they are shown in. */
const pendingDetaches = new WeakMap<QueryClient, Set<string>>();

/** A list page with one session shown as detached, or back in its family. */
function withSessionDetached<
	Page extends
	{
		sessions: SessionListItem[];
	},
>(page: Page, sessionId: string, detached: boolean): Page
{
	return {
		...page,
		sessions: page.sessions.map((session) =>
		{
			if (session.id !== sessionId) return session;
			const {detachedFromParentAt = new Date().toISOString(), ...attached} = session;
			return detached
				?
					{
						...attached,
						detachedFromParentAt,
					}
				: attached;
		}),
	};
}

/** A list page as fetched, with every pending detach applied: the server may have read it before saving them. */
function withPendingDetaches(
	qc: QueryClient,
	page: z.infer<typeof RecentSessionsResponse>,
): z.infer<typeof RecentSessionsResponse>
{
	return [...(pendingDetaches.get(qc) ?? [])].reduce(
		(current, sessionId) => withSessionDetached(current, sessionId, true),
		page,
	);
}

/**
 * Show a session as detached, or back in its family, in every cached recent list: the lists that draw families.
 * Drops any list refetch in flight, so the caller must refetch the lists once its request settles.
 */
function setCachedSessionDetached(qc: QueryClient, sessionId: string, detached: boolean): void
{
	// A refetch in flight may have read the lists before the change. The cancel reverts them at once, so it goes first.
	void qc.cancelQueries(
		{
			queryKey: sessionQueryKeys.recentLists(),
		},
	);
	qc.setQueriesData<RecentListData>(
		{
			queryKey: sessionQueryKeys.recentLists(),
		},
		(data) =>
		{
			if (data === undefined) return undefined;
			return "pages" in data
				?
					{
						...data,
						pages: data.pages.map((page) => withSessionDetached(page, sessionId, detached)),
					}
				: withSessionDetached(data, sessionId, detached);
		},
	);
}

/** Move a nested session to the top level for good, then refetch every list and the session's detail. */
export async function requestSessionDetached(qc: QueryClient, sessionId: string): Promise<void>
{
	await apiFetch(
		`/api/sessions/${encodeURIComponent(sessionId)}/detached`,
		DetachedMutationResponse,
		{
			method: "PUT",
		},
	);
	refetchSessionLists(qc);
}

/**
 * Detach a session, showing it at the top level at once, in lists fetched while the request is pending too.
 * When the request fails, the session returns to its family and the error is thrown.
 */
export async function detachSessionAtOnce(qc: QueryClient, sessionId: string): Promise<void>
{
	const pending = pendingDetaches.get(qc) ?? new Set<string>();
	pendingDetaches.set(qc, pending);
	pending.add(sessionId);
	setCachedSessionDetached(qc, sessionId, true);
	try
	{
		await requestSessionDetached(qc, sessionId);
		pending.delete(sessionId);
	}
	catch (error)
	{
		pending.delete(sessionId);
		setCachedSessionDetached(qc, sessionId, false);
		void qc.invalidateQueries(
			{
				queryKey: sessionQueryKeys.recentLists(),
			},
		);
		throw error;
	}
}

function refetchSessionLists(qc: QueryClient): void
{
	for (const queryKey of [
		sessionQueryKeys.all(),
		sessionQueryKeys.recentLists(),
		sessionQueryKeys.groupedLists(),
		sessionQueryKeys.activeLists(),
	])
	{
		void qc.invalidateQueries(
			{
				queryKey,
			},
		);
	}
}
export const RenameSessionBody = z
	.object(
		{
			title: z.string(),
		},
	)
	.strict();
const RenameSessionResponse = z
	.object(
		{
			customTitle: z.string().nullable(),
			title: z.string(),
		},
	)
	.strict();
export const useRenameSessionMutation = (sessionId: string) =>
{
	const qc = useQueryClient();
	return useMutation(
		{
			mutationFn: async (title: string) =>
				apiFetch(
					`/api/sessions/${encodeURIComponent(sessionId)}/title`,
					RenameSessionResponse,
					{
						method: "PUT",
						headers:
						{
							"Content-Type": "application/json",
						},
						body: JSON.stringify(
							{
								title,
							},
						),
					},
				),
			onSuccess: () =>
			{
				for (const queryKey of [
					sessionQueryKeys.all(),
					sessionQueryKeys.recentLists(),
					sessionQueryKeys.groupedLists(),
					sessionQueryKeys.activeLists(),
				])
				{
					void qc.invalidateQueries(
						{
							queryKey,
						},
					);
				}
			},
		},
	);
};

export const SummaryMutationResponse = z.object(
	{
		summary: z.string().nullable(),
	},
);
export const useRequestSummary = (sessionId: string) =>
{
	const qc = useQueryClient();
	return useMutation(
		{
			mutationFn: async () =>
				apiFetch(
					`/api/sessions/${encodeURIComponent(sessionId)}/summary`,
					SummaryMutationResponse,
					{
						method: "POST",
					},
				),
			onSuccess: () =>
			{
				void qc.invalidateQueries(
					{
						queryKey: sessionQueryKeys.detail(sessionId),
					},
				);
			},
		},
	);
};
