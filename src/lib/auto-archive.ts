import {and, eq, isNotNull, isNull, lt, notInArray, or} from "drizzle-orm";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import {z} from "zod";
import type {ActiveSessionEntry} from "./active-session-store";
import * as schema from "./db/schema";
import {isLiveSessionState, isRunningBackgroundTask, type SessionSummaryState} from "./session-state";

type IndexDb = BetterSQLite3Database<typeof schema>;

export const DAY_MS = 24 * 60 * 60 * 1000;

interface DueOptions
{
	now: number;
	/** Days without JSONL activity or an unarchive before a session is archived; 0 (Never) archives nothing. */
	days: number;
	/** The JSONL's mtime on disk right now, or null when it can't be read; guards a stale index. */
	fileMtimeMs: (filePath: string) => number | null;
}

export interface SweepOptions extends DueOptions
{
	/** Sessions that must stay unarchived: running, waiting for input, pinned, open or in a live pane. */
	keepIds: ReadonlySet<string>;
	archive: (sessionId: string) => void;
}

/**
 * Every main-thread session (or just `sessionId`) whose last activity (newest JSONL write or
 * unarchive) is older than `days` days, except already archived ones and those with a session still
 * nested under them (an unarchived fork that wasn't detached). Oldest JSONL activity first.
 */
function dueSessionIds(db: IndexDb, {now, days, fileMtimeMs}: DueOptions, sessionId?: string): string[]
{
	if (days <= 0) return [];
	const cutoff = now - days * DAY_MS;
	const archivedIds = db
		.select(
			{
				sessionId: schema.archivedSessions.sessionId,
			},
		)
		.from(schema.archivedSessions);
	const detachedIds = db
		.select(
			{
				sessionId: schema.detachedSessions.sessionId,
			},
		)
		.from(schema.detachedSessions);
	const idsWithNestedSessions = db
		.select(
			{
				sessionId: schema.sessions.forkedFromSessionId,
			},
		)
		.from(schema.sessions)
		.where(
			and(
				// A NULL in the list would make NOT IN match nothing.
				isNotNull(schema.sessions.forkedFromSessionId),
				eq(schema.sessions.isSidechain, 0),
				notInArray(schema.sessions.id, archivedIds),
				notInArray(schema.sessions.id, detachedIds),
			),
		);
	return db
		.select(
			{
				id: schema.sessions.id,
				filePath: schema.sessions.filePath,
			},
		)
		.from(schema.sessions)
		.leftJoin(schema.unarchivedSessions, eq(schema.unarchivedSessions.sessionId, schema.sessions.id))
		.where(
			and(
				lt(schema.sessions.mtimeMs, cutoff),
				or(isNull(schema.unarchivedSessions.unarchivedAt), lt(schema.unarchivedSessions.unarchivedAt, cutoff)),
				eq(schema.sessions.isSidechain, 0),
				notInArray(schema.sessions.id, archivedIds),
				notInArray(schema.sessions.id, idsWithNestedSessions),
				sessionId === undefined ? undefined : eq(schema.sessions.id, sessionId),
			),
		)
		.orderBy(schema.sessions.mtimeMs)
		.all()
		.filter(({filePath}) =>
		{
			const onDisk = fileMtimeMs(filePath);
			return onDisk === null || onDisk < cutoff;
		})
		.map(({id}) => id);
}

/** Archive every due session that nothing keeps. Returns the archived ids, oldest JSONL activity first. */
export function sweepInactiveSessions(db: IndexDb, {keepIds, archive, ...due}: SweepOptions): string[]
{
	const archived = dueSessionIds(db, due).filter((id) => !keepIds.has(id));
	for (const id of archived) archive(id);
	return archived;
}

/** Everything that can keep a session out of the sweep, as each source reports it. */
export interface KeepFacts
{
	pinnedIds: ReadonlySet<string>;
	openIds: ReadonlySet<string>;
	/** The resolved state of each session with a live process or recent activity. */
	states: ReadonlyMap<string, SessionSummaryState>;
	hookEntries: readonly Pick<ActiveSessionEntry, "sessionId" | "backgroundTasks" | "sessionCrons">[];
	/** Sessions in a herdr or tmux pane, or running headless. */
	paneIds: ReadonlySet<string>;
}

/** What keeps one session. */
interface KeepSources
{
	pinned: boolean;
	open: boolean;
	state: SessionSummaryState;
	runningBackgroundTasks: number;
	hasCrons: boolean;
	inPane: boolean;
}

/** What keeps each session, keyed by the id of every session the sweep must leave alone. */
export function collectKeepSources({
	pinnedIds,
	openIds,
	states,
	hookEntries,
	paneIds,
}: KeepFacts): Map<string, KeepSources>
{
	const entries = new Map(hookEntries.map((entry) => [entry.sessionId, entry]));
	const ids = new Set([...pinnedIds, ...openIds, ...states.keys(), ...entries.keys(), ...paneIds]);
	return new Map(
		[...ids].map((id) =>
		{
			const entry = entries.get(id);
			return [
				id,
				{
					pinned: pinnedIds.has(id),
					open: openIds.has(id),
					state: states.get(id) ?? "ended",
					runningBackgroundTasks: entry?.backgroundTasks.filter(isRunningBackgroundTask).length ?? 0,
					hasCrons: (entry?.sessionCrons?.crons.length ?? 0) > 0,
					inPane: paneIds.has(id),
				},
			];
		}),
	);
}

/** Why a due session is kept, in upstream's `autoArchiveHold` vocabulary; `live_pane` is local-only. */
export type AutoArchiveHold =
	|
	  {
			reason: "running" | "pinned" | "on_screen" | "awaiting_input";
	  }
	|
	  {
			reason: "losable_work";
			detail: "background_task";
			count: number;
	  }
	|
	  {
			reason: "losable_work";
			detail: "loop" | "live_pane";
	  };

export interface HoldOptions extends DueOptions
{
	keep: ReadonlyMap<string, KeepSources>;
}

/**
 * Why the sweep leaves `sessionId` alone although it is due, or undefined when it isn't due or
 * nothing keeps it. Several sources pick one reason in upstream's enum order. A waiting session's
 * live process is the wait itself, so it doesn't also count as losable work.
 */
export function autoArchiveHold(
	db: IndexDb,
	sessionId: string,
	{keep, ...due}: HoldOptions,
): AutoArchiveHold | undefined
{
	const sources = keep.get(sessionId);
	if (sources === undefined || dueSessionIds(db, due, sessionId).length === 0) return undefined;
	if (sources.state === "working")
		return {
			reason: "running",
		};
	if (sources.pinned)
		return {
			reason: "pinned",
		};
	if (sources.runningBackgroundTasks > 0)
		return {
			reason: "losable_work",
			detail: "background_task",
			count: sources.runningBackgroundTasks,
		};
	if (sources.hasCrons)
		return {
			reason: "losable_work",
			detail: "loop",
		};
	if (sources.state !== "waiting" && (sources.inPane || isLiveSessionState(sources.state)))
		return {
			reason: "losable_work",
			detail: "live_pane",
		};
	return {
		reason: sources.open ? "on_screen" : "awaiting_input",
	};
}

export interface AutoArchiveRunnerDeps
{
	db: IndexDb;
	now: () => number;
	/** Reads the current setting; re-read after every await so a toggle mid-run wins. */
	readDays: () => number;
	collectKeepIds: () => Promise<ReadonlySet<string>>;
	fileMtimeMs: SweepOptions["fileMtimeMs"];
	archive: SweepOptions["archive"];
}

/**
 * One sweep at a time. Nothing is collected while the setting is Never, and the setting is read
 * again after the kept ids arrive, so turning it off during a run archives nothing.
 */
export function createAutoArchiveRunner(deps: AutoArchiveRunnerDeps):
{
	run: () => Promise<string[]>;
}
{
	let running = false;
	return {
		run: async () =>
		{
			if (running || deps.readDays() <= 0) return [];
			running = true;
			try
			{
				const keepIds = await deps.collectKeepIds();
				// The sweep below is synchronous, so this read is the setting it runs under.
				const days = deps.readDays();
				if (days <= 0) return [];
				return sweepInactiveSessions(
					deps.db,
					{
						now: deps.now(),
						days,
						keepIds,
						fileMtimeMs: deps.fileMtimeMs,
						archive: deps.archive,
					},
				);
			}
			finally
			{
				running = false;
			}
		},
	};
}

const ReportIdSchema = z.string().min(1).max(200);

/**
 * What one tab reports: its browser's pins (localStorage, invisible to the server otherwise) and
 * the sessions the tab has open. Pins are per browser; open sessions are per tab.
 */
export const KeepReportSchema = z.strictObject(
	{
		browserId: ReportIdSchema,
		tabId: ReportIdSchema,
		pinnedIds: z.array(ReportIdSchema).max(5000),
		openIds: z.array(ReportIdSchema).max(100),
	},
);

export type KeepReport = z.infer<typeof KeepReportSchema>;

const PersistedKeepSchema = z.strictObject(
	{
		pins: z.record(z.string(), z.array(z.string())),
		open: z.record(
			z.string(),
			z.strictObject(
				{
					openIds: z.array(z.string()),
					reportedAt: z.number(),
				},
			),
		),
	},
);

type PersistedKeep = z.infer<typeof PersistedKeepSchema>;

/**
 * Sessions browsers ask to keep. A browser's latest pins count until it reports again (a closed
 * browser still pinned them); a tab's open sessions count until `openLeaseMs` after its last
 * report. Both survive a restart.
 */
export function createKeepRegistry({
	now,
	openLeaseMs,
	load,
	save,
}: {
	now: () => number;
	openLeaseMs: number;
	load?: () => unknown;
	save?: (data: PersistedKeep) => void;
})
{
	const pins = new Map<string, readonly string[]>();
	const open = new Map<
		string,
		{
			openIds: readonly string[];
			reportedAt: number;
		}
	>();
	const persisted = PersistedKeepSchema.safeParse(load?.());
	if (persisted.success)
	{
		for (const [browserId, ids] of Object.entries(persisted.data.pins)) pins.set(browserId, ids);
		for (const [tabKey, tab] of Object.entries(persisted.data.open)) open.set(tabKey, tab);
	}

	function pruneExpiredTabs(at: number): void
	{
		for (const [tabKey, tab] of open) if (at - tab.reportedAt > openLeaseMs) open.delete(tabKey);
	}

	return {
		report({browserId, tabId, pinnedIds, openIds}: KeepReport): void
		{
			const at = now();
			pruneExpiredTabs(at);
			pins.set(browserId, pinnedIds);
			open.set(
				JSON.stringify([browserId, tabId]),
				{
					openIds,
					reportedAt: at,
				},
			);
			save?.(
				{
					pins: Object.fromEntries([...pins].map(([id, ids]) => [id, [...ids]])),
					open: Object.fromEntries(
						[...open].map(([tabKey, tab]) => [
							tabKey,
							{
								openIds: [...tab.openIds],
								reportedAt: tab.reportedAt,
							},
						]),
					),
				},
			);
		},
		kept(): Pick<KeepFacts, "pinnedIds" | "openIds">
		{
			const at = now();
			return {
				pinnedIds: new Set([...pins.values()].flat()),
				openIds: new Set(
					[...open.values()]
						.filter((tab) => at - tab.reportedAt <= openLeaseMs)
						.flatMap((tab) => tab.openIds),
				),
			};
		},
	};
}
