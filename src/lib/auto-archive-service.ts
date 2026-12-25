import {isDeepStrictEqual} from "node:util";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import {scanActiveSessions} from "./active-sessions";
import {createAutoArchiveRunner, type KeepReport} from "./auto-archive";
import {autoArchiveHoldLookup, currentKeepSources, fileMtimeMs, keepRegistry} from "./auto-archive-keep";
import {readAutoArchiveInactiveDays} from "./config";
import {getDb} from "./db";
import type * as schema from "./db/schema";
import {applySessionArchiveAction, broadcastSessionUpdated} from "./session-archive";
import {broadcastTyped} from "./sse-broadcast";

type IndexDb = BetterSQLite3Database<typeof schema>;

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
/** The startup sweep waits for open browsers to reconnect and report their open sessions. */
const STARTUP_DELAY_MS = 5 * 60 * 1000;

/** Record a tab's report, then tell every open page about each session whose auto-archive hold it changed. */
export function reportKeptSessions(
	report: KeepReport,
	db: IndexDb = getDb().index,
	broadcast: (type: string, data: Record<string, unknown>) => void = broadcastTyped,
): void
{
	const before = keepRegistry.kept();
	const holdBefore = autoArchiveHoldLookup(db);
	const candidates = new Set([...before.pinnedIds, ...before.openIds, ...report.pinnedIds, ...report.openIds]);
	const holdsBefore = new Map([...candidates].map((id) => [id, holdBefore(id)]));
	keepRegistry.report(report);
	const holdAfter = autoArchiveHoldLookup(db);
	for (const [sessionId, hold] of holdsBefore)
	{
		if (!isDeepStrictEqual(hold, holdAfter(sessionId))) broadcastSessionUpdated(db, sessionId, broadcast);
	}
}

let runner: ReturnType<typeof createAutoArchiveRunner> | null = null;

function getRunner(): ReturnType<typeof createAutoArchiveRunner>
{
	return (runner ??= createAutoArchiveRunner(
		{
			db: getDb().index,
			now: Date.now,
			readDays: () => readAutoArchiveInactiveDays(),
			collectKeepIds: async () => new Set(currentKeepSources(await scanActiveSessions()).keys()),
			fileMtimeMs,
			archive: (sessionId) =>
			{
				applySessionArchiveAction(
					{
						db: getDb().index,
						sessionId,
						archived: true,
						broadcast: broadcastTyped,
					},
				);
			},
		},
	));
}

/** Sweep now (no-op while the setting is Never or a sweep is running) and log what it archived. */
export async function runAutoArchiveSweep(): Promise<void>
{
	try
	{
		const archived = await getRunner().run();
		if (archived.length > 0) console.log(`Auto-archive: archived ${archived.length} inactive sessions`);
	}
	catch (err)
	{
		console.error("Auto-archive sweep failed:", err);
	}
}

let startupTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;

/** Sweep shortly after startup, then hourly. */
export function startAutoArchive(): void
{
	stopAutoArchive();
	startupTimer = setTimeout(() =>
	{
		void runAutoArchiveSweep();
	}, STARTUP_DELAY_MS);
	startupTimer.unref();
	intervalTimer = setInterval(() =>
	{
		void runAutoArchiveSweep();
	}, SWEEP_INTERVAL_MS);
	intervalTimer.unref();
}

export function stopAutoArchive(): void
{
	if (startupTimer !== null) clearTimeout(startupTimer);
	if (intervalTimer !== null) clearInterval(intervalTimer);
	startupTimer = null;
	intervalTimer = null;
}
