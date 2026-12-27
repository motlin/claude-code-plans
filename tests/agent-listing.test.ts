import {describe, expect, it} from "vite-plus/test";

import {parseAgentListing} from "../src/lib/agent-listing";

const NAMES = new Map([["fake-id-1", "Fake description"]]);
const nameOf = (id: string) => NAMES.get(id) ?? null;

describe("parseAgentListing (upstream Ga)", () =>
{
	it("reads every section's rows and the notes", () =>
	{
		const result = [
			"Fake preamble.",
			"Subagents (1):\n  fake-id-1 [abcdef01]  ·  general-purpose  ·  completed",
			"Teammates (1):\n  fake-mate  ·  says it was idle  ·  requires_action",
			[
				"Peer sessions (9):",
				"  fake-a [session_fake1]  ·  interactive  ·  waiting  ·  started 3d ago",
				"  fake-b [local_fake-1]  ·  busy",
				"  fake-c [fake]  ·  started 3d ago  ·  cloud session",
				"  (fake note)",
			].join("\n"),
			"(fake footer)",
		].join("\n\n");

		expect(parseAgentListing(result, nameOf)).toStrictEqual(
			{
				sections: [
					{
						title: "Subagents",
						count: 1,
						rows: [
							{
								name: "Fake description",
								status: "completed",
								type: "general-purpose",
							},
						],
					},
					{
						title: "Teammates",
						count: 1,
						rows: [
							{
								name: "fake-mate",
								status: "requires action",
							},
						],
					},
					{
						title: "Peer sessions",
						count: 9,
						rows: [
							{
								name: "fake-a",
								status: "waiting",
								type: "interactive",
							},
							{
								name: "fake-b",
								status: "busy",
							},
							{
								name: "fake-c [fake]",
								type: "cloud session",
							},
						],
					},
				],
				notes: ["(fake note)", "(fake footer)"],
			},
		);
	});

	it("reads nobody listed as a line without its detail, and refuses an unindented row", () =>
	{
		expect(
			{
				nobody: parseAgentListing("No reachable agents (fake detail).", nameOf),
				unindented: parseAgentListing("Subagents (1):\nfake-a  ·  idle", nameOf),
				prose: parseAgentListing("Fake prose.", nameOf),
			},
		).toStrictEqual(
			{
				nobody:
				{
					sections: [],
					notes: [],
					nothingListed: "No reachable agents.",
				},
				unindented: undefined,
				prose: undefined,
			},
		);
	});
});
