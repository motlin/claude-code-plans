import {useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {sendHerdrPrompt} from "../lib/api/herdr";
import {openSessionInFinder} from "../lib/api/sessions";
import {assertNever} from "../lib/assert-never";
import {useSessionArchive} from "../hooks/use-session-archive";
import {useSessionFork} from "../hooks/use-session-fork";
import type {SessionMenuItemId} from "../lib/session-menu-items";
import
{
	claudeAiSessionUrl,
	copySessionLink,
	copySessionResumeCommand,
	openPullRequest,
	vscodeFolderUrl,
} from "../lib/session-open-in";
import {transcriptModeLabels} from "../lib/schema-choices";
import
{
	loadTranscriptViewNudge,
	recordTranscriptViewPick,
	saveTranscriptViewNudge,
	type TranscriptMode,
	TranscriptModeSchema,
} from "../lib/transcript-mode";
import {assign} from "../lib/session-group-store";
import {completedAckAt} from "../lib/failed-row";
import {markCompleted} from "../lib/mark-completed";
import {markSeen, markUnseen} from "../lib/unread-store";
import {moveToSection} from "./sidebar/move-to-section";
import {useToast} from "./toast-context";
import type {TranscriptViewActions} from "./session-actions-menu";

/** Runs one session menu item; shared by the row menu and the titlebar chevron menu. */
export function useSessionMenuRunner({
	sessionId,
	mtime,
	failedAt,
	cwd,
	bridgeSessionId,
	prUrl,
	requestRename,
	setPinned,
	movePinned,
	requestNewGroup,
	toggleNested,
	transcriptView,
	requestNewOutputStyle,
}: SessionMenuRunnerOptions): SessionMenuRun
{
	const queryClient = useQueryClient();
	const toast = useToast();
	const transcriptViewRunner = useTranscriptViewRunner(sessionId, transcriptView);
	const setArchived = useSessionArchive(sessionId);
	const navigate = useNavigate();
	const fork = useSessionFork();

	const revealInFinder = () =>
	{
		openSessionInFinder(sessionId).catch(() =>
		{
			toast(
				{
					kind: "error",
					message: "Couldn’t open the folder in Finder.",
				},
			);
		});
	};

	return (id, value): void =>
	{
		switch (id)
		{
			case "open-live-terminal":
				void navigate(
					{
						to: "/session/$id",
						params:
						{
							id: sessionId,
						},
						search:
						{
							pane: "terminal",
						},
					},
				);
				return;
			case "terminal-view":
				void navigate(
					{
						to: "/session/$id",
						params:
						{
							id: sessionId,
						},
						search:
						{
							view: "terminal",
						},
					},
				);
				return;
			case "open-terminal":
				if (cwd !== null) void copySessionResumeCommand(sessionId, cwd, toast);
				return;
			case "open-vscode":
				if (cwd !== null) window.open(vscodeFolderUrl(cwd), "_self");
				return;
			case "open-finder":
				revealInFinder();
				return;
			case "open-claude-ai":
				if (bridgeSessionId !== null)
				{
					window.open(claudeAiSessionUrl(bridgeSessionId), "_blank", "noopener,noreferrer");
				}
				return;
			case "open-pr":
				if (prUrl !== null) openPullRequest(prUrl);
				return;
			case "move-up":
			case "move-down":
				movePinned?.(id === "move-up" ? -1 : 1);
				return;
			case "pin":
			case "unpin":
				setPinned?.(id === "pin");
				return;
			case "mark-read":
				markSeen(sessionId);
				return;
			case "mark-completed":
				if (mtime === undefined) markSeen(sessionId);
				else markCompleted(sessionId, completedAckAt(mtime, failedAt));
				return;
			case "mark-unread":
				markUnseen(
					sessionId,
					{
						explicit: true,
					},
				);
				return;
			case "copy-link":
				void copySessionLink(sessionId, toast, queryClient);
				return;
			case "rename":
				requestRename();
				return;
			case "archive":
			case "unarchive":
				setArchived(id === "archive");
				return;
			case "fork":
				if (cwd !== null)
					fork(
						{
							sessionId,
							cwd,
						},
					);
				return;
			case "toggle-nested-sessions":
				toggleNested?.();
				return;
			case "move-to-custom-group":
				if (value !== undefined) moveToSection(sessionId, value);
				return;
			case "ungroup":
				assign(sessionId, null);
				return;
			case "new-group":
				requestNewGroup?.();
				return;
			case "transcript-mode":
				transcriptViewRunner.pick(value);
				return;
			case "make-default-transcript-mode":
				transcriptViewRunner.makeCurrentDefault();
				return;
			case "output-style-option":
				// Upstream applies the style through the desktop host with no success toast; locally the CLI's own
				// `/output-style <name>` typed into its pane switches and saves it.
				if (value !== undefined)
				{
					sendHerdrPrompt(sessionId, `/output-style ${value}`).catch(() =>
					{
						toast(
							{
								kind: "error",
								message: "Output style change couldn’t be applied. You can try again.",
							},
						);
					});
				}
				return;
			case "new-output-style":
				requestNewOutputStyle?.();
				return;
			case "open-in":
			case "move-to-group":
			case "transcript-view":
			case "output-style":
				return;
			default:
				assertNever(id);
		}
	};
}

export interface SessionMenuRunnerOptions
{
	sessionId: string;
	/** The row's transcript mtime, which "Mark as completed" acks at (upstream acks at `updated_at`). */
	mtime?: string;
	/** When the row's last turn failed; Mark as completed acks at the later of it and `mtime`. */
	failedAt?: string | undefined;
	cwd: string | null;
	bridgeSessionId: string | null;
	prUrl: string | null;
	/** Opens the inline rename input once the menu has finished closing. */
	requestRename: () => void;
	/** Pin/Unpin; surfaces without the pin item leave it out. */
	setPinned?: (pinned: boolean) => void;
	/** Move up / Move down within the sidebar Pinned section. */
	movePinned?: (delta: -1 | 1) => void;
	/** Opens the New group dialog for Move to group ▸ New group…. */
	requestNewGroup?: () => void;
	/** Hide/Show nested sessions: folds or unfolds a family head's nested rows. */
	toggleNested?: () => void;
	/** The session's transcript view, for the header's Transcript view submenu. */
	transcriptView?: TranscriptViewActions;
	/** Opens the New output style dialog for Output style ▸ New style…. */
	requestNewOutputStyle?: () => void;
}

/** Runs a menu item; radios also pass their value (a Move to group target, a transcript mode or an output style). */
export type SessionMenuRun = (id: SessionMenuItemId, value?: string) => void;

/** Transcript view ▸ radios and Make default, with upstream's toasts and default-view nudge. */
function useTranscriptViewRunner(sessionId: string, view: TranscriptViewActions | undefined)
{
	const toast = useToast();
	const makeDefault = (mode: TranscriptMode) =>
	{
		view?.makeDefault(mode);
		toast(
			{
				kind: "success",
				message: `${transcriptModeLabels[mode]} is now the default view.`,
			},
		);
	};
	const pick = (value: string | undefined) =>
	{
		const parsed = TranscriptModeSchema.safeParse(value);
		if (view === undefined || !parsed.success || parsed.data === view.mode) return;
		const mode = parsed.data;
		view.setMode(mode);
		const {state, due} = recordTranscriptViewPick(
			loadTranscriptViewNudge(),
			{
				sessionId,
				mode,
				defaultMode: view.defaultMode,
			},
		);
		saveTranscriptViewNudge(state);
		if (!due) return;
		const label = transcriptModeLabels[mode];
		toast(
			{
				kind: "success",
				message: `Make ${label} your default view?`,
				description: `You’ve picked ${label} in more than one session. You can change the default anytime in Settings.`,
				action:
				{
					label: "Make default",
					onAction: () =>
					{
						makeDefault(mode);
					},
				},
			},
		);
	};
	const makeCurrentDefault = () =>
	{
		if (view !== undefined) makeDefault(view.mode);
	};
	return {
		pick,
		makeCurrentDefault,
	};
}
