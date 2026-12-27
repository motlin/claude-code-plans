import {describe, expect, it} from "vite-plus/test";
import
{
	HerdrErrorBodySchema,
	HerdrPaneAgentStatusChangedEventSchema,
	HerdrPaneInfoSchema,
	HerdrPongResultSchema,
	HerdrSessionSnapshotResultSchema,
} from "../src/lib/herdr/schema";
import {readHerdrScreen} from "../src/lib/herdr/read-screen";
import {answerHerdrLine, strictHerdrRequester} from "./helpers/strict-herdr";

describe("herdr wire schemas", () =>
{
	it("parses the supported response and event shapes", () =>
	{
		const pong =
		{
			type: "pong" as const,
			version: "99.0.0-test",
			protocol: 100,
			capabilities:
			{
				live_handoff: true,
				detached_server_daemon: false,
			},
		};
		const snapshot =
		{
			type: "session_snapshot" as const,
			snapshot:
			{
				version: "99.0.0-test",
				protocol: 100,
				workspaces: [],
				tabs: [],
				panes: [],
				layouts: [],
				agents: [],
				focused_workspace_id: null,
				focused_tab_id: null,
				focused_pane_id: null,
			},
		};
		const error =
		{
			code: "test_error",
			message: "fabricated test error",
		};
		const event =
		{
			type: "pane_agent_status_changed" as const,
			pane_id: "w100:p100",
			workspace_id: "w100",
			agent_status: "working",
			agent: "claude",
			display_agent: "Claude",
			state_labels:
			{
				phase: "test",
			},
			title: "Test agent",
		};

		expect(
			{
				pong: HerdrPongResultSchema.parse(pong),
				snapshot: HerdrSessionSnapshotResultSchema.parse(snapshot),
				error: HerdrErrorBodySchema.parse(error),
				event: HerdrPaneAgentStatusChangedEventSchema.parse(event),
			},
		).toStrictEqual(
			{
				pong,
				snapshot,
				error,
				event,
			},
		);
	});

	it("preserves unknown fields and accepts future agent statuses", () =>
	{
		const payload =
		{
			type: "session_snapshot" as const,
			future_result_field: "future-result-value",
			snapshot:
			{
				version: "99.0.0-test",
				protocol: 100,
				workspaces: [],
				tabs: [],
				panes: [
					{
						pane_id: "w100:p100",
						terminal_id: "term_test_100",
						workspace_id: "w100",
						tab_id: "w100:t100",
						focused: true,
						cwd: "/tmp/test/workspace",
						foreground_cwd: "/tmp/test/workspace/src",
						agent: "future-agent",
						agent_status: "waiting-for-review",
						agent_session:
						{
							source: "test-source",
							agent: "future-agent",
							kind: "id" as const,
							value: "session-test-100",
						},
						terminal_title: "Test terminal",
						scroll:
						{
							offset_from_bottom: 0,
							max_offset_from_bottom: 100,
							viewport_rows: 50,
						},
						revision: 100,
						future_pane_field:
						{
							enabled: true,
						},
					},
				],
				layouts: [],
				agents: [],
				focused_workspace_id: "w100",
				focused_tab_id: "w100:t100",
				focused_pane_id: "w100:p100",
				future_snapshot_field: 100,
			},
		};

		expect(
			{
				snapshot: HerdrSessionSnapshotResultSchema.parse(payload),
				pane: HerdrPaneInfoSchema.parse(payload.snapshot.panes[0]),
			},
		).toStrictEqual(
			{
				snapshot: payload,
				pane: payload.snapshot.panes[0],
			},
		);
	});

	it("refuses, in the tests' fake herdr, the requests herdr's own schema refuses", async () =>
	{
		const received: object[] = [];
		const fake = strictHerdrRequester(async (request) =>
		{
			received.push(request);
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "ok",
					},
				},
			);
		});
		const fits =
		{
			id: "request-100",
			method: "pane.send_text",
			params:
			{
				pane_id: "w100:p100",
				text: "x",
			},
		};
		// The client fills in omitted params before sending.
		const omitsParams =
		{
			id: "request-200",
			method: "session.snapshot",
		};

		expect(
			{
				answers: [
					await fake(fits),
					await fake(omitsParams),
					await fake(
						{
							id: "request-300",
							method: "pane.send_text",
							params:
							{
								target: "w100:p100",
								text: "x",
							},
						},
					),
					await fake(
						{
							id: "request-400",
							method: "pane.send_txt",
							params: {},
						},
					),
					await fake(
						{
							method: "ping",
							params: {},
						},
					),
				],
				received,
				lines: [
					answerHerdrLine(
						`${JSON.stringify(fits)}\n`,
						{
							type: "ok",
						},
					),
					answerHerdrLine(
						`${JSON.stringify(omitsParams)}\n`,
						{
							type: "ok",
						},
					),
				].map((line): unknown => JSON.parse(line)),
			},
		).toStrictEqual(
			{
				answers: [
					{
						ok: true,
						value:
						{
							type: "ok",
						},
					},
					{
						ok: true,
						value:
						{
							type: "ok",
						},
					},
					{
						ok: false,
						code: "invalid_request",
						message: "pane.send_text params.pane_id: Invalid input: expected string, received undefined",
					},
					{
						ok: false,
						code: "invalid_request",
						message: "unknown method pane.send_txt",
					},
					{
						ok: false,
						code: "invalid_request",
						message: "id: Invalid input: expected string, received undefined",
					},
				],
				received: [fits, omitsParams],
				lines: [
					{
						id: "request-100",
						result:
						{
							type: "ok",
						},
					},
					{
						id: "",
						error:
						{
							code: "invalid_request",
							message: "params: Invalid input: expected record, received undefined",
						},
					},
				],
			},
		);
	});

	it("reads a pane's screen with requests herdr accepts", async () =>
	{
		const received: unknown[] = [];
		const fake = strictHerdrRequester(async (request) =>
		{
			received.push(
				(
					request as
					{
						params: unknown;
					}
				).params,
			);
			return Promise.resolve(
				{
					ok: true,
					value:
					{
						type: "pane_read",
						read:
						{
							text: "test screen",
						},
					},
				},
			);
		});

		expect(
			{
				screens: [await readHerdrScreen("w100:p100", fake), await readHerdrScreen("w100:p100", fake, "ansi")],
				received,
			},
		).toStrictEqual(
			{
				screens: [
					{
						ok: true,
						value: "test screen",
					},
					{
						ok: true,
						value: "test screen",
					},
				],
				received: [
					{
						pane_id: "w100:p100",
						source: "visible",
					},
					{
						pane_id: "w100:p100",
						source: "visible",
						format: "ansi",
						strip_ansi: false,
					},
				],
			},
		);
	});
});
