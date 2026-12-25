import {readFileSync, renameSync, statSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import {getActiveSessionEntries} from "./active-session-store";
import {autoArchiveHold, collectKeepSources, createKeepRegistry, DAY_MS, type KeepSources} from "./auto-archive";
import type {AutoArchiveHold} from "./auto-archive-hold";
import {readAutoArchiveInactiveDays} from "./config";
import {getCacheDir} from "./db/connection";
import {getPendingApprovals} from "./db/pending-approvals-cache";
import type * as schema from "./db/schema";
import {hmrPersist} from "./hmr-persist";
import {sessionAwaitingPermission} from "./session-permission-wait";
import {getRegistrySessionStates} from "./session-registry-store";
import {resolveMainState, type SessionSummaryState} from "./session-state";
import {getSessionTerminalHosts} from "./session-terminal-hosts";

type IndexDb = BetterSQLite3Database<typeof schema>;

/** Browsers re-report every few minutes; an open session stays kept this long after the last report. */
const OPEN_LEASE_MS = 30 * 60 * 1000;

function keepFile(): string
{
	return join(getCacheDir(), "auto-archive-keep.json");
}

export const keepRegistry = hmrPersist("autoArchiveKeepRegistry", () =>
	createKeepRegistry(
		{
			now: Date.now,
			openLeaseMs: OPEN_LEASE_MS,
			load: () =>
			{
				try
				{
					return JSON.parse(readFileSync(keepFile(), "utf8")) as unknown;
				}
				catch
				{
					return null;
				}
			},
			save: (data) =>
			{
				const file = keepFile();
				const temp = `${file}.${process.pid}.tmp`;
				try
				{
					writeFileSync(temp, JSON.stringify(data));
					renameSync(temp, file);
				}
				catch (err)
				{
					console.error("Failed to save auto-archive keep list:", err);
				}
			},
		},
	),
);

/**
 * What keeps each session the sweeper must leave alone: anything live, waiting, in a terminal pane,
 * pinned or open. `scanned` adds the sessions only the activity scan knows, and overrules the stores' states.
 */
export function currentKeepSources(
	scanned: readonly
	{
		sessionId: string;
		state: SessionSummaryState;
	}[] = [],
): Map<string, KeepSources>
{
	const hookEntries = getActiveSessionEntries();
	const hooks = new Map(hookEntries.map((entry) => [entry.sessionId, entry]));
	const registry = new Map(getRegistrySessionStates().map((live) => [live.sessionId, live]));
	const approvalIds = new Set(getPendingApprovals().map(({sessionId}) => sessionId));
	const states = new Map<string, SessionSummaryState>();
	for (const sessionId of [...hooks.keys(), ...registry.keys()])
	{
		const live = registry.get(sessionId) ?? null;
		const main = resolveMainState(
			{
				hook: hooks.get(sessionId) ?? null,
				registry: live,
			},
		);
		// The CLI flushes a question only once answered, so a registry-tracked session's open one is an orphan.
		const waits = (live === null && approvalIds.has(sessionId)) || sessionAwaitingPermission(sessionId, live);
		states.set(sessionId, waits ? "waiting" : main.state);
	}
	// The scan skips sessions whose project directory it can't find, so it only adds to the stores.
	for (const session of scanned) states.set(session.sessionId, session.state);
	return collectKeepSources(
		{
			...keepRegistry.kept(),
			states,
			hookEntries,
			paneIds: new Set(getSessionTerminalHosts().keys()),
		},
	);
}

export function fileMtimeMs(filePath: string): number | null
{
	try
	{
		return statSync(filePath).mtimeMs;
	}
	catch
	{
		return null;
	}
}

/** Takes the session's indexed JSONL mtime when the caller has it: a fresh one answers without a query. */
export type AutoArchiveHoldLookup = (sessionId: string, mtimeMs?: number) => AutoArchiveHold | undefined;

/** Looks up why each due session is kept, reading the setting and the keep sources once for every lookup. */
export function autoArchiveHoldLookup(db: IndexDb): AutoArchiveHoldLookup
{
	const days = readAutoArchiveInactiveDays();
	if (days <= 0) return () => undefined;
	const keep = currentKeepSources();
	const now = Date.now();
	return (sessionId, mtimeMs) =>
	{
		if (mtimeMs !== undefined && mtimeMs >= now - days * DAY_MS) return undefined;
		return autoArchiveHold(
			db,
			sessionId,
			{
				now,
				days,
				keep,
				fileMtimeMs,
			},
		);
	};
}
