import {createConnection, type Socket} from "node:net";
import type {z} from "zod";
import {createInterface, type Interface as ReadlineInterface} from "node:readline";
import {HERDR_EVENTS} from "../hook-events";
import {hmrDispose, hmrPersist} from "../hmr-persist";
import {broadcastTyped} from "../sse-broadcast";
import {getDb} from "../db";
import
{
	getCurrentSessionMessageIndex,
	linkHerdrTerminalToSession,
	markSessionCompletionUnreviewed,
	pruneHerdrTerminalLinks,
	setHerdrTerminalViewed,
} from "../db/viewed-state";
import {isSessionVisible} from "../session-visibility";
import {getActiveSessionEntries} from "../active-session-store";
import {probeHerdrSocket, type HerdrAvailability} from "./availability";
import {herdrReconnectState} from "./reconnect-state";
import {herdrRequest} from "./client";
import {splitHerdrId} from "./herdr-id";
import {createHerdrPaneDiffer, extractPaneRevision} from "./pane-differ";
import {registerPaneGoneCheck, type PaneGoneCheck} from "./pane-gone";
import {herdrPaneTables, type HerdrPaneState, type HerdrPaneTable} from "./pane-table";
import {getHerdrPanes, type HerdrPaneLink} from "./panes";
import {HerdrSessionSnapshotResultSchema} from "./schema";
import
{
	discoverLiveHerdrServers,
	qualifyHerdrEventData,
	qualifyHerdrPaneState,
	qualifyHerdrTabs,
	setKnownHerdrServers,
	type HerdrServer,
} from "./servers";
import {createHerdrViewedStateTracker, type HerdrViewedStateTrackerDependencies} from "./viewed-state";

const UNPARAMETERIZED_SUBSCRIPTIONS = [
	{
		type: "pane.created",
	},
	{
		type: "pane.closed",
	},
	{
		type: "pane.updated",
	},
	{
		type: "pane.moved",
	},
	{
		type: "pane.exited",
	},
	{
		type: "pane.agent_detected",
	},
	// Tab pushes are only hints: herdr replays them on every subscribe, so the snapshot decides what changed.
	{
		type: "tab.created",
	},
	{
		type: "tab.closed",
	},
	{
		type: "tab.renamed",
	},
] as const;

const TAB_HINT_EVENTS: ReadonlySet<string> = new Set(["tab_created", "tab_closed", "tab_renamed"]);

/** What a tab-change announcement carries per tab. */
interface AnnouncedTab
{
	tabId: string;
	workspaceId: string;
	number: number;
	label: string;
}

/** The pane state plus herdr's tabs, which only the bridge's tab announcements consume. */
type BridgeSnapshot = HerdrPaneState &
{
	tabs?: z.infer<typeof HerdrSessionSnapshotResultSchema>["snapshot"]["tabs"];
};

function subscriptionRequest(paneIds: string[]): string
{
	// herdr 0.8 requires pane_id on each agent-status subscription, so the
	// process-wide stream rebuilds this list from a snapshot on every connect.
	const statusSubscriptions = paneIds.map((paneId) => (
	{
		type: "pane.agent_status_changed",
		pane_id: paneId,
	}));
	return `${JSON.stringify(
		{
			id: "ccp:sub",
			method: "events.subscribe",
			params:
			{
				subscriptions: [...UNPARAMETERIZED_SUBSCRIPTIONS, ...statusSubscriptions],
			},
		},
	)}\n`;
}

const PUSH_EVENT_TO_SSE_EVENT: Readonly<Record<string, string>> =
{
	pane_created: HERDR_EVENTS.PANE_CREATED,
	pane_closed: HERDR_EVENTS.PANE_CLOSED,
	pane_updated: HERDR_EVENTS.PANE_UPDATED,
	pane_moved: HERDR_EVENTS.PANE_MOVED,
	pane_exited: HERDR_EVENTS.PANE_EXITED,
	pane_agent_detected: HERDR_EVENTS.PANE_AGENT_DETECTED,
	pane_agent_status_changed: HERDR_EVENTS.PANE_AGENT_STATUS_CHANGED,
};

const INITIAL_RETRY_DELAY_MS = 250;
const MAXIMUM_RETRY_DELAY_MS = 10_000;
const CHANGE_HINT_RESYNC_DELAY_MS = 250;

type Timer = ReturnType<typeof setTimeout>;

interface BridgeDependencies
{
	/** The named herdr session this bridge serves, whose pushed ids it qualifies; absent or null for the default server. */
	session?: string | null;
	probe: () => Promise<HerdrAvailability>;
	connect: (socketPath: string) => Socket;
	createLineReader: (socket: Socket) => ReadlineInterface;
	/** Ask herdr itself for a snapshot, bypassing the pane table, with ids already qualified. */
	getSnapshot: () => Promise<BridgeSnapshot | null>;
	/** Read the joined pane links, which come from `paneTable` while it is current. */
	getPanes: () => Promise<HerdrPaneLink[]>;
	paneTable: HerdrPaneTable;
	broadcast: (type: string, data: Record<string, unknown>) => void;
	schedule: (callback: () => void, delayMs: number) => Timer;
	cancel: (timer: Timer) => void;
	viewedStateTracker: Pick<ReturnType<typeof createHerdrViewedStateTracker>, "syncPanes" | "handleStatusEvent">;
	/** Report whether this bridge lost herdr and has not yet resubscribed. */
	setReconnecting: (reconnecting: boolean) => void;
}

type IndexDb = ReturnType<typeof getDb>["index"];

/** Viewed-state writes for the herdr tracker, on the process's one index connection. */
export function createHerdrViewedStateDbDependencies(
	getIndex: () => IndexDb,
	isVisible: (sessionId: string) => boolean,
): HerdrViewedStateTrackerDependencies
{
	return {
		isSessionVisible: isVisible,
		linkTerminal: (terminalId, sessionId) =>
		{
			linkHerdrTerminalToSession(getIndex(), terminalId, sessionId);
		},
		pruneTerminalLinks: (sessionId, activeTerminalIds) =>
		{
			pruneHerdrTerminalLinks(getIndex(), sessionId, activeTerminalIds);
		},
		markSessionCompletionUnreviewed: (sessionId) =>
		{
			const index = getIndex();
			markSessionCompletionUnreviewed(index, sessionId, getCurrentSessionMessageIndex(index, sessionId));
		},
		markTerminalUnviewed: (terminalId, sessionId) =>
		{
			setHerdrTerminalViewed(getIndex(), terminalId, sessionId, false);
		},
		markTerminalViewed: (terminalId, sessionId) =>
		{
			setHerdrTerminalViewed(getIndex(), terminalId, sessionId, true);
		},
	};
}

const sharedViewedStateTracker = createHerdrViewedStateTracker(
	createHerdrViewedStateDbDependencies(() => getDb().index, isSessionVisible),
);

function bridgeDependenciesFor(server: HerdrServer): BridgeDependencies
{
	return {
		session: server.session,
		probe: async () => probeHerdrSocket(server.socketPath),
		connect: createConnection,
		createLineReader: (socket) =>
			createInterface(
				{
					input: socket,
				},
			),
		getSnapshot: async () =>
		{
			const response = await herdrRequest(
				{
					id: "ccp:sub-snap",
					method: "session.snapshot",
					params: {},
				},
				undefined,
				server.socketPath,
			);
			if (!response.ok) return null;
			const parsed = HerdrSessionSnapshotResultSchema.safeParse(response.value);
			if (!parsed.success) return null;
			const {workspaces, panes, tabs} = parsed.data.snapshot;
			return {
				...qualifyHerdrPaneState(
					{
						workspaces,
						panes,
					},
					server.session,
				),
				tabs: qualifyHerdrTabs(tabs, server.session),
			};
		},
		getPanes: async () => getHerdrPanes(),
		paneTable: herdrPaneTables.forServer(server.socketPath),
		broadcast: broadcastTyped,
		schedule: setTimeout,
		cancel: clearTimeout,
		// One tracker for every server: each resync hands it the panes of all of them.
		viewedStateTracker: sharedViewedStateTracker,
		setReconnecting: (reconnecting) =>
		{
			herdrReconnectState.set(server.socketPath, reconnecting);
		},
	};
}

function isRecord(value: unknown): value is Record<string, unknown>
{
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseMessage(line: string): Record<string, unknown> | null
{
	try
	{
		const message: unknown = JSON.parse(line);
		return isRecord(message) ? message : null;
	}
	catch
	{
		return null;
	}
}

function isSubscriptionStarted(message: Record<string, unknown>): boolean
{
	const result = message["result"];
	return isRecord(result) && result["type"] === "subscription_started";
}

interface HerdrBridge
{
	stop: () => void;
	/** Settle herdr's not-found answer for a pane the table may still list. */
	isPaneGone: PaneGoneCheck;
}

function createBridge(dependencies: BridgeDependencies): HerdrBridge
{
	let stopped = false;
	// stop() can run while an await is pending; reading through a call keeps flow narrowing from pinning the flag.
	const isStopped = (): boolean => stopped;
	let socket: Socket | null = null;
	let lineReader: ReadlineInterface | null = null;
	let probeRetryTimer: Timer | null = null;
	let reconnectTimer: Timer | null = null;
	let resyncTimer: Timer | null = null;
	let snapshotRetryTimer: Timer | null = null;
	let probeRetryDelayMs = INITIAL_RETRY_DELAY_MS;
	let reconnectDelayMs = INITIAL_RETRY_DELAY_MS;
	let snapshotRetryDelayMs = INITIAL_RETRY_DELAY_MS;
	let reconnectPending = false;
	let resyncRunning = false;
	let resyncAgain = false;
	// Set from losing herdr until a resubscribe starts; a deliberate resubscribe never sets it.
	let lostHerdr = false;
	let socketPath = "";
	// herdr replays pane_created for every existing pane on each subscribe, so
	// the bridge must remember what it has already announced across reconnects
	// or each replay triggers a reconnect that triggers the next replay.
	const paneDiffer = createHerdrPaneDiffer();
	// Panes herdr called not found and its snapshot omits. The differ still knows them, so it takes their
	// return for a replay; for these a replay asks the snapshot, which alone decides whether they are back.
	const gonePanes = new Set<string>();
	const {paneTable} = dependencies;
	const session = dependencies.session ?? null;
	// The tabs last seen in a snapshot; the first snapshot records them without announcing.
	let knownTabs: string | null = null;

	const announceTabChanges = (snapshot: BridgeSnapshot): void =>
	{
		if (snapshot.tabs === undefined) return;
		const tabs: AnnouncedTab[] = snapshot.tabs.map((tab) => (
		{
			tabId: tab.tab_id,
			workspaceId: tab.workspace_id,
			number: tab.number,
			label: tab.label,
		}));
		const signature = JSON.stringify(tabs);
		const previous = knownTabs;
		knownTabs = signature;
		if (previous !== null && previous !== signature)
			dependencies.broadcast(
				HERDR_EVENTS.TABS_CHANGED,
				{
					tabs,
				},
			);
	};

	/**
	 * Seed the pane table from herdr. Returns the snapshot, or null after
	 * invalidating the table so readers stop trusting state herdr could not confirm.
	 */
	const reseedPaneTable = async (): Promise<HerdrPaneState | null> =>
	{
		const snapshot = await dependencies.getSnapshot();
		if (isStopped()) return null;
		if (snapshot === null)
		{
			paneTable.invalidate();
		}
		else
		{
			paneTable.seed(snapshot);
			for (const pane of snapshot.panes) gonePanes.delete(pane.pane_id);
			announceTabChanges(snapshot);
		}
		return snapshot;
	};

	// A hint resync also reconciles the table with a fresh snapshot: herdr
	// replays old status and move events on resubscribe, which carry no
	// revision to reject them by, so pushed state alone can drift.
	const runResync = async (reconcile: boolean): Promise<void> =>
	{
		if (stopped || resyncRunning)
		{
			if (!stopped) resyncAgain = true;
			return;
		}

		resyncRunning = true;
		try
		{
			if (reconcile) await reseedPaneTable();
			if (isStopped()) return;
			const panes = await dependencies.getPanes();
			if (!isStopped())
			{
				try
				{
					await dependencies.viewedStateTracker.syncPanes(panes);
				}
				catch (error)
				{
					console.error(`herdr resync failed to sync viewed state for ${panes.length} panes`, error);
				}
				if (!isStopped() && paneDiffer.shouldBroadcastSnapshot(panes))
				{
					dependencies.broadcast(
						HERDR_EVENTS.PANES_SNAPSHOT,
						{
							panes,
						},
					);
				}
			}
		}
		catch (error)
		{
			console.error("herdr resync failed to list panes", error);
		}
		finally
		{
			resyncRunning = false;
		}

		if (resyncAgain && !isStopped())
		{
			resyncAgain = false;
			scheduleHintResync();
		}
	};

	const scheduleHintResync = (): void =>
	{
		if (stopped || reconnectPending) return;
		if (resyncRunning)
		{
			resyncAgain = true;
			return;
		}
		if (resyncTimer) return;
		resyncTimer = dependencies.schedule(() =>
		{
			resyncTimer = null;
			void runResync(true);
		}, CHANGE_HINT_RESYNC_DELAY_MS);
	};

	const isPaneGone: PaneGoneCheck = async (paneId) =>
	{
		// While herdr is lost no push would keep a reseeded table current; the resubscribe reseeds it.
		if (stopped || lostHerdr) return false;
		const snapshot = await reseedPaneTable();
		if (snapshot === null) return false;
		const gone = !snapshot.panes.some((pane) => pane.pane_id === paneId);
		if (gone) gonePanes.add(paneId);
		await runResync(false);
		return gone;
	};

	const connect = (paneIds: string[]): void =>
	{
		if (stopped) return;
		reconnectPending = false;

		const nextSocket = dependencies.connect(socketPath);
		const nextLineReader = dependencies.createLineReader(nextSocket);
		socket = nextSocket;
		lineReader = nextLineReader;

		const scheduleReconnect = (): void =>
		{
			if (stopped || reconnectPending || socket !== nextSocket) return;
			reconnectPending = true;
			// The resubscribe reseeds and resyncs, so a pending hint resync is redundant.
			if (resyncTimer)
			{
				dependencies.cancel(resyncTimer);
				resyncTimer = null;
			}
			nextLineReader.close();
			nextSocket.destroy();
			socket = null;
			lineReader = null;
			reconnectTimer = dependencies.schedule(() =>
			{
				reconnectTimer = null;
				void openSubscription();
			}, reconnectDelayMs);
			reconnectDelayMs = Math.min(reconnectDelayMs * 2, MAXIMUM_RETRY_DELAY_MS);
		};

		nextSocket.once("connect", () =>
		{
			if (stopped || socket !== nextSocket) return;
			reconnectDelayMs = INITIAL_RETRY_DELAY_MS;
			nextSocket.write(subscriptionRequest(paneIds));
		});
		// Keep the error listener for the socket's whole life: herdr hanging up can surface as several errors
		// (ECONNRESET, then EPIPE from a pending write), and an error with no listener crashes the process.
		// Every socket error is an ordinary disconnect; scheduleReconnect ignores all but the first.
		// Losing herdr (unlike a deliberate resubscribe) means pushes stop, so the table is no longer current.
		const handleDisconnect = (): void =>
		{
			if (stopped || reconnectPending || socket !== nextSocket) return;
			paneTable.invalidate();
			if (!lostHerdr)
			{
				lostHerdr = true;
				dependencies.setReconnecting(true);
			}
			scheduleReconnect();
		};
		nextSocket.on("error", handleDisconnect);
		nextSocket.once("close", handleDisconnect);
		// A readline interface re-emits its input's errors on itself, and an emitter with no error listener throws,
		// so without this a write EPIPE escapes as an uncaughtException before the socket listener above ever runs.
		nextLineReader.on("error", handleDisconnect);

		nextLineReader.on("line", (line) =>
		{
			if (stopped || line.trim() === "") return;
			const message = parseMessage(line);
			if (!message) return;
			if (isSubscriptionStarted(message))
			{
				if (lostHerdr)
				{
					lostHerdr = false;
					dependencies.setReconnecting(false);
				}
				return;
			}

			const pushedEvent = message["event"];
			const rawData = message["data"];
			if (typeof pushedEvent !== "string" || !isRecord(rawData)) return;
			const data = qualifyHerdrEventData(rawData, session);

			if (TAB_HINT_EVENTS.has(pushedEvent))
			{
				scheduleHintResync();
				return;
			}

			const sseEvent = PUSH_EVENT_TO_SSE_EVENT[pushedEvent];
			if (!sseEvent) return;
			if (pushedEvent === "pane_agent_status_changed")
			{
				dependencies.viewedStateTracker.handleStatusEvent(data).catch((error: unknown) =>
				{
					console.error(
						`herdr status event failed to update viewed state for pane ${String(data["pane_id"])}`,
						error,
					);
				});
			}

			if (pushedEvent === "pane_created" || pushedEvent === "pane_closed")
			{
				const pane = extractPaneRevision(data);
				if (pane)
				{
					const changed =
						pushedEvent === "pane_created"
							? paneDiffer.recordCreated(pane)
							: paneDiffer.recordClosed(pane.paneId);
					if (!changed)
					{
						if (pushedEvent === "pane_created" && gonePanes.has(pane.paneId)) scheduleHintResync();
						return;
					}
					paneTable.apply(pushedEvent, data);
					dependencies.broadcast(sseEvent, data);
					// Reconnect to rebuild the pane-scoped agent-status subscriptions.
					scheduleReconnect();
					return;
				}
				// Without a pane id the subscription list cannot change; a resync is
				// enough and, unlike a reconnect, cannot fuel a replay loop.
				paneTable.apply(pushedEvent, data);
				dependencies.broadcast(sseEvent, data);
				scheduleHintResync();
				return;
			}

			if (pushedEvent === "pane_updated")
			{
				const pane = extractPaneRevision(data);
				if (pane && !paneDiffer.recordUpdated(pane))
				{
					if (gonePanes.has(pane.paneId)) scheduleHintResync();
					return;
				}
			}

			paneTable.apply(pushedEvent, data);
			dependencies.broadcast(sseEvent, data);
			scheduleHintResync();
		});
	};

	const subscribeFromSnapshot = async (snapshot: HerdrPaneState | null): Promise<void> =>
	{
		const panes = (snapshot?.panes ?? []).map((pane) => (
		{
			paneId: pane.pane_id,
			revision: pane.revision,
		}));
		paneDiffer.seedKnownPanes(panes);
		// Seed terminalId-keyed transition state before subscribing. Otherwise a
		// fast done→idle push could arrive before its paneId→terminalId mapping.
		await runResync(false);
		if (isStopped()) return;
		// herdr subscribes by its own pane ids, not ccp's qualified ones.
		connect(panes.map((pane) => splitHerdrId(pane.paneId).id));
		// Without a snapshot the subscription carries no pane-scoped status streams,
		// so keep retrying the snapshot rather than waiting for a pane create or close.
		if (snapshot === null) scheduleSnapshotRetry();
		else snapshotRetryDelayMs = INITIAL_RETRY_DELAY_MS;
	};

	const cancelSnapshotRetry = (): void =>
	{
		if (!snapshotRetryTimer) return;
		dependencies.cancel(snapshotRetryTimer);
		snapshotRetryTimer = null;
	};

	const scheduleSnapshotRetry = (): void =>
	{
		if (stopped) return;
		cancelSnapshotRetry();
		snapshotRetryTimer = dependencies.schedule(() =>
		{
			snapshotRetryTimer = null;
			void retrySnapshot();
		}, snapshotRetryDelayMs);
		snapshotRetryDelayMs = Math.min(snapshotRetryDelayMs * 2, MAXIMUM_RETRY_DELAY_MS);
	};

	// Retry only the snapshot, and resubscribe only once it succeeds: a resubscribe
	// makes herdr replay its history, so it must never run on a failed attempt.
	const retrySnapshot = async (): Promise<void> =>
	{
		const subscribedSocket = socket;
		if (stopped || reconnectPending || subscribedSocket === null) return;
		const snapshot = await reseedPaneTable();
		// A reconnect started meanwhile drops this socket and takes its own snapshot.
		if (isStopped() || socket !== subscribedSocket) return;
		if (snapshot === null)
		{
			scheduleSnapshotRetry();
			return;
		}
		// A deliberate resubscribe: drop the socket first so its close is not a disconnect.
		socket = null;
		lineReader?.close();
		lineReader = null;
		subscribedSocket.destroy();
		await subscribeFromSnapshot(snapshot);
	};

	const openSubscription = async (): Promise<void> =>
	{
		if (stopped) return;
		cancelSnapshotRetry();
		// One snapshot per (re)subscribe seeds the pane table, the replay
		// differ, and the pane-scoped status subscriptions.
		const snapshot = await reseedPaneTable();
		if (isStopped()) return;
		await subscribeFromSnapshot(snapshot);
	};

	const probeAndOpenSubscription = async (): Promise<void> =>
	{
		const availability = await dependencies.probe();
		if (stopped) return;
		if (!availability.available)
		{
			probeRetryTimer = dependencies.schedule(() =>
			{
				probeRetryTimer = null;
				void probeAndOpenSubscription();
			}, probeRetryDelayMs);
			probeRetryDelayMs = Math.min(probeRetryDelayMs * 2, MAXIMUM_RETRY_DELAY_MS);
			return;
		}

		socketPath = availability.socketPath;
		void openSubscription();
	};

	void probeAndOpenSubscription();

	const stop = (): void =>
	{
		if (stopped) return;
		stopped = true;
		if (probeRetryTimer) dependencies.cancel(probeRetryTimer);
		if (reconnectTimer) dependencies.cancel(reconnectTimer);
		if (resyncTimer) dependencies.cancel(resyncTimer);
		cancelSnapshotRetry();
		lineReader?.close();
		socket?.destroy();
		paneTable.invalidate();
		if (lostHerdr)
		{
			lostHerdr = false;
			dependencies.setReconnecting(false);
		}
		probeRetryTimer = null;
		reconnectTimer = null;
		resyncTimer = null;
		lineReader = null;
		socket = null;
	};

	return {
		stop,
		isPaneGone,
	};
}

const DISCOVERY_INTERVAL_MS = 5000;

interface BridgeManagerDependencies
{
	discover: () => readonly HerdrServer[];
	isLive: (server: HerdrServer) => Promise<boolean>;
	/** Start one server's bridge; the returned stop also drops that server's pane table. */
	startBridge: (server: HerdrServer) => () => void;
	/** Publish the live servers for fresh reads and write routing; null means none was found. */
	setKnownServers: (servers: readonly HerdrServer[] | null) => void;
	schedule: (callback: () => void, delayMs: number) => Timer;
	cancel: (timer: Timer) => void;
	intervalMs: number;
}

/**
 * Keep one event bridge per live herdr server: the default one plus every
 * named session (`herdr --session <name>`), rediscovered on an interval so a
 * session started or stopped later is picked up or dropped. Only live servers
 * get a bridge, so a stopped session's leftover socket never holds the merged
 * pane table out of date.
 */
function createBridgeManager(dependencies: BridgeManagerDependencies): () => void
{
	let stopped = false;
	const isStopped = (): boolean => stopped;
	let timer: Timer | null = null;
	const bridges = new Map<string, () => void>();

	const reconcile = async (): Promise<void> =>
	{
		const servers = dependencies.discover();
		const liveness = await Promise.all(servers.map(async (server) => dependencies.isLive(server)));
		if (isStopped()) return;
		const live = servers.filter((_server, index) => liveness[index]);
		const liveSockets = new Set(live.map((server) => server.socketPath));
		for (const [socketPath, stopBridge] of bridges)
		{
			if (liveSockets.has(socketPath)) continue;
			bridges.delete(socketPath);
			stopBridge();
		}
		for (const server of live)
		{
			if (!bridges.has(server.socketPath)) bridges.set(server.socketPath, dependencies.startBridge(server));
		}
		dependencies.setKnownServers(live.length === 0 ? null : live);
	};

	const tick = async (): Promise<void> =>
	{
		try
		{
			await reconcile();
		}
		catch (error)
		{
			console.error("herdr server discovery failed", error);
		}
		if (isStopped()) return;
		timer = dependencies.schedule(() =>
		{
			timer = null;
			void tick();
		}, dependencies.intervalMs);
	};

	void tick();

	return () =>
	{
		if (stopped) return;
		stopped = true;
		if (timer) dependencies.cancel(timer);
		timer = null;
		for (const stopBridge of bridges.values()) stopBridge();
		bridges.clear();
		dependencies.setKnownServers(null);
	};
}

const defaultManagerDependencies: BridgeManagerDependencies =
{
	discover: () => discoverLiveHerdrServers(getActiveSessionEntries().map((entry) => entry.herdrSocketPath)),
	isLive: async (server) => (await probeHerdrSocket(server.socketPath)).available,
	startBridge: (server) =>
	{
		const bridge = createBridge(bridgeDependenciesFor(server));
		const unregisterPaneGoneCheck = registerPaneGoneCheck(server.socketPath, bridge.isPaneGone);
		return () =>
		{
			unregisterPaneGoneCheck();
			bridge.stop();
			herdrPaneTables.remove(server.socketPath);
		};
	},
	setKnownServers: (servers) =>
	{
		setKnownHerdrServers(servers === null ? null : [...servers]);
	},
	schedule: setTimeout,
	cancel: clearTimeout,
	intervalMs: DISCOVERY_INTERVAL_MS,
};

interface BridgeState
{
	stop: (() => void) | null;
}

const bridgeState = hmrPersist<BridgeState>("herdrEventBridge", () => (
{
	stop: null,
}));
/** The bridge this module instance started; other dev instances share `bridgeState` but must not stop it. */
let startedHere: (() => void) | null = null;

/** Start the process-wide herdr-to-SSE event bridges, one per live herdr server. */
export function startHerdrEventBridge(): () => void
{
	if (bridgeState.stop) return bridgeState.stop;

	const stopManager = createBridgeManager(defaultManagerDependencies);
	const stop = () =>
	{
		stopManager();
		if (bridgeState.stop === stop) bridgeState.stop = null;
	};
	bridgeState.stop = stop;
	startedHere = stop;
	return stop;
}

hmrDispose(() =>
{
	startedHere?.();
});

export const __testing =
{
	createBridge,
	createBridgeManager,
	subscriptionRequest,
};
