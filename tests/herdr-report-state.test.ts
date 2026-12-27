import {describe, expect, it, vi} from "vite-plus/test";
import type {ActiveSessionEntry} from "../src/lib/active-session-store";
import type {HookEvent} from "../src/lib/hook-events";
import type {HerdrResult} from "../src/lib/herdr/client";
import
{
	createHerdrSequence,
	logHerdrReportObservation,
	reportHookStateToHerdr,
	stateForHerdrHookEvent,
	type HerdrHookStateDependencies,
	type HerdrReportObservation,
} from "../src/lib/herdr/report-state";
import {strictHerdrRequester} from "./helpers/strict-herdr";

const baseEvent =
{
	session_id: "session-test-100",
	transcript_path: "/tmp/test/session-test-100.jsonl",
	cwd: "/tmp/test/project",
};

function entry(): ActiveSessionEntry
{
	return {
		sessionId: "session-test-100",
		state: "working",
		cwd: "/tmp/test/project",
		model: "claude-test-model",
		startedAt: 0,
		lastActivity: 0,
		claudeEnv: {},
		tmuxPane: "",
		tmuxServerSocket: "",
		herdrPane: "w100:p100",
		herdrWorkspace: "w100",
		herdrSocketPath: "/tmp/test/herdr.sock",
		lastSubagentActivityAt: null,
		backgroundTasks: [],
	};
}

function paneInfo(overrides: Record<string, unknown> = {}): object
{
	return {
		type: "pane_info",
		pane:
		{
			pane_id: "w100:p100",
			terminal_id: "terminal-test-100",
			workspace_id: "w100",
			tab_id: "w100:t100",
			focused: true,
			agent_status: "unknown",
			agent: null,
			agent_session: null,
			revision: 100,
			...overrides,
		},
	};
}

function dependencies(
	request: HerdrHookStateDependencies["request"],
	observations: HerdrReportObservation[],
): HerdrHookStateDependencies
{
	return {
		writesEnabled: () => true,
		resolveTarget: async () =>
			Promise.resolve(
				{
					ok: true,
					value:
					{
						terminalId: "terminal-test-100",
						paneId: "w100:p100",
					},
				},
			),
		request: strictHerdrRequester(request),
		nextSequence: () => (
		{
			timestamp: 946_684_800_000,
			ordinal: 0,
			value: 946_684_800_000_000,
		}),
		observe: (observation) => observations.push(observation),
		reportedStates: new Map(),
		sentReports: new Map(),
		transientFailureLoggedAt: new Map(),
		now: () => 946_684_800_000,
	};
}

/** Report each event in arrival order and return the states written by pane.report_agent. */
async function reportedStatesFor(events: HookEvent[]): Promise<
	Array<
	{
		state: string;
		message: string;
	}>
>
{
	const reports: Array<
	{
		state: string;
		message: string;
	}> = [];
	const hookDependencies = dependencies(async (requestValue) =>
	{
		const request = requestValue as
		{
			method: string;
			params:
			{
				state: string;
				message: string;
			};
		};
		if (request.method === "pane.report_agent")
		{
			reports.push(
				{
					state: request.params.state,
					message: request.params.message,
				},
			);
		}
		return Promise.resolve(
			{
				ok: true,
				value:
					request.method === "pane.get"
						? paneInfo()
						:
							{
								type: "ok",
							},
			},
		);
	}, []);
	for (const event of events)
	{
		reportHookStateToHerdr(event, entry(), hookDependencies);
		await settleDetachedReport();
	}
	return reports;
}

const askUserQuestionPreToolUse: HookEvent =
{
	...baseEvent,
	hook_event_name: "PreToolUse",
	tool_name: "AskUserQuestion",
	tool_input:
	{
		questions: [],
	},
};
const askUserQuestionPostToolUse: HookEvent =
{
	...baseEvent,
	hook_event_name: "PostToolUse",
	tool_name: "AskUserQuestion",
	tool_input:
	{
		questions: [],
	},
	tool_response: {},
};
const messageDisplay: HookEvent =
{
	...baseEvent,
	hook_event_name: "MessageDisplay",
	message: "Fabricated text",
};
const idlePrompt: HookEvent =
{
	...baseEvent,
	hook_event_name: "Notification",
	message: "Claude is waiting for your input",
	notification_type: "idle_prompt",
};

async function settleDetachedReport(): Promise<void>
{
	await new Promise<void>((resolve) =>
	{
		setImmediate(resolve);
	});
}

describe("herdr hook-state reporting", () =>
{
	it("maps hook events to only herdr-supported states", () =>
	{
		const events: HookEvent[] = [
			{
				...baseEvent,
				hook_event_name: "UserPromptSubmit",
				prompt: "Test prompt",
			},
			{
				...baseEvent,
				hook_event_name: "PreToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "printf test",
				},
			},
			{
				...baseEvent,
				hook_event_name: "PreToolUse",
				tool_name: "AskUserQuestion",
				tool_input:
				{
					questions: [],
				},
			},
			{
				...baseEvent,
				hook_event_name: "PostToolUseFailure",
				tool_name: "Bash",
				tool_input:
				{
					command: "false",
				},
			},
			{
				...baseEvent,
				hook_event_name: "PreCompact",
				trigger: "manual",
			},
			{
				...baseEvent,
				hook_event_name: "PreCompact",
				trigger: "auto",
			},
			{
				...baseEvent,
				hook_event_name: "PostCompact",
				trigger: "manual",
			},
			{
				...baseEvent,
				hook_event_name: "Stop",
			},
			{
				...baseEvent,
				hook_event_name: "Notification",
				message: "Fabricated notification",
			},
		];

		expect(events.map(stateForHerdrHookEvent)).toStrictEqual([
			{
				state: "working",
				message: "responding to prompt",
			},
			{
				state: "working",
				message: "using Bash",
			},
			{
				state: "blocked",
				message: "waiting for AskUserQuestion",
			},
			{
				state: "working",
				message: "Bash failed",
			},
			{
				state: "working",
				message: "compacting context",
			},
			null,
			{
				state: "idle",
				message: "manual compaction complete",
			},
			{
				state: "idle",
				message: "ready",
			},
			null,
		]);
	});

	it("does not map agent-scoped hook events to a herdr state", () =>
	{
		const subagentFields =
		{
			agent_id: "agent-test-100",
			agent_type: "Explore",
		};
		const events: HookEvent[] = [
			{
				...baseEvent,
				...subagentFields,
				hook_event_name: "PreToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "printf test",
				},
			},
			{
				...baseEvent,
				...subagentFields,
				hook_event_name: "PreToolUse",
				tool_name: "AskUserQuestion",
				tool_input:
				{
					questions: [],
				},
			},
			{
				...baseEvent,
				...subagentFields,
				hook_event_name: "PostToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "printf test",
				},
			},
		];

		expect(events.map(stateForHerdrHookEvent)).toStrictEqual([null, null, null]);
	});

	it("maps turn failures and MCP elicitations to herdr states", () =>
	{
		const events: HookEvent[] = [
			{
				...baseEvent,
				hook_event_name: "StopFailure",
				error: "rate_limit",
			},
			{
				...baseEvent,
				hook_event_name: "Elicitation",
				mcp_server_name: "server-test",
				message: "Sign in",
			},
			{
				...baseEvent,
				hook_event_name: "ElicitationResult",
				mcp_server_name: "server-test",
				action: "accept",
			},
		];

		expect(events.map(stateForHerdrHookEvent)).toStrictEqual([
			{
				state: "idle",
				message: "turn failed: rate_limit",
			},
			{
				state: "blocked",
				message: "waiting for server-test input",
			},
			{
				state: "working",
				message: "answered server-test input",
			},
		]);
	});

	it("maps the idle-prompt notification to idle", () =>
	{
		expect(stateForHerdrHookEvent(idlePrompt)).toStrictEqual(
			{
				state: "idle",
				message: "waiting for input",
			},
		);
	});

	it("ignores a MessageDisplay that arrives after Stop", async () =>
	{
		expect(
			await reportedStatesFor([
				{
					...baseEvent,
					hook_event_name: "Stop",
				},
				messageDisplay,
			]),
		).toStrictEqual([
			{
				state: "idle",
				message: "ready",
			},
		]);
	});

	it("keeps an AskUserQuestion pane blocked through a late MessageDisplay until the answer", async () =>
	{
		expect(
			await reportedStatesFor([
				askUserQuestionPreToolUse,
				messageDisplay,
				askUserQuestionPostToolUse,
				messageDisplay,
			]),
		).toStrictEqual([
			{
				state: "blocked",
				message: "waiting for AskUserQuestion",
			},
			{
				state: "working",
				message: "finished AskUserQuestion",
			},
			{
				state: "working",
				message: "writing response",
			},
		]);
	});

	it("reports a MessageDisplay for a session with no earlier report", async () =>
	{
		expect(await reportedStatesFor([messageDisplay])).toStrictEqual([
			{
				state: "working",
				message: "writing response",
			},
		]);
	});

	it("heals a lost Stop with the idle-prompt notification but never unblocks a dialog with it", async () =>
	{
		expect(
			await reportedStatesFor([messageDisplay, idlePrompt, askUserQuestionPreToolUse, idlePrompt]),
		).toStrictEqual([
			{
				state: "working",
				message: "writing response",
			},
			{
				state: "idle",
				message: "waiting for input",
			},
			{
				state: "blocked",
				message: "waiting for AskUserQuestion",
			},
		]);
	});

	it("forgets a session's last state at SessionEnd", async () =>
	{
		expect(
			await reportedStatesFor([
				{
					...baseEvent,
					hook_event_name: "Stop",
				},
				{
					...baseEvent,
					hook_event_name: "SessionEnd",
					reason: "other",
				},
				messageDisplay,
			]),
		).toStrictEqual([
			{
				state: "idle",
				message: "ready",
			},
			{
				state: "working",
				message: "writing response",
			},
		]);
	});

	it("keeps source sequence numbers increasing within a millisecond and across clock rewind", () =>
	{
		const timestamps = [946_684_800_000, 946_684_800_000, 946_684_799_000, 946_684_801_000];
		const nextSequence = createHerdrSequence(() =>
		{
			const timestamp = timestamps.shift();
			if (timestamp === undefined) throw new Error("missing fabricated timestamp");
			return timestamp;
		});

		expect([nextSequence(), nextSequence(), nextSequence(), nextSequence()]).toStrictEqual([
			{
				timestamp: 946_684_800_000,
				ordinal: 0,
				value: 946_684_800_000_000,
			},
			{
				timestamp: 946_684_800_000,
				ordinal: 1,
				value: 946_684_800_000_001,
			},
			{
				timestamp: 946_684_799_000,
				ordinal: 1_000_002,
				value: 946_684_800_000_002,
			},
			{
				timestamp: 946_684_801_000,
				ordinal: 0,
				value: 946_684_801_000_000,
			},
		]);
	});

	it("preserves hook order when target snapshots resolve out of order", async () =>
	{
		let releaseFirstSnapshot: (() => void) | undefined;
		const firstSnapshot = new Promise<void>((resolve) =>
		{
			releaseFirstSnapshot = resolve;
		});
		let snapshotCount = 0;
		let settledSequence = -1;
		let settledState: "idle" | "working" | "unknown" = "unknown";
		const reports: Array<
		{
			state: string;
			sequence: number;
		}> = [];
		const observations: HerdrReportObservation[] = [];
		const hookDependencies = dependencies(async (requestValue) =>
		{
			const request = requestValue as
			{
				method: string;
				params:
				{
					state: "idle" | "working";
					seq: number;
				};
			};
			if (request.method === "pane.get")
			{
				return Promise.resolve(
					{
						ok: true,
						value: paneInfo(
							{
								agent_status: settledState,
								agent: settledState === "unknown" ? null : "claude",
							},
						),
					},
				);
			}
			if (request.method === "pane.report_agent")
			{
				const report =
				{
					state: request.params.state,
					sequence: request.params.seq,
				};
				reports.push(report);
				if (report.sequence > settledSequence)
				{
					settledSequence = report.sequence;
					settledState = report.state;
				}
			}
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "ok",
					},
				},
			);
		}, observations);
		hookDependencies.resolveTarget = async () =>
		{
			snapshotCount += 1;
			if (snapshotCount === 1) await firstSnapshot;
			return {
				ok: true,
				value:
				{
					terminalId: "terminal-test-100",
					paneId: "w100:p100",
				},
			};
		};
		hookDependencies.nextSequence = createHerdrSequence(() => 946_684_800_000);

		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "PostToolUse",
				tool_name: "Bash",
				tool_input:
				{
					command: "printf test",
				},
				tool_response: {},
			},
			entry(),
			hookDependencies,
		);
		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "Stop",
			},
			entry(),
			hookDependencies,
		);
		await settleDetachedReport();
		releaseFirstSnapshot?.();
		await settleDetachedReport();

		expect(
			{
				reports,
				settledState,
			},
		).toStrictEqual(
			{
				reports: [
					{
						state: "idle",
						sequence: 946_684_800_000_001,
					},
					{
						state: "working",
						sequence: 946_684_800_000_000,
					},
				],
				settledState: "idle",
			},
		);
	});

	it("reports authoritative state with the ccp source and verifies it by pane.get", async () =>
	{
		const requests: object[] = [];
		const observations: HerdrReportObservation[] = [];
		let paneReads = 0;
		const request = async (requestValue: object): Promise<HerdrResult<unknown>> =>
		{
			requests.push(requestValue);
			const method = (
				requestValue as
				{
					method: string;
				}
			).method;
			if (method === "pane.get")
			{
				paneReads += 1;
				return Promise.resolve(
					{
						ok: true,
						value:
							paneReads === 1
								? paneInfo()
								: paneInfo(
										{
											agent_status: "idle",
											agent: "claude",
										},
									),
					},
				);
			}
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "ok",
					},
				},
			);
		};

		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "Stop",
			},
			entry(),
			dependencies(request, observations),
		);
		await settleDetachedReport();

		expect(
			{
				requests,
				observations,
			},
		).toStrictEqual(
			{
				requests: [
					{
						id: "ccp:hook-pane",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
					{
						id: "ccp:946684800000:0",
						method: "pane.report_agent",
						params:
						{
							pane_id: "w100:p100",
							source: "ccp",
							agent: "claude",
							state: "idle",
							message: "ready",
							seq: 946_684_800_000_000,
						},
					},
					{
						id: "ccp:946684800000:0:verify",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
				],
				observations: [
					{
						outcome: "verified",
						method: "pane.report_agent",
						paneId: "w100:p100",
						message: "pane.get confirmed write",
					},
				],
			},
		);
	});

	it("falls back to display metadata when another source owns the agent session", async () =>
	{
		const requests: object[] = [];
		const observations: HerdrReportObservation[] = [];
		let paneReads = 0;
		const owner =
		{
			source: "herdr:claude",
			agent: "claude",
			kind: "id",
			value: "session-test-200",
		};
		const labels =
		{
			idle: "idle (ccp)",
			working: "working (ccp)",
			blocked: "blocked (ccp)",
			unknown: "unknown (ccp)",
		};
		const request = async (requestValue: object): Promise<HerdrResult<unknown>> =>
		{
			requests.push(requestValue);
			if (
				(
					requestValue as
					{
						method: string;
					}
				).method === "pane.get"
			)
			{
				paneReads += 1;
				return Promise.resolve(
					{
						ok: true,
						value:
							paneReads === 1
								? paneInfo(
										{
											agent_session: owner,
										},
									)
								: paneInfo(
										{
											agent_session: owner,
											title: "responding to prompt",
											display_agent: "Claude (ccp)",
											state_labels: labels,
											tokens:
											{
												ccp_state: "working",
											},
										},
									),
					},
				);
			}
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "ok",
					},
				},
			);
		};

		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "UserPromptSubmit",
				prompt: "Test prompt",
			},
			entry(),
			dependencies(request, observations),
		);
		await settleDetachedReport();

		expect(
			{
				requests,
				observations,
			},
		).toStrictEqual(
			{
				requests: [
					{
						id: "ccp:hook-pane",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
					{
						id: "ccp:946684800000:0",
						method: "pane.report_metadata",
						params:
						{
							pane_id: "w100:p100",
							source: "ccp",
							title: "responding to prompt",
							display_agent: "Claude (ccp)",
							state_labels: labels,
							tokens:
							{
								ccp_state: "working",
							},
							seq: 946_684_800_000_000,
						},
					},
					{
						id: "ccp:946684800000:0:verify",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
				],
				observations: [
					{
						outcome: "metadata-fallback",
						method: "pane.report_metadata",
						paneId: "w100:p100",
						message: "agent session is owned by herdr:claude",
					},
					{
						outcome: "verified",
						method: "pane.report_metadata",
						paneId: "w100:p100",
						message: "pane.get confirmed write",
					},
				],
			},
		);
	});

	it("clears ccp authority and exactly the metadata ccp set on SessionEnd, and verifies each write", async () =>
	{
		const requests: object[] = [];
		const observations: HerdrReportObservation[] = [];
		const request = async (requestValue: object): Promise<HerdrResult<unknown>> =>
		{
			requests.push(requestValue);
			if (
				(
					requestValue as
					{
						method: string;
					}
				).method === "pane.get"
			)
			{
				return Promise.resolve(
					{
						ok: true,
						value: paneInfo(),
					},
				);
			}
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "ok",
					},
				},
			);
		};

		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "SessionEnd",
				reason: "test complete",
			},
			entry(),
			dependencies(request, observations),
		);
		await settleDetachedReport();

		expect(
			{
				requests,
				observations,
			},
		).toStrictEqual(
			{
				requests: [
					{
						id: "ccp:hook-pane",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
					{
						id: "ccp:946684800000:0",
						method: "pane.clear_agent_authority",
						params:
						{
							pane_id: "w100:p100",
							source: "ccp",
							seq: 946_684_800_000_000,
						},
					},
					{
						id: "ccp:946684800000:0:verify",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
					{
						id: "ccp:946684800000:0:metadata",
						method: "pane.report_metadata",
						params:
						{
							pane_id: "w100:p100",
							source: "ccp",
							clear_title: true,
							clear_display_agent: true,
							clear_state_labels: true,
							tokens:
							{
								ccp_state: null,
							},
							seq: 946_684_800_000_000,
						},
					},
					{
						id: "ccp:946684800000:0:metadata:verify",
						method: "pane.get",
						params:
						{
							pane_id: "w100:p100",
						},
					},
				],
				observations: [
					{
						outcome: "verified",
						method: "pane.clear_agent_authority",
						paneId: "w100:p100",
						message: "pane.get confirmed write",
					},
					{
						outcome: "verified",
						method: "pane.report_metadata",
						paneId: "w100:p100",
						message: "pane.get confirmed write",
					},
				],
			},
		);
	});

	it("does not trust a successful report response when readback disagrees", async () =>
	{
		const observations: HerdrReportObservation[] = [];
		let paneReads = 0;
		const request = async (requestValue: object): Promise<HerdrResult<unknown>> =>
		{
			if (
				(
					requestValue as
					{
						method: string;
					}
				).method === "pane.get"
			)
			{
				paneReads += 1;
				return Promise.resolve(
					{
						ok: true,
						value:
							paneReads === 1
								? paneInfo()
								: paneInfo(
										{
											agent_status: "unknown",
											agent: null,
										},
									),
					},
				);
			}
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "ok",
					},
				},
			);
		};

		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "Stop",
			},
			entry(),
			dependencies(request, observations),
		);
		await settleDetachedReport();

		expect(observations).toStrictEqual([
			{
				outcome: "verification-error",
				method: "pane.report_agent",
				paneId: "w100:p100",
				message: "readback did not confirm claude/idle without an owner",
			},
		]);
	});

	it("observes rejected socket work without creating an unhandled rejection", async () =>
	{
		const observations: HerdrReportObservation[] = [];
		const unhandledRejections: unknown[] = [];
		const onUnhandledRejection = (reason: unknown) => unhandledRejections.push(reason);
		process.on("unhandledRejection", onUnhandledRejection);
		try
		{
			reportHookStateToHerdr(
				{
					...baseEvent,
					hook_event_name: "Stop",
				},
				entry(),
				dependencies(async () => Promise.reject(new Error("fabricated socket rejection")), observations),
			);
			await settleDetachedReport();

			expect(
				{
					observations,
					unhandledRejections,
				},
			).toStrictEqual(
				{
					observations: [
						{
							outcome: "request-error",
							method: "pane.report_agent",
							paneId: "w100:p100",
							message: "fabricated socket rejection",
						},
					],
					unhandledRejections: [],
				},
			);
		}
		finally
		{
			process.off("unhandledRejection", onUnhandledRejection);
		}
	});
});

describe("herdr display-metadata readback", () =>
{
	const prompt: HookEvent =
	{
		...baseEvent,
		hook_event_name: "UserPromptSubmit",
		prompt: "Test prompt",
	};
	const stop: HookEvent =
	{
		...baseEvent,
		hook_event_name: "Stop",
	};
	const fallback: HerdrReportObservation =
	{
		outcome: "metadata-fallback",
		method: "pane.report_metadata",
		paneId: "w100:p100",
		message: "agent session is owned by herdr:claude",
	};
	const verified: HerdrReportObservation =
	{
		outcome: "verified",
		method: "pane.report_metadata",
		paneId: "w100:p100",
		message: "pane.get confirmed write",
	};

	/** A fake herdr pane owned by another source, which stores metadata as herdr does: newest seq wins, titles cap at 80. */
	function ownedPaneClient({
		acceptsMetadata = true,
		beforeRequest = async () => Promise.resolve(),
	}:
	{
		acceptsMetadata?: boolean;
		beforeRequest?: (id: string) => Promise<void>;
	} = {}): HerdrHookStateDependencies["request"]
	{
		let settledSequence = -1;
		let metadata: Record<string, unknown> = {};
		return async (requestValue) =>
		{
			const request = requestValue as
			{
				id: string;
				method: string;
				params:
				{
					title: string;
					clear_title?: boolean;
					display_agent: string;
					state_labels: Record<string, string>;
					tokens: Record<string, string>;
					seq: number;
				};
			};
			await beforeRequest(request.id);
			if (request.method === "pane.get")
			{
				return {
					ok: true,
					value: paneInfo(
						{
							agent_session:
							{
								source: "herdr:claude",
								agent: "claude",
								kind: "id",
								value: "session-test-200",
							},
							...metadata,
						},
					),
				};
			}
			if (request.method === "pane.report_metadata" && acceptsMetadata && request.params.seq > settledSequence)
			{
				settledSequence = request.params.seq;
				metadata = request.params.clear_title
					? {}
					:
						{
							title: request.params.title.slice(0, 80),
							display_agent: request.params.display_agent,
							state_labels: request.params.state_labels,
							tokens: request.params.tokens,
						};
			}
			return {
				ok: true,
				value:
				{
					type: "ok",
				},
			};
		};
	}

	it("does not fail a readback that a newer report for the pane overtook", async () =>
	{
		let releaseFirstReadback: () => void = () =>
		{
		};
		const firstReadback = new Promise<void>((resolve) =>
		{
			releaseFirstReadback = resolve;
		});
		const observations: HerdrReportObservation[] = [];
		const hookDependencies = dependencies(
			ownedPaneClient(
				{
					beforeRequest: async (id) =>
					{
						if (id === "ccp:946684800000:0:verify") await firstReadback;
					},
				},
			),
			observations,
		);
		hookDependencies.nextSequence = createHerdrSequence(() => 946_684_800_000);

		reportHookStateToHerdr(prompt, entry(), hookDependencies);
		await settleDetachedReport();
		reportHookStateToHerdr(stop, entry(), hookDependencies);
		await settleDetachedReport();
		releaseFirstReadback();
		await settleDetachedReport();

		expect(observations).toStrictEqual([
			fallback,
			fallback,
			verified,
			{
				outcome: "superseded",
				method: "pane.report_metadata",
				paneId: "w100:p100",
				message: "a newer report for the pane went out before the readback",
			},
		]);
	});

	it("names each field that differs when the newest report did not take", async () =>
	{
		const observations: HerdrReportObservation[] = [];
		const hookDependencies = dependencies(
			ownedPaneClient(
				{
					acceptsMetadata: false,
				},
			),
			observations,
		);

		reportHookStateToHerdr(stop, entry(), hookDependencies);
		await settleDetachedReport();

		expect(observations).toStrictEqual([
			fallback,
			{
				outcome: "verification-error",
				method: "pane.report_metadata",
				paneId: "w100:p100",
				message:
					"readback did not confirm ccp display metadata: " +
					'title expected "ready", actual undefined; ' +
					'display_agent expected "Claude (ccp)", actual undefined; ' +
					'state_labels expected {"idle":"idle (ccp)","working":"working (ccp)","blocked":"blocked (ccp)","unknown":"unknown (ccp)"}, actual undefined; ' +
					'tokens.ccp_state expected "idle", actual undefined',
			},
		]);
	});

	it("clears a pane at SessionEnd only while the labels are the ended session's own", async () =>
	{
		const sessionEnd: HookEvent =
		{
			...baseEvent,
			hook_event_name: "SessionEnd",
			reason: "other",
		};
		const takeover: HookEvent =
		{
			...prompt,
			session_id: "session-test-200",
		};
		const observationsFor = async (events: HookEvent[]): Promise<HerdrReportObservation[]> =>
		{
			const observations: HerdrReportObservation[] = [];
			const hookDependencies = dependencies(ownedPaneClient(), observations);
			hookDependencies.nextSequence = createHerdrSequence(() => 946_684_800_000);
			for (const event of events)
			{
				reportHookStateToHerdr(event, entry(), hookDependencies);
				await settleDetachedReport();
			}
			return observations;
		};
		const authorityCleared: HerdrReportObservation =
		{
			...verified,
			method: "pane.clear_agent_authority",
		};
		const takenOver: HerdrReportObservation =
		{
			outcome: "superseded",
			method: "pane.clear_agent_authority",
			paneId: "w100:p100",
			message: "the pane now belongs to session session-test-200",
		};

		expect(
			{
				ownLabels: await observationsFor([prompt, sessionEnd]),
				labelsOfAnotherSession: await observationsFor([prompt, takeover, sessionEnd]),
				unknownLabelsOnAnotherSessionsPane: await observationsFor([sessionEnd]),
			},
		).toStrictEqual(
			{
				ownLabels: [fallback, verified, authorityCleared, verified],
				labelsOfAnotherSession: [fallback, verified, fallback, verified, takenOver],
				unknownLabelsOnAnotherSessionsPane: [takenOver],
			},
		);
	});

	it("confirms a title longer than the 80 characters herdr stores", async () =>
	{
		const observations: HerdrReportObservation[] = [];

		reportHookStateToHerdr(
			{
				...baseEvent,
				hook_event_name: "PreToolUse",
				tool_name: `mcp__test__${"x".repeat(100)}`,
				tool_input: {},
			},
			entry(),
			dependencies(ownedPaneClient(), observations),
		);
		await settleDetachedReport();

		expect(observations).toStrictEqual([fallback, verified]);
	});
});

describe("logHerdrReportObservation", () =>
{
	it("stays quiet for a session that is not attached to herdr but logs other request errors", () =>
	{
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		try
		{
			const notAttached: HerdrReportObservation =
			{
				outcome: "request-error",
				method: "pane.report_agent",
				paneId: null,
				message: "session-not-found: session is not attached to a live herdr terminal",
			};
			const clearNotAttached: HerdrReportObservation =
			{
				...notAttached,
				method: "pane.clear_agent_authority",
			};
			const socketError: HerdrReportObservation =
			{
				outcome: "request-error",
				method: "pane.report_agent",
				paneId: "w100:p100",
				message: "fabricated socket rejection",
			};
			logHerdrReportObservation(notAttached);
			logHerdrReportObservation(clearNotAttached);
			logHerdrReportObservation(socketError);

			expect(consoleError.mock.calls).toStrictEqual([["herdr hook-state report failed", socketError]]);
		}
		finally
		{
			consoleError.mockRestore();
		}
	});

	it("stays quiet when the target pane has already closed or a newer report overtook the readback but logs other errors for that pane", () =>
	{
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		try
		{
			const clearClosedPane: HerdrReportObservation =
			{
				outcome: "request-error",
				method: "pane.clear_agent_authority",
				paneId: "w3K:p3",
				message: "pane_not_found: pane w3K:p3 not found",
			};
			const reportClosedPane: HerdrReportObservation =
			{
				...clearClosedPane,
				method: "pane.report_agent",
			};
			const metadataClosedPane: HerdrReportObservation =
			{
				...clearClosedPane,
				method: "pane.report_metadata",
			};
			const superseded: HerdrReportObservation =
			{
				outcome: "superseded",
				method: "pane.report_metadata",
				paneId: "w3K:p3",
				message: "a newer report for the pane went out before the readback",
			};
			const verifyFailed: HerdrReportObservation =
			{
				outcome: "request-error",
				method: "pane.clear_agent_authority",
				paneId: "w3K:p3",
				message: "fabricated: pane w3K:p3 rejected the request",
			};
			logHerdrReportObservation(clearClosedPane);
			logHerdrReportObservation(reportClosedPane);
			logHerdrReportObservation(metadataClosedPane);
			logHerdrReportObservation(superseded);
			logHerdrReportObservation(verifyFailed);

			expect(consoleError.mock.calls).toStrictEqual([["herdr hook-state report failed", verifyFailed]]);
		}
		finally
		{
			consoleError.mockRestore();
		}
	});
});

describe("transient herdr report failures", () =>
{
	const stop: HookEvent =
	{
		...baseEvent,
		hook_event_name: "Stop",
	};
	const prompt: HookEvent =
	{
		...baseEvent,
		hook_event_name: "UserPromptSubmit",
		prompt: "Test prompt",
	};

	/** A fake client whose report_agent calls fail with the queued results before succeeding. */
	function flakyReportClient(
		failures: Array<
			Extract<
				HerdrResult<unknown>,
				{
					ok: false;
				}
			>
		>,
	):
	{
		request: HerdrHookStateDependencies["request"];
		reports: string[];
	}
	{
		const reports: string[] = [];
		const request: HerdrHookStateDependencies["request"] = async (requestValue) =>
		{
			const request = requestValue as
			{
				method: string;
				params:
				{
					state?: string;
				};
			};
			if (request.method === "pane.report_agent")
			{
				reports.push(request.params.state ?? "");
				const failure = failures.shift();
				if (failure) return Promise.resolve(failure);
				return Promise.resolve(
					{
						ok: true,
						value:
						{
							type: "ok",
						},
					},
				);
			}
			const state = reports.at(-1) ?? "unknown";
			return Promise.resolve(
				{
					ok: true,
					value: paneInfo(
						request.method === "pane.get" && reports.length > 0
							?
								{
									agent_status: state,
									agent: "claude",
								}
							: {},
					),
				},
			);
		};
		return {
			request,
			reports,
		};
	}

	const timeout =
	{
		ok: false,
		code: "timeout",
		message: "herdr request timed out (read, after 5001 ms)",
	} as const;
	const epipe =
	{
		ok: false,
		code: "connect-failed",
		message: "write EPIPE (write, after 6200 ms)",
	} as const;

	it("sends each report once and logs a transient failure at most once per pane per minute", async () =>
	{
		const observations: HerdrReportObservation[] = [];
		const client = flakyReportClient([epipe, timeout, timeout]);
		let now = 946_684_800_000;
		const hookDependencies =
		{
			...dependencies(client.request, observations),
			now: () => now,
		};

		reportHookStateToHerdr(stop, entry(), hookDependencies);
		await settleDetachedReport();
		now += 30_000;
		reportHookStateToHerdr(prompt, entry(), hookDependencies);
		await settleDetachedReport();
		now += 30_000;
		reportHookStateToHerdr(stop, entry(), hookDependencies);
		await settleDetachedReport();
		reportHookStateToHerdr(idlePrompt, entry(), hookDependencies);
		await settleDetachedReport();

		expect(
			{
				observations,
				reports: client.reports,
			},
		).toStrictEqual(
			{
				observations: [
					{
						outcome: "request-error",
						method: "pane.report_agent",
						paneId: "w100:p100",
						message: "connect-failed: write EPIPE (write, after 6200 ms)",
					},
					{
						outcome: "request-error",
						method: "pane.report_agent",
						paneId: "w100:p100",
						message: "timeout: herdr request timed out (read, after 5001 ms)",
					},
					{
						outcome: "verified",
						method: "pane.report_agent",
						paneId: "w100:p100",
						message: "pane.get confirmed write",
					},
				],
				// The idle prompt reports the state the lost Stop did not deliver.
				reports: ["idle", "working", "idle", "idle"],
			},
		);
	});
});
