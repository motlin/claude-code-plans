import {EventEmitter} from "node:events";
import {mkdtempSync, rmSync} from "node:fs";
import {createConnection, createServer, type Server, type Socket} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createInterface, type Interface as ReadlineInterface} from "node:readline";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import type {ActiveSessionEntry} from "../src/lib/active-session-store";
import {HERDR_EVENTS} from "../src/lib/hook-events";
import {createHerdrPaneTable, type HerdrPaneState} from "../src/lib/herdr/pane-table";
import {linkHerdrPanes} from "../src/lib/herdr/panes";
import type {PaneRevision} from "../src/lib/herdr/pane-differ";
import {__testing} from "../src/lib/herdr/subscribe";
import {answerHerdrLine, refusalMessage} from "./helpers/strict-herdr";

class FakeSocket extends EventEmitter
{
	readonly writes: string[] = [];
	destroyedByBridge = false;

	write(value: string): boolean
	{
		this.writes.push(value);
		// The bridge ignores error lines, so a refused subscription would only look like a silent stream.
		const refusal = refusalMessage(JSON.parse(value));
		if (refusal !== null) throw new Error(refusal);
		return true;
	}

	destroy(): this
	{
		this.destroyedByBridge = true;
		return this;
	}
}

class FakeLineReader extends EventEmitter
{
	closed = false;

	send(message: object): void
	{
		this.emit("line", JSON.stringify(message));
	}

	close(): void
	{
		this.closed = true;
	}
}

interface Broadcast
{
	type: string;
	data: Record<string, unknown>;
}

async function available()
{
	return Promise.resolve(
		{
			available: true as const,
			socketPath: "/test/herdr.sock",
			version: "0.8.0-test",
			protocol: 100,
		},
	);
}

async function unavailable()
{
	return Promise.resolve(
		{
			available: false as const,
			socketPath: "/test/herdr.sock",
			reason: "no-socket" as const,
		},
	);
}

function wirePane(paneId: string, revision: number, agentStatus = "idle"): HerdrPaneState["panes"][number]
{
	const workspaceId = paneId.split(":")[0] ?? paneId;
	return {
		pane_id: paneId,
		terminal_id: `terminal-${paneId}`,
		workspace_id: workspaceId,
		tab_id: `${workspaceId}:t1`,
		focused: false,
		agent: "claude",
		agent_status: agentStatus,
		revision,
	};
}

function paneState(panes: PaneRevision[]): HerdrPaneState
{
	return {
		workspaces: [],
		panes: panes.map(({paneId, revision}) => wirePane(paneId, revision ?? 0)),
	};
}

type BridgeDependencies = Parameters<typeof __testing.createBridge>[0];
type Tracker = BridgeDependencies["viewedStateTracker"];

/** Hook entries linking one session to each of the two panes `linkHerdrPanes` is given. */
const ENTRIES = ["w1:p1", "w1:p2"].map((herdrPane): ActiveSessionEntry => (
{
	sessionId: `session-${herdrPane}`,
	state: "idle",
	cwd: "/tmp/test/project",
	model: "claude-test-model",
	startedAt: 0,
	lastActivity: 0,
	claudeEnv: {},
	tmuxPane: "",
	tmuxServerSocket: "",
	herdrPane,
	herdrWorkspace: "w1",
	herdrSocketPath: "",
	lastSubagentActivityAt: null,
	backgroundTasks: [],
}));

async function flushPromises(): Promise<void>
{
	for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

function viewedStateTracker()
{
	return {
		syncPanes: vi.fn<Tracker["syncPanes"]>(async () => {}),
		handleStatusEvent: vi.fn<Tracker["handleStatusEvent"]>(async () => {}),
	};
}

describe("herdr event bridge", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
	});

	afterEach(() =>
	{
		vi.useRealTimers();
	});

	it("retries unavailable probes with capped exponential backoff and recovers", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const scheduledDelays: number[] = [];
		const getPanes = vi.fn<BridgeDependencies["getPanes"]>(async () => Promise.resolve([]));
		const broadcasts: Broadcast[] = [];
		const expectedBackoffs = [250, 500, 1_000, 2_000, 4_000, 8_000, 10_000, 10_000];
		let probeAttempts = 0;
		const probe = vi.fn<BridgeDependencies["probe"]>(async () =>
		{
			probeAttempts += 1;
			return probeAttempts <= expectedBackoffs.length ? unavailable() : available();
		});

		const {stop} = __testing.createBridge(
			{
				probe,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "workspace-100:pane-100",
								revision: 0,
							},
						]),
					),
				getPanes,
				paneTable: createHerdrPaneTable(),
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: (callback, delayMs) =>
				{
					scheduledDelays.push(delayMs);
					return setTimeout(callback, delayMs);
				},
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();

		for (const delayMs of expectedBackoffs) await vi.advanceTimersByTimeAsync(delayMs);

		expect(
			{
				probeCalls: probe.mock.calls,
				scheduledDelays,
				socketCount: sockets.length,
				getPanesCalls: getPanes.mock.calls,
				broadcasts,
			},
		).toStrictEqual(
			{
				probeCalls: [[], [], [], [], [], [], [], [], []],
				scheduledDelays: expectedBackoffs,
				socketCount: 1,
				getPanesCalls: [[]],
				broadcasts: [
					{
						type: HERDR_EVENTS.PANES_SNAPSHOT,
						data:
						{
							panes: [],
						},
					},
				],
			},
		);
		stop();
	});

	it("cancels an unavailable probe retry during teardown", async () =>
	{
		const scheduledDelays: number[] = [];
		const probe = vi.fn<BridgeDependencies["probe"]>(unavailable);
		const cancel = vi.fn<BridgeDependencies["cancel"]>((timer) =>
		{
			clearTimeout(timer);
		});

		const {stop} = __testing.createBridge(
			{
				probe,
				connect: () => new FakeSocket() as unknown as Socket,
				createLineReader: () => new FakeLineReader() as unknown as ReadlineInterface,
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "workspace-100:pane-100",
								revision: 0,
							},
						]),
					),
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: (callback, delayMs) =>
				{
					scheduledDelays.push(delayMs);
					return setTimeout(callback, delayMs);
				},
				cancel,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();

		stop();
		await vi.advanceTimersByTimeAsync(10_000);

		expect(
			{
				probeCalls: probe.mock.calls,
				scheduledDelays,
				cancelCallCount: cancel.mock.calls.length,
			},
		).toStrictEqual(
			{
				probeCalls: [[]],
				scheduledDelays: [250],
				cancelCallCount: 1,
			},
		);
	});

	it("uses dot subscriptions, maps snake-case pushes, and coalesces snapshot resyncs", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const broadcasts: Broadcast[] = [];
		const getPanes = vi.fn<BridgeDependencies["getPanes"]>(async () => Promise.resolve([]));
		const tracker = viewedStateTracker();
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "workspace-100:pane-100",
								revision: 0,
							},
						]),
					),
				getPanes,
				paneTable: createHerdrPaneTable(),
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: tracker,
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();

		const socket = sockets[0]!;
		const lineReader = lineReaders[0]!;
		socket.emit("connect");
		await flushPromises();
		lineReader.send(
			{
				id: "ccp:sub",
				result:
				{
					type: "subscription_started",
				},
			},
		);
		// Replayed create for the already-subscribed pane and a close for an
		// unknown pane are both deduplicated away.
		lineReader.send(
			{
				event: "pane_created",
				data:
				{
					pane_id: "workspace-100:pane-100",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_closed",
				data:
				{
					pane_id: "workspace-100:pane-200",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_updated",
				data:
				{
					pane_id: "workspace-100:pane-300",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_moved",
				data:
				{
					pane_id: "workspace-100:pane-400",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_exited",
				data:
				{
					pane_id: "workspace-100:pane-500",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_agent_detected",
				data:
				{
					pane_id: "workspace-100:pane-600",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_agent_status_changed",
				data:
				{
					pane_id: "workspace-100:pane-700",
				},
			},
		);
		lineReader.send(
			{
				event: "pane_focused",
				data:
				{
					pane_id: "workspace-100:pane-800",
				},
			},
		);
		await flushPromises();

		expect(
			{
				writes: socket.writes,
				broadcasts,
				getPanesCalls: getPanes.mock.calls,
				syncedPanes: tracker.syncPanes.mock.calls,
				statusEvents: tracker.handleStatusEvent.mock.calls,
			},
		).toStrictEqual(
			{
				writes: [
					'{"id":"ccp:sub","method":"events.subscribe","params":{"subscriptions":[{"type":"pane.created"},{"type":"pane.closed"},{"type":"pane.updated"},{"type":"pane.moved"},{"type":"pane.exited"},{"type":"pane.agent_detected"},{"type":"tab.created"},{"type":"tab.closed"},{"type":"tab.renamed"},{"type":"pane.agent_status_changed","pane_id":"workspace-100:pane-100"}]}}\n',
				],
				broadcasts: [
					{
						type: HERDR_EVENTS.PANES_SNAPSHOT,
						data:
						{
							panes: [],
						},
					},
					{
						type: HERDR_EVENTS.PANE_UPDATED,
						data:
						{
							pane_id: "workspace-100:pane-300",
						},
					},
					{
						type: HERDR_EVENTS.PANE_MOVED,
						data:
						{
							pane_id: "workspace-100:pane-400",
						},
					},
					{
						type: HERDR_EVENTS.PANE_EXITED,
						data:
						{
							pane_id: "workspace-100:pane-500",
						},
					},
					{
						type: HERDR_EVENTS.PANE_AGENT_DETECTED,
						data:
						{
							pane_id: "workspace-100:pane-600",
						},
					},
					{
						type: HERDR_EVENTS.PANE_AGENT_STATUS_CHANGED,
						data:
						{
							pane_id: "workspace-100:pane-700",
						},
					},
				],
				getPanesCalls: [[]],
				syncedPanes: [[[]]],
				statusEvents: [
					[
						{
							pane_id: "workspace-100:pane-700",
						},
					],
				],
			},
		);

		await vi.advanceTimersByTimeAsync(249);
		expect(getPanes.mock.calls).toStrictEqual([[]]);
		await vi.advanceTimersByTimeAsync(1);
		// The coalesced resync runs but its payload is unchanged, so the
		// identical snapshot is not rebroadcast.
		expect(
			{
				getPanesCalls: getPanes.mock.calls,
				lastBroadcast: broadcasts.at(-1),
			},
		).toStrictEqual(
			{
				getPanesCalls: [[], []],
				lastBroadcast:
				{
					type: HERDR_EVENTS.PANE_AGENT_STATUS_CHANGED,
					data:
					{
						pane_id: "workspace-100:pane-700",
					},
				},
			},
		);
		stop();
	});

	it("reconnects with capped exponential backoff and resets after a connection", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const scheduledDelays: number[] = [];
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "workspace-100:pane-100",
								revision: 0,
							},
						]),
					),
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: (callback, delayMs) =>
				{
					scheduledDelays.push(delayMs);
					return setTimeout(callback, delayMs);
				},
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();

		const expectedBackoffs = [250, 500, 1_000, 2_000, 4_000, 8_000, 10_000, 10_000];
		for (const delayMs of expectedBackoffs)
		{
			sockets.at(-1)!.emit("error", new Error("test daemon unavailable"));
			await vi.advanceTimersByTimeAsync(delayMs);
		}

		const connectedSocket = sockets.at(-1)!;
		connectedSocket.emit("connect");
		await flushPromises();
		connectedSocket.emit("close");

		expect(
			{
				scheduledDelays,
				socketCount: sockets.length,
				writes: connectedSocket.writes,
			},
		).toStrictEqual(
			{
				scheduledDelays: [...expectedBackoffs, 250],
				socketCount: 9,
				writes: [__testing.subscriptionRequest(["workspace-100:pane-100"])],
			},
		);
		stop();
		await vi.advanceTimersByTimeAsync(250);
		expect(sockets.length).toBe(9);
	});

	it("treats a second socket error such as a write EPIPE as the same quiet disconnect", async () =>
	{
		const sockets: FakeSocket[] = [];
		const scheduledDelays: number[] = [];
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () => new FakeLineReader() as unknown as ReadlineInterface,
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "workspace-100:pane-100",
								revision: 0,
							},
						]),
					),
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: (callback, delayMs) =>
				{
					scheduledDelays.push(delayMs);
					return setTimeout(callback, delayMs);
				},
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		const socket = sockets[0]!;
		socket.emit("connect");
		await flushPromises();

		const emitErrors = () =>
		{
			socket.emit(
				"error",
				Object.assign(
					new Error("read ECONNRESET"),
					{
						code: "ECONNRESET",
					},
				),
			);
			socket.emit(
				"error",
				Object.assign(
					new Error("write EPIPE"),
					{
						code: "EPIPE",
					},
				),
			);
			socket.emit("close");
		};

		expect(emitErrors).not.toThrow();
		expect(
			{
				scheduledDelays,
				destroyedByBridge: socket.destroyedByBridge,
				consoleErrorCalls: consoleError.mock.calls,
			},
		).toStrictEqual(
			{
				scheduledDelays: [250],
				destroyedByBridge: true,
				consoleErrorCalls: [],
			},
		);
		consoleError.mockRestore();
		stop();
	});

	it("destroys the active socket and cancels pending resync during teardown", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const getPanes = vi.fn<BridgeDependencies["getPanes"]>(async () => Promise.resolve([]));
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "workspace-100:pane-100",
								revision: 0,
							},
						]),
					),
				getPanes,
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		const socket = sockets[0]!;
		const lineReader = lineReaders[0]!;
		socket.emit("connect");
		await flushPromises();
		lineReader.send(
			{
				event: "pane_updated",
				data:
				{
					pane_id: "workspace-100:pane-100",
				},
			},
		);
		await flushPromises();

		stop();
		await vi.advanceTimersByTimeAsync(250);

		expect(
			{
				destroyedByBridge: socket.destroyedByBridge,
				getPanesCalls: getPanes.mock.calls,
				lineReaderClosed: lineReader.closed,
			},
		).toStrictEqual(
			{
				destroyedByBridge: true,
				getPanesCalls: [[]],
				lineReaderClosed: true,
			},
		);
	});

	it("announces a new pane once even though herdr replays its create on every resubscribe", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const broadcasts: Broadcast[] = [];
		let snapshotCalls = 0;
		const replayedCreate =
		{
			event: "pane_created",
			data:
			{
				pane:
				{
					pane_id: "wE:p17",
					revision: 0,
				},
			},
		};
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
				{
					snapshotCalls += 1;
					return Promise.resolve(
						paneState(
							snapshotCalls === 1
								? []
								: [
										{
											paneId: "wE:p17",
											revision: 0,
										},
									],
						),
					);
				},
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		await flushPromises();

		// A genuinely new pane: broadcast once and reconnect to subscribe to it.
		lineReaders[0]!.send(replayedCreate);
		await flushPromises();
		await vi.advanceTimersByTimeAsync(250);
		sockets[1]!.emit("connect");
		await flushPromises();

		// herdr replays the same create on the fresh subscription, forever.
		for (let replay = 0; replay < 5; replay += 1) lineReaders[1]!.send(replayedCreate);
		await flushPromises();
		await vi.advanceTimersByTimeAsync(1_000);

		expect(
			{
				createBroadcasts: broadcasts.filter((b) => b.type === HERDR_EVENTS.PANE_CREATED),
				snapshotBroadcasts: broadcasts.filter((b) => b.type === HERDR_EVENTS.PANES_SNAPSHOT),
				socketCount: sockets.length,
				replaySocketDestroyed: sockets[1]!.destroyedByBridge,
			},
		).toStrictEqual(
			{
				createBroadcasts: [
					{
						type: HERDR_EVENTS.PANE_CREATED,
						data: replayedCreate.data,
					},
				],
				snapshotBroadcasts: [
					{
						type: HERDR_EVENTS.PANES_SNAPSHOT,
						data:
						{
							panes: [],
						},
					},
				],
				socketCount: 2,
				replaySocketDestroyed: false,
			},
		);
		stop();
	});

	it("drops a listed pane herdr calls not found, broadcasting once, and announces it again when herdr lists it again", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const broadcasts: Broadcast[] = [];
		const paneTable = createHerdrPaneTable();
		const kept = wirePane("w1:p1", 1);
		const flaky = wirePane("w1:p2", 3);
		let listed: HerdrPaneState["panes"] | null = [kept, flaky];
		const getSnapshot = vi.fn<BridgeDependencies["getSnapshot"]>(async () =>
			Promise.resolve(
				listed === null
					? null
					:
						{
							workspaces: [],
							panes: listed,
						},
			),
		);
		const bridge = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot,
				getPanes: async () => Promise.resolve(linkHerdrPanes(paneTable.current()!, ENTRIES, () => new Set())),
				paneTable,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		const replayedCreate =
		{
			event: "pane_created",
			data:
			{
				pane: flaky,
			},
		};
		/** The pane ids of each broadcast since the last call. */
		const announced = () =>
			broadcasts.splice(0).map(({type, data}) => (
			{
				type,
				panes: (
					data["panes"] as
					{
						paneId: string;
					}[]
				).map(({paneId}) => paneId),
			}));
		const tablePanes = () => paneTable.current()?.panes ?? null;
		await flushPromises();
		sockets[0]!.emit("connect");
		await flushPromises();
		const initial = announced();

		const stillListed =
		{
			gone: await bridge.isPaneGone("w1:p2"),
			announced: announced(),
		};
		listed = [kept];
		const dropped =
		{
			gone: [await bridge.isPaneGone("w1:p2"), await bridge.isPaneGone("w1:p2")],
			announced: announced(),
			table: tablePanes(),
		};
		// A replayed create of a pane herdr still does not list brings nothing back.
		lineReaders[0]!.send(replayedCreate);
		await vi.advanceTimersByTimeAsync(3_600_000);
		const replayed =
		{
			announced: announced(),
			table: tablePanes(),
		};
		listed = [kept, flaky];
		lineReaders[0]!.send(replayedCreate);
		await vi.advanceTimersByTimeAsync(3_600_000);
		const returned =
		{
			announced: announced(),
			table: tablePanes(),
		};
		// Once back, the pane's replays are quiet again.
		const snapshotCalls = getSnapshot.mock.calls.length;
		lineReaders[0]!.send(replayedCreate);
		await vi.advanceTimersByTimeAsync(3_600_000);
		const replaySnapshotCalls = getSnapshot.mock.calls.length - snapshotCalls;
		// Without a snapshot nothing is confirmed gone, and a lost herdr is not asked.
		sockets[0]!.emit("error", new Error("herdr went away"));
		listed = null;
		const whileLost = await bridge.isPaneGone("w1:p2");
		bridge.stop();

		expect(
			{
				initial,
				stillListed,
				dropped,
				replayed,
				returned,
				replaySnapshotCalls,
				whileLost,
				lostSnapshotCalls: getSnapshot.mock.calls.length - snapshotCalls,
				socketCount: sockets.length,
			},
		).toStrictEqual(
			{
				initial: [
					{
						type: HERDR_EVENTS.PANES_SNAPSHOT,
						panes: ["w1:p1", "w1:p2"],
					},
				],
				stillListed:
				{
					gone: false,
					announced: [],
				},
				dropped:
				{
					gone: [true, true],
					announced: [
						{
							type: HERDR_EVENTS.PANES_SNAPSHOT,
							panes: ["w1:p1"],
						},
					],
					table: [kept],
				},
				replayed:
				{
					announced: [],
					table: [kept],
				},
				returned:
				{
					announced: [
						{
							type: HERDR_EVENTS.PANES_SNAPSHOT,
							panes: ["w1:p1", "w1:p2"],
						},
					],
					table: [kept, flaky],
				},
				replaySnapshotCalls: 0,
				whileLost: false,
				lostSnapshotCalls: 0,
				socketCount: 1,
			},
		);
	});

	it("deduplicates pane_updated by revision", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const broadcasts: Broadcast[] = [];
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "w19:p9",
								revision: 228,
							},
						]),
					),
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		await flushPromises();

		lineReaders[0]!.send(
			{
				event: "pane_updated",
				data:
				{
					pane:
					{
						pane_id: "w19:p9",
						revision: 228,
					},
				},
			},
		);
		lineReaders[0]!.send(
			{
				event: "pane_updated",
				data:
				{
					pane:
					{
						pane_id: "w19:p9",
						revision: 229,
					},
				},
			},
		);
		lineReaders[0]!.send(
			{
				event: "pane_updated",
				data:
				{
					pane:
					{
						pane_id: "w19:p9",
						revision: 229,
					},
				},
			},
		);
		await flushPromises();

		expect(broadcasts.filter((b) => b.type === HERDR_EVENTS.PANE_UPDATED)).toStrictEqual([
			{
				type: HERDR_EVENTS.PANE_UPDATED,
				data:
				{
					pane:
					{
						pane_id: "w19:p9",
						revision: 229,
					},
				},
			},
		]);
		stop();
	});

	it("announces tab changes from a fresh snapshot, never from herdr's replayed tab events, and never reconnects on them", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const broadcasts: Broadcast[] = [];
		const tab = (label: string) => (
		{
			tab_id: "w1:t1",
			workspace_id: "w1",
			number: 1,
			label,
			focused: false,
			pane_count: 1,
			agent_status: "unknown",
		});
		const snapshots = [tab("shell"), tab("build"), tab("build")];
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						{
							workspaces: [],
							panes: [wirePane("w1:p1", 0)],
							tabs: [snapshots.shift() ?? tab("build")],
						},
					),
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		await flushPromises();

		// A genuine rename: the hint resync's snapshot shows the new label.
		lineReaders[0]!.send(
			{
				event: "tab_renamed",
				data:
				{
					tab_id: "w1:t1",
					workspace_id: "w1",
					label: "build",
				},
			},
		);
		await flushPromises();
		const afterPush = broadcasts.length;
		await vi.advanceTimersByTimeAsync(250);
		// The same rename replayed, plus an old create and close: the snapshot is unchanged, so nothing is announced.
		lineReaders[0]!.send(
			{
				event: "tab_renamed",
				data:
				{
					tab_id: "w1:t1",
					workspace_id: "w1",
					label: "shell",
				},
			},
		);
		lineReaders[0]!.send(
			{
				event: "tab_created",
				data:
				{
					tab: tab("old"),
				},
			},
		);
		lineReaders[0]!.send(
			{
				event: "tab_closed",
				data:
				{
					tab_id: "w1:t9",
					workspace_id: "w1",
				},
			},
		);
		await flushPromises();
		await vi.advanceTimersByTimeAsync(1_000);

		expect(
			{
				afterPush,
				tabBroadcasts: broadcasts.filter((b) => b.type === HERDR_EVENTS.TABS_CHANGED),
				socketCount: sockets.length,
			},
		).toStrictEqual(
			{
				afterPush: 1,
				tabBroadcasts: [
					{
						type: HERDR_EVENTS.TABS_CHANGED,
						data:
						{
							tabs: [
								{
									tabId: "w1:t1",
									workspaceId: "w1",
									number: 1,
									label: "build",
								},
							],
						},
					},
				],
				socketCount: 1,
			},
		);
		stop();
	});

	it("logs a failed viewed-state write with context and keeps resyncing and handling status events", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const busy = Object.assign(
			new Error("database is locked"),
			{
				code: "SQLITE_BUSY",
			},
		);
		const tracker =
		{
			syncPanes: vi.fn<() => Promise<void>>().mockRejectedValueOnce(busy).mockResolvedValue(undefined),
			handleStatusEvent: vi.fn<() => Promise<void>>().mockRejectedValueOnce(busy),
		};
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const getPanes = vi.fn<BridgeDependencies["getPanes"]>(async () => Promise.resolve([]));
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "w1:p1",
								revision: 1,
							},
						]),
					),
				getPanes,
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: tracker,
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		await flushPromises();

		const statusData =
		{
			pane_id: "w1:p1",
			agent_status: "idle",
			agent: "claude",
		};
		lineReaders[0]!.send(
			{
				event: "pane_agent_status_changed",
				data: statusData,
			},
		);
		await vi.advanceTimersByTimeAsync(250);

		expect(
			{
				socketCount: sockets.length,
				getPanesCalls: getPanes.mock.calls.length,
				syncPanesCalls: tracker.syncPanes.mock.calls.length,
				errors: consoleError.mock.calls,
			},
		).toStrictEqual(
			{
				socketCount: 1,
				getPanesCalls: 2,
				syncPanesCalls: 2,
				errors: [
					["herdr resync failed to sync viewed state for 0 panes", busy],
					["herdr status event failed to update viewed state for pane w1:p1", busy],
				],
			},
		);
		consoleError.mockRestore();
		stop();
	});

	it("keeps the pane table current from pushed events and reseeds it after herdr reconnects", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const paneTable = createHerdrPaneTable();
		const snapshots: Array<HerdrPaneState | null> = [
			{
				workspaces: [],
				panes: [wirePane("w1:p1", 1)],
			},
			{
				workspaces: [],
				panes: [wirePane("w1:p1", 2, "working")],
			},
			null,
			{
				workspaces: [],
				panes: [wirePane("w1:p1", 3, "done")],
			},
		];
		const getSnapshot = vi.fn<BridgeDependencies["getSnapshot"]>(async () =>
			Promise.resolve(snapshots.shift() ?? null),
		);
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot,
				getPanes: async () => Promise.resolve([]),
				paneTable,
				broadcast: () =>
				{
				},
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		const seeded = paneTable.current();
		sockets[0]!.emit("connect");
		await flushPromises();

		lineReaders[0]!.send(
			{
				event: "pane_created",
				data:
				{
					pane: wirePane("w1:p2", 0),
				},
			},
		);
		await flushPromises();
		const afterCreate = paneTable.current();
		// The create forces a resubscribe that reseeds from the next snapshot.
		await vi.advanceTimersByTimeAsync(250);
		sockets[1]!.emit("connect");
		await flushPromises();
		lineReaders[1]!.send(
			{
				event: "pane_agent_status_changed",
				data:
				{
					pane_id: "w1:p1",
					workspace_id: "w1",
					agent_status: "blocked",
				},
			},
		);
		await flushPromises();
		const afterStatus = paneTable.current();

		sockets[1]!.emit("error", new Error("herdr went away"));
		const afterHangUp = paneTable.current();
		// The first retry finds herdr still down; the second reseeds.
		await vi.advanceTimersByTimeAsync(250);
		const whileDown = paneTable.current();
		sockets[2]!.emit("error", new Error("herdr still down"));
		await vi.advanceTimersByTimeAsync(500);
		const recovered = paneTable.current();
		stop();

		expect(
			{
				seeded,
				afterCreate,
				afterStatus,
				afterHangUp,
				whileDown,
				recovered,
				snapshotCalls: getSnapshot.mock.calls.length,
				afterStop: paneTable.current(),
			},
		).toStrictEqual(
			{
				seeded:
				{
					workspaces: [],
					panes: [wirePane("w1:p1", 1)],
				},
				afterCreate:
				{
					workspaces: [],
					panes: [wirePane("w1:p1", 1), wirePane("w1:p2", 0)],
				},
				afterStatus:
				{
					workspaces: [],
					panes: [wirePane("w1:p1", 2, "blocked")],
				},
				afterHangUp: null,
				whileDown: null,
				recovered:
				{
					workspaces: [],
					panes: [wirePane("w1:p1", 3, "done")],
				},
				snapshotCalls: 4,
				afterStop: null,
			},
		);
	});

	it("qualifies a named session's pushed ids and subscribes with the raw ones", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const broadcasts: Broadcast[] = [];
		const tracker = viewedStateTracker();
		const paneTable = createHerdrPaneTable();
		const qualified =
		{
			...wirePane("wM:p1", 1),
			pane_id: "wM:p1@later",
			workspace_id: "wM@later",
			tab_id: "wM:t1@later",
		};
		const {stop} = __testing.createBridge(
			{
				session: "later",
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						{
							workspaces: [],
							panes: [qualified],
						},
					),
				getPanes: async () => Promise.resolve([]),
				paneTable,
				broadcast: (type, data) =>
					broadcasts.push(
						{
							type,
							data,
						},
					),
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: tracker,
				setReconnecting: () =>
				{
				},
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		lineReaders[0]!.send(
			{
				event: "pane_agent_status_changed",
				data:
				{
					pane_id: "wM:p1",
					workspace_id: "wM",
					agent_status: "blocked",
				},
			},
		);
		await flushPromises();
		stop();

		const qualifiedStatus =
		{
			pane_id: "wM:p1@later",
			workspace_id: "wM@later",
			agent_status: "blocked",
		};
		expect(
			{
				written: sockets[0]!.writes,
				statusEvents: tracker.handleStatusEvent.mock.calls,
				broadcasts: broadcasts.filter((broadcast) => broadcast.type !== HERDR_EVENTS.PANES_SNAPSHOT),
			},
		).toStrictEqual(
			{
				written: [__testing.subscriptionRequest(["wM:p1"])],
				statusEvents: [[qualifiedStatus]],
				broadcasts: [
					{
						type: HERDR_EVENTS.PANE_AGENT_STATUS_CHANGED,
						data: qualifiedStatus,
					},
				],
			},
		);
	});

	it("takes a failed snapshot again only when herdr answers or pushes, and resubscribes to every pane once one succeeds", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const scheduledDelays: number[] = [];
		const reconnecting: boolean[] = [];
		let snapshotCalls = 0;
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
				{
					snapshotCalls += 1;
					return Promise.resolve(
						snapshotCalls <= 3
							? null
							: paneState([
									{
										paneId: "w1:p1",
										revision: 0,
									},
									{
										paneId: "w1:p2",
										revision: 0,
									},
								]),
					);
				},
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: (callback, delayMs) =>
				{
					scheduledDelays.push(delayMs);
					return setTimeout(callback, delayMs);
				},
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: (value) => reconnecting.push(value),
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		await flushPromises();
		await vi.advanceTimersByTimeAsync(20_000);
		const callsWhileQuiet = snapshotCalls;
		const subscriptionStarted =
		{
			id: "ccp:sub",
			result:
			{
				type: "subscription_started",
			},
		};
		lineReaders[0]!.send(subscriptionStarted);
		await vi.advanceTimersByTimeAsync(20_000);
		const callsAfterAnswer = snapshotCalls;
		// A create normally resubscribes, but here herdr may be replaying it, so only a snapshot may.
		lineReaders[0]!.send(
			{
				event: "pane_created",
				data:
				{
					pane: wirePane("w1:p1", 0),
				},
			},
		);
		await vi.advanceTimersByTimeAsync(20_000);
		const afterCreate =
		{
			snapshotCalls,
			socketCount: sockets.length,
		};
		lineReaders[0]!.send(
			{
				event: "pane_updated",
				data:
				{
					pane: wirePane("w1:p1", 1, "working"),
				},
			},
		);
		await vi.advanceTimersByTimeAsync(250);
		sockets[1]!.emit("connect");
		lineReaders[1]!.send(subscriptionStarted);
		await vi.advanceTimersByTimeAsync(20_000);

		expect(
			{
				callsWhileQuiet,
				callsAfterAnswer,
				afterCreate,
				snapshotCalls,
				scheduledDelays,
				socketCount: sockets.length,
				firstSocketDestroyed: sockets[0]!.destroyedByBridge,
				subscriptions: sockets.map((socket) =>
					socket.writes.map((write) =>
						JSON.parse(write).params.subscriptions.filter(
							(subscription: {type: string}) => subscription.type === "pane.agent_status_changed",
						),
					),
				),
				reconnecting,
			},
		).toStrictEqual(
			{
				callsWhileQuiet: 1,
				callsAfterAnswer: 2,
				afterCreate:
				{
					snapshotCalls: 3,
					socketCount: 1,
				},
				snapshotCalls: 4,
				scheduledDelays: [250, 250],
				socketCount: 2,
				firstSocketDestroyed: true,
				subscriptions: [
					[[]],
					[
						[
							{
								type: "pane.agent_status_changed",
								pane_id: "w1:p1",
							},
							{
								type: "pane.agent_status_changed",
								pane_id: "w1:p2",
							},
						],
					],
				],
				reconnecting: [],
			},
		);
		stop();
	});

	it("reports reconnecting from losing herdr until the resubscribe starts, but not for a deliberate resubscribe", async () =>
	{
		const sockets: FakeSocket[] = [];
		const lineReaders: FakeLineReader[] = [];
		const reconnecting: boolean[] = [];
		const {stop} = __testing.createBridge(
			{
				probe: available,
				connect: () =>
				{
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket as unknown as Socket;
				},
				createLineReader: () =>
				{
					const lineReader = new FakeLineReader();
					lineReaders.push(lineReader);
					return lineReader as unknown as ReadlineInterface;
				},
				getSnapshot: async () =>
					Promise.resolve(
						paneState([
							{
								paneId: "w1:p1",
								revision: 0,
							},
						]),
					),
				getPanes: async () => Promise.resolve([]),
				paneTable: createHerdrPaneTable(),
				broadcast: () =>
				{
				},
				schedule: setTimeout,
				cancel: clearTimeout,
				viewedStateTracker: viewedStateTracker(),
				setReconnecting: (value) => reconnecting.push(value),
			},
		);
		await flushPromises();
		sockets[0]!.emit("connect");
		lineReaders[0]!.send(
			{
				id: "ccp:sub",
				result:
				{
					type: "subscription_started",
				},
			},
		);
		const afterFirstSubscribe = [...reconnecting];

		// A new pane forces a resubscribe, which is not herdr going away.
		lineReaders[0]!.send(
			{
				event: "pane_created",
				data:
				{
					pane: wirePane("w1:p2", 0),
				},
			},
		);
		await vi.advanceTimersByTimeAsync(250);
		sockets[1]!.emit("connect");
		lineReaders[1]!.send(
			{
				id: "ccp:sub",
				result:
				{
					type: "subscription_started",
				},
			},
		);
		const afterDeliberateResubscribe = [...reconnecting];

		sockets[1]!.emit("error", new Error("herdr went away"));
		const afterHangUp = [...reconnecting];
		await vi.advanceTimersByTimeAsync(250);
		sockets[2]!.emit("error", new Error("herdr still down"));
		await vi.advanceTimersByTimeAsync(500);
		const whileResubscribing = [...reconnecting];
		sockets[3]!.emit("connect");
		lineReaders[3]!.send(
			{
				id: "ccp:sub",
				result:
				{
					type: "subscription_started",
				},
			},
		);
		const afterRecovery = [...reconnecting];

		sockets[3]!.emit("close");
		stop();

		expect(
			{
				afterFirstSubscribe,
				afterDeliberateResubscribe,
				afterHangUp,
				whileResubscribing,
				afterRecovery,
				afterStop: reconnecting,
			},
		).toStrictEqual(
			{
				afterFirstSubscribe: [],
				afterDeliberateResubscribe: [],
				afterHangUp: [true],
				whileResubscribing: [true],
				afterRecovery: [true, false],
				afterStop: [true, false, true, false],
			},
		);
	});
});

describe("herdr bridge manager", () =>
{
	beforeEach(() =>
	{
		vi.useFakeTimers();
	});

	afterEach(() =>
	{
		vi.useRealTimers();
	});

	it("runs one bridge per live herdr server and stops a bridge when its server goes away", async () =>
	{
		const defaultServer =
		{
			session: null,
			socketPath: "/test/herdr.sock",
		};
		const laterServer =
		{
			session: "later",
			socketPath: "/test/sessions/later/herdr.sock",
		};
		let discovered = [defaultServer, laterServer];
		const live = new Set([defaultServer.socketPath, laterServer.socketPath]);
		const events: string[] = [];
		const known: (
			| readonly
			  {
					session: string | null;
					socketPath: string;
			  }[]
			| null
		)[] = [];

		const stop = __testing.createBridgeManager(
			{
				discover: () => discovered,
				isLive: async (server) => Promise.resolve(live.has(server.socketPath)),
				startBridge: (server) =>
				{
					events.push(`start ${server.socketPath}`);
					return () => events.push(`stop ${server.socketPath}`);
				},
				setKnownServers: (servers) => known.push(servers),
				schedule: setTimeout,
				cancel: clearTimeout,
				intervalMs: 5000,
			},
		);
		await flushPromises();
		// An unchanged rediscovery starts nothing new.
		await vi.advanceTimersByTimeAsync(5000);
		live.delete(laterServer.socketPath);
		await vi.advanceTimersByTimeAsync(5000);
		discovered = [defaultServer];
		live.clear();
		await vi.advanceTimersByTimeAsync(5000);
		stop();
		await vi.advanceTimersByTimeAsync(20_000);

		expect(
			{
				events,
				known,
			},
		).toStrictEqual(
			{
				events: [
					"start /test/herdr.sock",
					"start /test/sessions/later/herdr.sock",
					"stop /test/sessions/later/herdr.sock",
					"stop /test/herdr.sock",
				],
				known: [[defaultServer, laterServer], [defaultServer, laterServer], [defaultServer], null, null],
			},
		);
	});
});

describe("herdr event bridge over a real socket", () =>
{
	let directory = "";
	let server: Server | null = null;

	beforeEach(() =>
	{
		// Unix socket paths are capped near 104 bytes, so keep the fake herdr socket under a short temp dir.
		directory = mkdtempSync(join(tmpdir(), "ccp-herdr-"));
	});

	afterEach(async () =>
	{
		await new Promise<void>((resolve) =>
		{
			if (server === null)
			{
				resolve();
				return;
			}
			server.close(() =>
			{
				resolve();
			});
		});
		server = null;
		rmSync(
			directory,
			{
				recursive: true,
				force: true,
			},
		);
	});

	it("treats a subscription write that hits EPIPE as a disconnect and reconnects without an uncaught error", async () =>
	{
		const socketPath = join(directory, "herdr.sock");
		let connections = 0;
		const fakeHerdr = createServer((connection) =>
		{
			connections += 1;
			if (connections === 1)
			{
				// Hang up before reading, so the bridge's subscription write after connect fails with EPIPE.
				connection.destroy();
				return;
			}
			connection.once("data", (chunk) =>
			{
				connection.write(
					answerHerdrLine(
						chunk.toString(),
						{
							type: "subscription_started",
						},
					),
				);
			});
		});
		server = fakeHerdr;
		await new Promise<void>((resolve) =>
		{
			fakeHerdr.listen(socketPath, resolve);
		});

		const uncaught: unknown[] = [];
		const onUncaught = (error: unknown) => uncaught.push(error);
		process.prependListener("uncaughtException", onUncaught);
		const reconnecting: boolean[] = [];
		const subscribed = new Promise<void>((resolve) =>
		{
			const {stop} = __testing.createBridge(
				{
					probe: async () =>
						Promise.resolve(
							{
								available: true as const,
								socketPath,
								version: "0.8.0-test",
								protocol: 100,
							},
						),
					connect: createConnection,
					createLineReader: (socket) =>
						createInterface(
							{
								input: socket,
							},
						),
					getSnapshot: async () =>
						Promise.resolve(
							paneState([
								{
									paneId: "workspace-100:pane-100",
									revision: 0,
								},
							]),
						),
					getPanes: async () => Promise.resolve([]),
					paneTable: createHerdrPaneTable(),
					broadcast: () =>
					{
					},
					schedule: setTimeout,
					cancel: clearTimeout,
					viewedStateTracker: viewedStateTracker(),
					setReconnecting: (value) =>
					{
						reconnecting.push(value);
						if (!value)
						{
							stop();
							resolve();
						}
					},
				},
			);
		});
		await subscribed;
		process.removeListener("uncaughtException", onUncaught);

		expect(
			{
				uncaught,
				reconnecting,
				connections,
			},
		).toStrictEqual(
			{
				uncaught: [],
				reconnecting: [true, false],
				connections: 2,
			},
		);
	});
});
