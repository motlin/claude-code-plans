import {createServerEntry, createStartHandler, defaultStreamHandler} from "@tanstack/react-start/server";
import {mkdir, readFile} from "node:fs/promises";
import {homedir} from "node:os";
import {join} from "node:path";
import {withClientHangUpLog} from "./lib/client-hang-up";
import {withHeadBodyCancel} from "./lib/head-request";
import {withServerTiming} from "./lib/perf/server-timing";
import {startServerStallLog, trackActivity, withActivityTracking} from "./lib/perf/event-loop-stalls";
import
{
	broadcastScannedSessions,
	closeWatcher,
	createWatcher,
	rebroadcastProjectSessions,
	rebroadcastSessionsById,
	refreshFileContentRoots,
	resolveIgnoredDirNames,
	seedSessionSnapshots,
} from "./lib/watcher";
import
{
	awaitInitialIndexScan,
	getDb,
	getShutdownSignal,
	holdDbUntilInit,
	initDb,
	runInitialScan,
	shutdownDb,
} from "./lib/db";
import {startSweep, stopSweep} from "./lib/active-session-store";
import {startAutoArchive, stopAutoArchive} from "./lib/auto-archive-service";
import {startTurnVerdictWorker} from "./lib/turn-verdict";
import {loadStoredSessionTitles, startSessionTitleWorker} from "./lib/session-title-generator";
import {SESSION_REGISTRY_DIR} from "./lib/session-registry";
import {startSessionRegistryMonitor, stopSessionRegistryMonitor} from "./lib/session-registry-store";
import {persistBridgePushedTitlesTo} from "./lib/bridge-pushed-title-store";
import {persistPendingPlansTo} from "./lib/pending-plan-store";
import {persistPendingQuestionsTo} from "./lib/pending-question-store";
import {startNotificationsSweep, stopNotificationsSweep} from "./lib/notifications-store";
import {startLiveSubagentSweep, stopLiveSubagentSweep} from "./lib/live-subagent-store";
import {DOMAIN_EVENTS, type SessionTranscriptTailsPayload, type SubagentStoppedPayload} from "./lib/hook-events";
import {indexedTranscriptTails} from "./lib/jsonl-append-reader";
import {broadcastSessionUpdated} from "./lib/session-archive";
import {broadcastTyped} from "./lib/sse-broadcast";
import {getCacheDir} from "./lib/db/connection";
import {enableArtifactThumbnailWarming} from "./lib/artifact-thumbnail-warm";
import {initPendingApprovalsCache} from "./lib/db/pending-approvals-cache";
import {startTerminalHostEvents} from "./lib/terminal-host";
import {getHeadlessRegistry, initHeadlessRegistry} from "./lib/headless/registry";
import {resolveFileSearchRoots} from "./lib/config";
import {parseJsonText} from "./lib/json-text";
import type {RecursiveWatcher} from "./lib/recursive-watch";
import {initPrStatusService, stopPrStatusService} from "./lib/pr-status-service";
import {holdRequestsUntil, takeOverServerShutdown} from "./lib/server-shutdown";
import {announceThisDevEnvReady} from "./lib/dev-env-ready-gate";
import {defined} from "./lib/defined";
import {nodeFastModeBlockDependencies} from "./lib/composer-state-server";
import {withShellChinLabels} from "./lib/shell-chin-labels";
import {CONTEXT_MIRROR_DIR} from "./lib/context-breakdown-reader";

const PLANS_DIR = join(homedir(), ".claude", "plans");
const PROJECTS_DIR = join(homedir(), ".claude", "projects");
const COMMANDS_DIR = join(homedir(), ".claude", "commands");
const PLUGINS_DIR = join(homedir(), ".claude", "plugins", "cache");
const TASKS_DIR = join(homedir(), ".claude", "tasks");
const JOBS_DIR = join(homedir(), ".claude", "jobs");
const STATUSLINE_DIR = join(getCacheDir(), "statusline");
const SETTINGS_FILE = join(homedir(), ".claude", "settings.json");

async function readClaudeSettings(): Promise<unknown>
{
	return parseJsonText(await readFile(SETTINGS_FILE, "utf-8"));
}

let stopHerdrEventBridge: (() => void) | null = null;
let stopTurnVerdictWorker: (() => void) | null = null;
let stopSessionTitleWorker: (() => void) | null = null;

let stopStallLog: (() => void) | null = startServerStallLog(import.meta.env.DEV);

// Nothing opens the databases until the previous instance has released them
// and initDb() runs below; requests wait for that instead of failing.
holdDbUntilInit();
let markDatabasesOpened = (): void =>
{
};
const databasesOpened = new Promise<void>((resolve) =>
{
	markDatabasesOpened = resolve;
});

void (async () =>
{
	// Release every long-lived handle startup creates so the process can exit
	// once the HTTP server closes (server/plugins/shutdown.ts runs this), and
	// so a restarted dev server's scan never races this instance's. A shutdown
	// can begin at any point below (a stop right after the first request), so
	// startup checks `stopped()` after every await and starts nothing more.
	const stopping = await takeOverServerShutdown(async () =>
	{
		stopSweep();
		stopAutoArchive();
		stopTurnVerdictWorker?.();
		stopTurnVerdictWorker = null;
		stopSessionTitleWorker?.();
		stopSessionTitleWorker = null;
		stopSessionRegistryMonitor();
		stopNotificationsSweep();
		stopLiveSubagentSweep();
		stopHerdrEventBridge?.();
		stopHerdrEventBridge = null;
		stopPrStatusService();
		// Closing stdin lets each headless CLI finish and exit; a restarted server cannot re-adopt them.
		getHeadlessRegistry().closeAll();
		stopStallLog?.();
		stopStallLog = null;
		await closeWatcher();
		await shutdownDb();
	}).catch((err: unknown) =>
	{
		// A previous instance (a dev worker thread vite never closed) still holds
		// the databases. Opening them beside it would make this instance's scan
		// fail on SQLITE_BUSY, and any request would open them lazily, so end
		// this instance: in a worker, exit() stops only this thread.
		console.error("Server takeover failed; exiting so a restart can start cleanly:", err);
		process.exit(1);
	});
	// A call rather than a property read: the signal aborts during the awaits between checks.
	const stopped = (): boolean => stopping.aborted;
	try
	{
		if (stopped()) return;
		await trackActivity("startup open database", async () =>
		{
			const {index, summaries} = await initDb();
			// Before the snapshots below, which hold displayed titles, and before the first list is served.
			loadStoredSessionTitles(summaries);
			// Before any request is answered, so every later change to a row a page has read is broadcast.
			seedSessionSnapshots(index);
		});
	}
	catch (err)
	{
		console.error("Failed to initialize database:", err);
		return;
	}
	finally
	{
		markDatabasesOpened();
	}
	if (stopped()) return;

	// Live status from the CLI's ~/.claude/sessions registry, re-broadcast as session:updated rows.
	// Started before the slow scans: summaries read it directly, so rows show live state at once.
	startSessionRegistryMonitor(
		{
			onChange: (sessionIds) =>
			{
				rebroadcastSessionsById(sessionIds);
			},
		},
	);

	// Questions and plans sessions proposed before this server started still dock.
	persistPendingQuestionsTo(join(getCacheDir(), "pending-questions.json"));
	persistPendingPlansTo(join(getCacheDir(), "pending-plans.json"));
	// Titles pushed to claude.ai/code before a restart still title their bridged sessions.
	persistBridgePushedTitlesTo(join(getCacheDir(), "bridge-pushed-titles.json"));
	// Headless sessions a previous server owned end with it; stop any CLI it left running.
	await initHeadlessRegistry(join(getCacheDir(), "headless-sessions.json")).catch((err: unknown) =>
	{
		console.error("Failed to recover headless sessions:", err);
	});
	if (stopped()) return;

	try
	{
		await trackActivity("startup pending-approvals scan", async () =>
			initPendingApprovalsCache(getDb().index, getShutdownSignal()),
		);
	}
	catch (err)
	{
		console.error("Failed to initialize pending approvals cache:", err);
	}
	if (stopped()) return;

	// The mod creates its directory on its first write; make it now so the watcher can root there.
	await mkdir(
		CONTEXT_MIRROR_DIR,
		{
			recursive: true,
		},
	).catch(() => {});
	if (stopped()) return;

	let watcher: RecursiveWatcher;
	// The folders the last run indexed; the initial scan resolves them again for projects this index lacks.
	const fileContentRoots = await trackActivity("startup file search roots", async () =>
		resolveFileSearchRoots(getDb().index),
	);
	if (stopped()) return;
	const ignoredDirNames = resolveIgnoredDirNames();
	try
	{
		watcher = await trackActivity("startup watcher", async () =>
			createWatcher(
				[
					PLANS_DIR,
					PROJECTS_DIR,
					COMMANDS_DIR,
					PLUGINS_DIR,
					TASKS_DIR,
					STATUSLINE_DIR,
					JOBS_DIR,
					SESSION_REGISTRY_DIR,
					CONTEXT_MIRROR_DIR,
				],
				PROJECTS_DIR,
				PLANS_DIR,
				STATUSLINE_DIR,
				fileContentRoots,
				JOBS_DIR,
				SESSION_REGISTRY_DIR,
				CONTEXT_MIRROR_DIR,
			),
		);
	}
	catch (err)
	{
		console.error("Failed to create watcher:", err);
		return;
	}
	// The shutdown hook closed whatever watcher existed then, which may predate this one.
	if (stopped())
	{
		await closeWatcher();
		return;
	}

	await trackActivity("startup watcher ready", async () => watcher.whenReady());
	if (stopped()) return;

	try
	{
		await trackActivity("startup initial scan", async () =>
		{
			const scan = runInitialScan(
				async () =>
					trackActivity("startup file search roots", async () => refreshFileContentRoots(getDb().index)),
				ignoredDirNames,
			);
			// The file-content scan after the index scan can take minutes; open pages need the scanned rows now.
			await awaitInitialIndexScan();
			if (!stopped()) broadcastScannedSessions(getDb().index);
			await scan;
		});
	}
	catch (err)
	{
		console.error("Initial scan failed:", err);
	}
	// Everything below starts synchronously, so a shutdown hook that runs later stops it.
	if (stopped()) return;

	const tails = indexedTranscriptTails(getDb().index, performance.timeOrigin);
	if (tails.length > 0)
	{
		broadcastTyped(
			DOMAIN_EVENTS.SESSION_TRANSCRIPT_TAILS,
			{
				tails,
			} satisfies SessionTranscriptTailsPayload,
		);
	}
	startSweep(
		{
			onSleepInterrupted: (sessionId) =>
			{
				broadcastSessionUpdated(getDb().index, sessionId, broadcastTyped);
			},
		},
	);
	startNotificationsSweep();
	// Screenshot newly published HTML artifacts for their gallery covers while their sources still exist.
	enableArtifactThumbnailWarming(getDb().index, getCacheDir());
	startLiveSubagentSweep((node) =>
	{
		broadcastTyped(
			DOMAIN_EVENTS.SUBAGENT_STOPPED,
			{
				sessionId: node.sessionId,
				agentType: node.agentType,
				agentId: node.agentId,
				endedAt: defined(node.endedAt, "a stopped subagent has an end time"),
			} satisfies SubagentStoppedPayload,
		);
	});
	stopHerdrEventBridge = startTerminalHostEvents();
	// Archive inactive sessions: a no-op until the setting leaves its default of Never.
	startAutoArchive();
	// Judge unread sessions' finished turns; one that asks for input moves to Needs input.
	stopTurnVerdictWorker = startTurnVerdictWorker(
		{
			summariesDb: getDb().summaries,
			projectsDir: PROJECTS_DIR,
			onVerdict: (sessionId) =>
			{
				rebroadcastSessionsById(new Set([sessionId]));
			},
		},
	);
	// Title bridged sessions named only by their pane name from their conversation, as claude.ai/code does.
	stopSessionTitleWorker = startSessionTitleWorker(
		{
			summariesDb: getDb().summaries,
			projectsDir: PROJECTS_DIR,
			onTitle: (sessionId) =>
			{
				rebroadcastSessionsById(new Set([sessionId]));
			},
		},
	);
	initPrStatusService(rebroadcastProjectSessions, (url) =>
	{
		broadcastTyped(
			DOMAIN_EVENTS.PR_CHECKS_CHANGED,
			{
				url,
			},
		);
	});
})();

// The default server entry, except that a request whose client is gone is logged by name.
const startEntry = createServerEntry(
	{
		fetch: withClientHangUpLog(createStartHandler(defaultStreamHandler)),
	},
);

export default createServerEntry(
	{
		fetch: holdRequestsUntil(
			databasesOpened,
			withHeadBodyCancel(
				withServerTiming(
					withActivityTracking(
						withShellChinLabels(
							(request): Response | Promise<Response> => startEntry.fetch(request),
							readClaudeSettings,
							nodeFastModeBlockDependencies,
						),
					),
				),
			),
		),
	},
);

// Last statement of the SSR entry: tells the dev server's request gate (holdNitroRequestsUntilReady in
// vite.config.ts) that this environment has loaded. A no-op in production.
announceThisDevEnvReady();
