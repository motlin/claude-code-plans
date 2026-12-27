// @vitest-environment jsdom

import {renderHook} from "@testing-library/react";
import {describe, expect, it} from "vite-plus/test";

import {consumeFilesFocus, requestFilesFocus} from "../src/components/panes/files-filter-focus";
import {acknowledgeApproval, isApprovalAnswered, markApprovalAnswered} from "../src/lib/answered-approvals";
import {holdAnswered, isAnsweredHeld} from "../src/lib/answered-sessions";
import {approvalEnterSeen, markApprovalEnterSeen} from "../src/lib/approval-enter-seen";
import {ack, ackedAt} from "../src/lib/awaiting-ack-store";
import {getDiffComments, openDiffCommentDraft, saveDiffComment} from "../src/lib/diff-comments";
import {dismissTasks, useDismissedTasks} from "../src/lib/dismissed-tasks";
import {addFailedSend, readFailedSends} from "../src/lib/failed-send-store";
import
{
	isQuestionCardSent,
	markQuestionCardSeen,
	markQuestionCardSent,
	readQuestionCardState,
	wasQuestionCardSeen,
	writeQuestionCardState,
} from "../src/lib/question-card-store";
import {reviewFindingsSnapshot, setReviewFindings} from "../src/lib/review-findings-store";
import {dispatchTerminalTabs, useShellTabs} from "../src/lib/shell-tabs";
import
{
	getDraftInFocus,
	pickTranscriptMode,
	setDraftInFocus,
	useTranscriptModeOverrides,
	viewBeforeFocus,
} from "../src/lib/transcript-mode-store";

const STATE =
{
	page: 0,
	drafts: [
		{
			selected: [0],
			other: "",
			otherChosen: false,
		},
	],
	skipped: [false],
};

// The shared-dom pool runs many files in one module graph, so module-level stores must start every test empty.
// The tests in this file run in either order: the one that arms the stores and the one that expects them empty.
describe("module-level stores reset after every test, as a fresh module would start", () =>
{
	it("arms holds, marks, acknowledgements, drafts, sent and seen cards, and a Files focus request without cleaning up", () =>
	{
		holdAnswered("s-leak", "toolu_leak");
		markApprovalAnswered("s-leak", "toolu_marked");
		acknowledgeApproval("s-leak", "toolu_acknowledged", "Bash");
		writeQuestionCardState("card-leak", STATE);
		markQuestionCardSent("card-leak-sent", STATE, "s-leak");
		markQuestionCardSeen("card-leak");
		requestFilesFocus("list");

		expect(isAnsweredHeld("s-leak")).toStrictEqual(true);
	});

	it("starts with none of them", () =>
	{
		expect(
			{
				held: isAnsweredHeld("s-leak"),
				marked: isApprovalAnswered("s-leak", "toolu_marked"),
				acknowledged: isApprovalAnswered("s-leak", "toolu_acknowledged"),
				draft: readQuestionCardState("card-leak", 1),
				sent: isQuestionCardSent("card-leak-sent"),
				seen: wasQuestionCardSeen("card-leak"),
				filesFocus: consumeFilesFocus(),
			},
		).toStrictEqual(
			{
				held: false,
				marked: false,
				acknowledged: false,
				draft: null,
				sent: false,
				seen: false,
				filesFocus: null,
			},
		);
	});
});

// These stores read storage once and then trust their memory, so clearing storage between files does not empty them: the
// next write puts an earlier file's entries back. As above, the two tests run in either order.
describe("stores that keep what they read from storage forget it after every test, as a reload would", () =>
{
	it("fills each store without cleaning up", () =>
	{
		pickTranscriptMode("s-leak", "verbose");
		viewBeforeFocus.set("s-leak", "thinking");
		setDraftInFocus(true);
		ack("s-leak", 1000);
		dismissTasks("s-leak", ["task-leak"]);
		addFailedSend(
			"s-leak",
			{
				id: "failed-leak",
				prompt: "leaked prompt",
				sentAt: "2000-01-01T00:00:00.000Z",
			},
		);
		dispatchTerminalTabs(
			"s-leak",
			{
				type: "add",
				ptyKey: "pty-leak",
			},
		);
		setReviewFindings("s-leak", []);
		const commentId = openDiffCommentDraft(
			"s-leak",
			{
				path: "leak.ts",
				side: "additions",
				line: 1,
			},
		);
		saveDiffComment("s-leak", commentId, "leaked comment");
		markApprovalEnterSeen("approval-leak");

		expect(ackedAt("s-leak")).toStrictEqual(1000);
	});

	it("starts with nothing once storage is cleared, as it is before every file", () =>
	{
		localStorage.clear();
		sessionStorage.clear();

		expect(
			{
				transcriptModes: renderHook(() => useTranscriptModeOverrides()).result.current,
				viewBeforeFocus: [...viewBeforeFocus],
				draftInFocus: getDraftInFocus(),
				ackedAt: ackedAt("s-leak"),
				dismissedTasks: [...renderHook(() => useDismissedTasks("s-leak")).result.current],
				failedSends: readFailedSends("s-leak"),
				shellTabs: renderHook(() => useShellTabs("s-leak")).result.current.tabs,
				reviewFindings: reviewFindingsSnapshot().findingsBySession,
				diffComments: getDiffComments("s-leak"),
				approvalEnterSeen: approvalEnterSeen("approval-leak"),
			},
		).toStrictEqual(
			{
				transcriptModes: {},
				viewBeforeFocus: [],
				draftInFocus: undefined,
				ackedAt: undefined,
				dismissedTasks: [],
				failedSends: [],
				shellTabs: [],
				reviewFindings: {},
				diffComments:
				{
					drafts: [],
					queued: [],
				},
				approvalEnterSeen: false,
			},
		);
	});
});

// A test that writes document.body directly leaves nodes Testing Library's cleanup never mounted, and under the
// shared-dom pool they turned up in whichever file the worker ran next (a stray <p> broke a getByRole("paragraph")).
describe("the shared document's body empties after every test, as a fresh page would start", () =>
{
	it("writes the body directly without cleaning up", () =>
	{
		document.body.innerHTML = '<p id="leak">left behind</p>';

		expect(document.querySelector("#leak")?.textContent).toStrictEqual("left behind");
	});

	it("starts with an empty body", () =>
	{
		expect(document.body.innerHTML).toStrictEqual("");
	});
});
