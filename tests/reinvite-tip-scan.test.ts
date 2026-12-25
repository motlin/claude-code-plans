import {describe, expect, it} from "vite-plus/test";
import {type ReinviteAnchor, type ReinviteScanEntry, firstNewPolicyDenial} from "../src/lib/reinvite-tip-scan";

const ran = (id: string) => (
{
	id,
	blocked: false,
	interrupted: false,
});
const denied = (id: string) => (
{
	...ran(id),
	blocked: true,
});
const cutShort = (id: string) => (
{
	...denied(id),
	interrupted: true,
});
function entry(id: string, ...calls: ReinviteScanEntry["calls"]): ReinviteScanEntry
{
	return {
		id,
		calls,
	};
}

const HISTORY = [entry("entry-1", denied("old-1")), entry("entry-2", ran("old-2"), denied("old-3"))];
const ANCHOR: ReinviteAnchor =
{
	entryId: "entry-2",
	lastCallId: "old-3",
	callId: null,
};

describe("firstNewPolicyDenial", () =>
{
	it("anchors at the newest entry, then latches the first denial after it", () =>
	{
		const latched =
		{
			...ANCHOR,
			callId: "new-3",
		};
		const cases: [string, ReinviteScanEntry[], ReinviteAnchor | null, ReinviteAnchor][] = [
			["first run anchors past the history", HISTORY, null, ANCHOR],
			[
				"an empty transcript has no history",
				[],
				null,
				{
					entryId: null,
					lastCallId: null,
					callId: null,
				},
			],
			[
				"everything after an empty transcript is new",
				HISTORY,
				{
					entryId: null,
					lastCallId: null,
					callId: null,
				},
				{
					entryId: null,
					lastCallId: null,
					callId: "old-1",
				},
			],
			["denials at or before the anchor are old", HISTORY, ANCHOR, ANCHOR],
			[
				"a later call of the anchor's own entry is new",
				[entry("entry-2", ran("old-2"), denied("old-3"), denied("new-3"))],
				ANCHOR,
				latched,
			],
			[
				"skips calls that ran or were interrupted",
				[...HISTORY, entry("entry-3", ran("new-1"), cutShort("new-2")), entry("entry-4", denied("new-3"))],
				ANCHOR,
				latched,
			],
			[
				"an anchor entry without calls makes only later entries new",
				[entry("prompt"), entry("entry-3", denied("new-3"))],
				{
					entryId: "prompt",
					lastCallId: null,
					callId: null,
				},
				{
					entryId: "prompt",
					lastCallId: null,
					callId: "new-3",
				},
			],
			[
				"moves to the newest entry once the anchor's is gone",
				[entry("entry-1", denied("old-1")), entry("entry-5", denied("new-3"))],
				ANCHOR,
				{
					entryId: "entry-5",
					lastCallId: "new-3",
					callId: null,
				},
			],
			[
				"keeps the first hit across later denials",
				[...HISTORY, entry("entry-3", denied("new-9"))],
				latched,
				latched,
			],
		];
		expect(cases.map(([name, entries, anchor]) => [name, firstNewPolicyDenial(entries, anchor)])).toStrictEqual(
			cases.map(([name, , , next]) => [name, next]),
		);
	});
});
