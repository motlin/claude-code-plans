import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useOpenPluginsPage} from "../customize/open-customize";
import {useNavigate} from "@tanstack/react-router";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";

import {useActiveSessionsIfAvailable} from "../../hooks/use-claude-events";
import {useIdlePrefetch} from "../../hooks/use-idle-prefetch";
import {useDraftFocusView} from "../../hooks/use-session-transcript-mode";
import {useModeBadges} from "../../hooks/use-mode-badges";
import {useSlashCommands} from "../../hooks/use-slash-commands";
import {useAgentMentionProvider} from "../../hooks/use-agent-mention-provider";
import {promptHistoryQueryOptions} from "../../lib/api/prompt-history";
import {homeFolderStatusQueryOptions} from "../../lib/api/home-folder-status";
import {launchHeadlessSession} from "../../lib/api/headless";
import {isNoTerminalHost, launchHerdrSession} from "../../lib/api/herdr";
import {getComposerText, refillRejectedSend, restoreRejectedAttachments} from "../../lib/context-attach";
import {restoreStoredDraft} from "../../lib/composer-draft-store";
import {startFailedOffscreenToast, type StartFailure} from "../../lib/send-rejection";
import {buildClaudeCopyCommand} from "../../lib/claude-launch-command";
import {writeClipboardText} from "../../lib/clipboard";
import {usageQueryOptions} from "../../lib/api/usage";
import {resolveComposerState, withComposerAccountLimits} from "../../lib/composer-state";
import {buildLaunchFlags, type LaunchOptions, LaunchPermissionModeSchema} from "../../lib/launch-options";
import {clampToAvailable, folderChoice, folderModeKey} from "../../lib/folder-permission-mode";
import {launchPermissionModeLabels} from "../../lib/schema-choices";
import {autoDefaultOfferQueryOptions} from "../../lib/api/auto-default-offer";
import {permissionModeConsentQueryOptions} from "../../lib/api/permission-mode-consent";
import
{
	type AutoModeSpawnNotice,
	autoModeSpawnNotice,
	rememberAutoModeSpawnNotice,
} from "../../lib/auto-mode-spawn-notice";
import {autoModeSetupQueryOptions} from "../../lib/api/auto-mode-setup";
import type {TryAutoCoachOffer} from "../../lib/try-auto-coach";
import
{
	onHomeComposerFocusRequest,
	onHomeComposerPrefillRequest,
	requestHomeComposerFocus,
	requestHomeComposerPrefill,
} from "../../lib/home-composer-focus";
import {findLaunchedSession, type PendingLaunch} from "../../lib/palette-start-session";
import {assignLaunchedSession, setPendingLaunchGroup, usePendingLaunchGroup} from "../../lib/session-group-store";
import
{
	addPendingLaunch,
	clearPendingLaunch,
	markPendingLaunchStarted,
	rememberLaunchedMode,
	settlePendingLaunch,
} from "../../lib/pending-launch-store";
import {Composer} from "../composer";
import {LazySendRejectedCard} from "../lazy-send-rejected-card";
import {loadSendRejectedCard} from "../send-rejected-card-loader";
import {useSendRejectionActions} from "../use-send-rejection-actions";
import {useToast} from "../toast-context";
import {UsagePaceBanner} from "../usage-pace-banner";
import {useOpenSettings} from "../settings/open-settings";
import {AutoDefaultOfferDialogs} from "./auto-default-dialogs";
import {ClawdMascot} from "./clawd-mascot";
import {type EnvironmentBarLine, EnvironmentBarLineHost} from "./environment-bar-line";
import {GroupLaunchNote} from "./group-launch-note";
import {useHomeLaunchFolder, useHomeLaunchOptions, useHomeWorktree} from "./launch-folder";
import {useHomeDraftMode} from "./use-home-draft-mode";
import {ProjectPicker} from "./project-picker";
import {HeadlessToggleChip, WorktreeToggleChip} from "./worktree-toggle-chip";

export {HOME_RECENT_LIMIT} from "./launch-folder";

/** Upstream's saved-environment `gone` reason, adapted to a selected folder that no longer exists. */
function folderGoneReason(name: string, path: string): string
{
	return `${name} can’t start: ${path} no longer exists.`;
}

/** The failed-start card is cached by the time a launch can fail: warmed at idle and again when a launch starts. */
const HOME_DOCK_CHUNKS = [loadSendRejectedCard];

/**
 * The docked claude.ai/code home composer: the prompt card over an environment
 * bar that leads with the project folder picker. Sending starts `claude` in a new herdr tab in the chosen project and
 * opens the session once its SessionStart arrives; without herdr it copies the
 * equivalent shell command instead. A `prefill` replaces the draft once on mount (nothing is sent), then
 * `onPrefillApplied` lets the caller drop whatever asked for it.
 */
function dropPendingGroup(): void
{
	setPendingLaunchGroup(null);
}

export function HomeComposer({
	prefill,
	onPrefillApplied,
}: Readonly<
{
	prefill?: string | undefined;
	onPrefillApplied?: (() => void) | undefined;
}> = {})
{
	const navigate = useNavigate();
	const toast = useToast();
	const queryClient = useQueryClient();
	// Upstream's `/usage` on the home draft opens Settings › Usage instead of starting a session.
	const openSettings = useOpenSettings();
	const usageCommand = useMemo(
		() => (
		{
			turnActive: false,
			show: null,
			openSettings: () =>
			{
				openSettings("usage");
			},
		}),
		[openSettings],
	);
	// Upstream's home-draft `/output-style` warning links its settings row; a bare `/mcp` opens Connectors.
	const outputStyleCommand = useMemo(
		() => (
		{
			hasSession: false as const,
			openSettings: () =>
			{
				openSettings("claude-code", "output-style");
			},
		}),
		[openSettings],
	);
	// Upstream's `/skills`: the unified Plugins page in the Settings dialog.
	const openSkills = useOpenPluginsPage();
	const openConnectors = useCallback(() =>
	{
		void navigate(
			{
				to: "/customize/connectors",
			},
		);
	}, [navigate]);
	const {focusView, applyTo: applyFocusPick} = useDraftFocusView();
	const activeSessions = useActiveSessionsIfAvailable();
	useIdlePrefetch(HOME_DOCK_CHUNKS);
	// The draft starts an app-owned headless session instead of a terminal tab.
	const [headless, setHeadless] = useState(false);
	const [pendingLaunch, setPendingLaunch] = useState<
		| (PendingLaunch &
		  {
				worktree: boolean;
				/** The sidebar's skeleton row for this launch (pending-launch store). */
				key: string;
				/** The draft's permission mode, which the session's composer holds until it reports its own. */
				mode: string;
				/** The Auto notice the session's transcript owes, decided before the launch. */
				autoNotice: AutoModeSpawnNotice | null;
		  })
		| null
	>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const projectPickerRef = useRef<HTMLButtonElement>(null);
	// Upstream keeps the failed start's display error in memory only: a reload or remount drops the card.
	const [startFailure, setStartFailure] = useState<StartFailure | null>(null);
	const mountedRef = useRef(true);
	useEffect(() =>
	{
		mountedRef.current = true;
		return () =>
		{
			mountedRef.current = false;
		};
	}, []);
	const rejection = useMemo(
		() =>
			startFailure === null
				? null
				:
					{
						prompt: startFailure.restoredDraft,
						message: startFailure.message,
						nonResendable: false,
					},
		[startFailure],
	);
	const clearStartFailure = useCallback(() =>
	{
		setStartFailure(null);
	}, []);
	const {retryRejection, dismissRejection} = useSendRejectionActions("home", rejection, clearStartFailure);

	const
	{
		projects: startProjects,
		selected: project,
		select: setChosenProjectId,
		dismiss: dismissProject,
		launching,
		setLaunching,
	} = useHomeLaunchFolder();
	const folderStatusQuery = useQuery(homeFolderStatusQueryOptions(project?.projectPath));
	const folderStatus = folderStatusQuery.data;
	const worktree = useHomeWorktree(folderStatus?.isGitRepo);
	// Upstream's Worktree chip latch (`je`/`Ne`): while a new folder's git status loads, the chip keeps its last visibility.
	const statusSettled = project === undefined || !folderStatusQuery.isPending;
	const gitFolder = project !== undefined && folderStatus?.isGitRepo === true;
	const [worktreeShown, setWorktreeShown] = useState(statusSettled && gitFolder);
	if (statusSettled && worktreeShown !== gitFolder) setWorktreeShown(gitFolder);
	const folderGone = project !== undefined && folderStatus?.exists === false;
	const barLine = useMemo<EnvironmentBarLine | null>(
		() =>
			project === undefined || !folderGone
				? null
				:
					{
						kind: "blocking",
						content: (
							<>
								<bdi>{project.name}</bdi> can’t start: <bdi dir="ltr">{project.projectPath}</bdi> no
								longer exists.
							</>
						),
					},
		[project, folderGone],
	);
	const pendingGroup = usePendingLaunchGroup();
	const launchDraft = useHomeLaunchOptions(project?.projectPath);
	const
	{
		draftMode,
		folderModes,
		defaults,
		folderDefaults,
		bypassPermissionsAllowed,
		autoModeIsDefault,
		settled,
		autoLockNote,
		available,
		effectiveMode,
	} = useHomeDraftMode(project?.projectPath, launchDraft.options);
	useAutoGateDemotedToast(settled ? effectiveMode : null, autoLockNote);
	const modeBadges = useModeBadges(project?.projectPath, folderModes.modes);
	const {data: autoDefaultOffer} = useQuery(autoDefaultOfferQueryOptions);
	// The Auto dialogs decide once, so they wait for the folder and its project settings.
	const autoDefaultOfferSettled = defaults !== undefined && project !== undefined && folderDefaults !== undefined;
	const {data: autoModeSetup} = useQuery(autoModeSetupQueryOptions(project?.projectPath));
	const tryAutoCoach = useMemo<TryAutoCoachOffer | undefined>(
		() =>
			autoModeSetup === undefined
				? undefined
				:
					{
						autoModeIsDefault: autoModeSetup.autoModeIsDefault,
						setup: autoModeSetup,
					},
		[autoModeSetup],
	);
	const slashMenu = useSlashCommands(project?.projectPath ?? undefined);
	// Upstream's draft agent: an `@` Agents pick shows as a strip tile and launches `claude --agent <name>`.
	const [selectedAgent, setSelectedAgent] = useState<string | undefined>(undefined);
	const agentProvider = useAgentMentionProvider(setSelectedAgent);
	const mentionProviders = useMemo(() => [agentProvider], [agentProvider]);
	const pickedAgent = useMemo(
		() =>
			selectedAgent === undefined
				? undefined
				:
					{
						name: selectedAgent,
						onRemove: () =>
						{
							setSelectedAgent(undefined);
						},
					},
		[selectedAgent],
	);
	const {data: promptHistory} = useQuery(promptHistoryQueryOptions(undefined));

	// The home bar has no statusline, so its ring reads the account's plan limits, every model's rows (no family).
	const {data: accountUsage} = useQuery(usageQueryOptions);
	const chin = useMemo(
		() =>
			defaults === undefined
				? undefined
				: withComposerAccountLimits(
						resolveComposerState(
							{
								hookPermissionMode: null,
								hookModel: null,
								hookContextWindowSize: null,
								jsonlPermissionMode: null,
								launchedMode: null,
								settingsDefaultMode: draftMode.mode,
								statuslineModel: null,
								statuslineModelId: null,
								lastAssistantModel: null,
								lastAssistantUsage: null,
								lastAssistantEffort: null,
								fastMode: defaults.fastMode,
								fastModeBlocked: defaults.fastModeBlocked,
								settingsModel: defaults.model,
								settingsModelManaged: defaults.modelManaged,
								settingsAvailableModels: defaults.availableModels,
								settingsEffortLevel: defaults.effortLevel,
								statusline: null,
								statuslineUpdatedAt: null,
							},
						),
						accountUsage,
						null,
					),
		[defaults, accountUsage, draftMode.mode],
	);

	useEffect(
		() =>
			onHomeComposerFocusRequest(() =>
			{
				rootRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
			}),
		[],
	);

	// Runs after the Composer's own mount effects, so the prefill wins over the restored draft.
	useEffect(() =>
	{
		if (prefill === undefined) return;
		requestHomeComposerPrefill(prefill);
		onPrefillApplied?.();
	}, [prefill, onPrefillApplied]);

	// The launched session opens once its SessionStart hook arrives over SSE.
	useEffect(() =>
	{
		if (pendingLaunch === null) return;
		const id = findLaunchedSession(activeSessions.values(), pendingLaunch);
		if (id === null) return;
		setPendingLaunch(null);
		settlePendingLaunch(pendingLaunch.key, id);
		rememberLaunchedMode(id, pendingLaunch.mode);
		rememberAutoModeSpawnNotice(id, pendingLaunch.autoNotice);
		assignLaunchedSession(id);
		applyFocusPick(id);
		void navigate(
			{
				to: "/session/$id",
				params:
				{
					id,
				},
			},
		);
	}, [pendingLaunch, activeSessions, navigate, applyFocusPick]);

	/**
	 * Upstream's failed-start restore: the prompt and its tiles go back into the composer under the
	 * start-failed card, or, when home has unmounted, into the stored draft with a toast.
	 */
	function restoreFailedStart(prompt: string, error: unknown)
	{
		if (!mountedRef.current)
		{
			restoreStoredDraft("home", restoreRejectedAttachments("home", prompt, toast) ?? prompt);
			toast(
				{
					kind: "error",
					message: startFailedOffscreenToast(
						{
							promptIsBack: prompt.trim() !== "",
						},
					),
				},
			);
			return;
		}
		refillRejectedSend("home", prompt, toast);
		const message = error instanceof Error && error.message !== "" ? error.message : "Send failed";
		setStartFailure(
			{
				message,
				restoredDraft: getComposerText("home") ?? prompt,
			},
		);
	}

	/** `stay` (⌘⏎) launches without opening the session, leaving home ready for the next prompt. */
	async function launch(prompt: string, launchOptions: LaunchOptions, stay = false)
	{
		if (project === undefined)
		{
			toast(
				{
					kind: "error",
					message: "Choose a project to start a session in.",
				},
			);
			return;
		}
		if (folderGone)
		{
			// The composer clears its draft right after handing the prompt over, so the refill waits for that.
			queueMicrotask(() =>
			{
				refillRejectedSend("home", prompt, toast);
			});
			toast(
				{
					kind: "error",
					message: folderGoneReason(project.name, project.projectPath),
				},
			);
			return;
		}
		// The remembered mode goes on the command line only when the CLI wouldn't start in it by itself.
		const permissionMode =
			launchOptions.permissionMode === undefined
				? draftMode.launchFlag
				: clampToAvailable(launchOptions.permissionMode, available);
		const withMode =
			permissionMode === undefined
				? launchOptions
				:
					{
						...launchOptions,
						permissionMode,
					};
		const args = [
			...buildLaunchFlags(
				worktree.useWorktree
					?
						{
							...withMode,
							worktree: true,
						}
					: withMode,
			),
			...(selectedAgent === undefined ? [] : ["--agent", selectedAgent]),
		];
		const request =
		{
			cwd: project.projectPath,
			prompt,
			...(args.length > 0
				?
					{
						args,
					}
				: {}),
		};
		const mode = permissionMode ?? draftMode.mode;
		// Decided before the request: the CLI marks both notices seen in its own config about a second after it starts.
		const autoNotice = autoModeSpawnNotice(
			{
				mode,
				explicitPick: launchOptions.permissionMode !== undefined || draftMode.source === "folder_pick",
				fallback: launchOptions.permissionMode === undefined && draftMode.source === "fallback",
				autoModeIsDefault,
				noticeEligible: autoDefaultOffer?.noticeEligible === true,
				entryWarningSeen:
					queryClient.getQueryData(permissionModeConsentQueryOptions.queryKey)?.autoConsented !== false,
			},
		);
		const since = Date.now();
		loadSendRejectedCard().catch(() => {});
		// A new start clears the last failure's card, as upstream does.
		setStartFailure(null);
		setLaunching(true);
		const key = addPendingLaunch(
			{
				projectId: project.id,
				projectName: project.name,
				cwd: request.cwd,
				since,
				opens: !stay,
			},
		);
		try
		{
			// Headless: the app spawns and owns the CLI instead of opening a terminal tab for it.
			const {sessionId} = headless ? await launchHeadlessSession(request) : await launchHerdrSession(request);
			// The launch ends this draft, so its Worktree override goes back to the preference and its agent goes.
			worktree.endDraft();
			setSelectedAgent(undefined);
			markPendingLaunchStarted(key, sessionId);
			if (sessionId !== null) rememberAutoModeSpawnNotice(sessionId, autoNotice);
			if (stay)
			{
				applyFocusPick(sessionId);
				if (sessionId === null) setPendingLaunchGroup(null);
				else assignLaunchedSession(sessionId);
				toast(
					{
						kind: "success",
						message: `Started a session in ${project.name}`,
					},
				);
			}
			else
			{
				setPendingLaunch(
					{
						cwd: request.cwd,
						since,
						sessionId,
						worktree: worktree.useWorktree,
						key,
						mode,
						autoNotice,
					},
				);
			}
		}
		catch (error)
		{
			// Without a terminal host the shell command is the way to start; a copy that fails falls back to the card.
			if (!headless && isNoTerminalHost(error) && (await writeClipboardText(buildClaudeCopyCommand(request))))
			{
				toast(
					{
						kind: "success",
						message: "Copied command — no terminal to launch in",
					},
				);
				clearPendingLaunch(key);
				return;
			}
			restoreFailedStart(prompt, error);
			clearPendingLaunch(key);
		}
		finally
		{
			setLaunching(false);
		}
	}

	return (
		<div ref={rootRef} data-home-composer>
			{/* Upstream's home sets the weekly pace banner above the composer */}
			<div className="pb-1.5 empty:hidden">
				<UsagePaceBanner />
				{rejection !== null && (
					<LazySendRejectedCard
						rejection={rejection}
						onRetry={retryRejection}
						onDismiss={dismissRejection}
						data={
						{
							"data-start-failed": "",
						}}
					/>
				)}
			</div>
			{/* Upstream unmounts the line host as soon as the draft starts spawning. */}
			{!launching && pendingLaunch === null && (
				<EnvironmentBarLineHost
					line={barLine}
					note={
						barLine === null && pendingGroup !== null ? (
							<GroupLaunchNote name={pendingGroup.name} placement="line" onDismiss={dropPendingGroup} />
						) : null
					}
				/>
			)}
			{/* Upstream's resident Clawd sits on the composer card's top edge. */}
			<ClawdMascot />
			<Composer
				variant="home"
				draftKey="home"
				onSend={(prompt, launchOptions) => void launch(prompt, launchOptions)}
				onSendAndStay={(prompt, launchOptions) => void launch(prompt, launchOptions, true)}
				disabled={launching}
				deliveryHint={
					pendingLaunch === null
						? undefined
						: pendingLaunch.worktree
							? "Creating worktree…"
							: `Starting session in ${pendingLaunch.cwd}…`
				}
				chin={chin}
				environment={
					<ProjectPicker
						projects={startProjects}
						selected={project}
						onSelect={setChosenProjectId}
						onDismiss={dismissProject}
						triggerRef={projectPickerRef}
					/>
				}
				slashEnvironment={
				{
					value: project?.name ?? "Select project…",
					// Upstream's Environment flyout opens the env bar's picker; with one choice the row is fixed.
					open:
						startProjects.length > 1
							? () =>
								{
									projectPickerRef.current?.click();
								}
							: null,
				}}
				worktreeToggle={
					launching ? undefined : (
						<>
							{worktreeShown && (
								<WorktreeToggleChip
									on={worktree.enabled}
									pending={false}
									onChange={worktree.set}
									onPressed={requestHomeComposerFocus}
								/>
							)}
							<HeadlessToggleChip
								on={headless}
								pending={false}
								onChange={setHeadless}
								onPressed={requestHomeComposerFocus}
							/>
						</>
					)
				}
				{...slashMenu}
				promptHistory={promptHistory?.prompts}
				subscribePrefill={onHomeComposerPrefillRequest}
				bypassPermissionsAllowed={bypassPermissionsAllowed}
				bypassUnavailable={defaults?.bypassUnavailable ?? null}
				modeBadges={modeBadges}
				autoLockNote={autoLockNote}
				permissionCwd={project?.projectPath}
				mentionFolder={project?.projectPath}
				mentionCwd={project?.projectPath}
				mentionProviders={mentionProviders}
				pickedAgent={pickedAgent}
				onPermissionModePick={folderModes.remember}
				launchOptions={launchDraft.options}
				onLaunchOptionsChange={launchDraft.set}
				tryAutoCoach={tryAutoCoach}
				usageCommand={usageCommand}
				outputStyle={outputStyleCommand}
				openConnectors={openConnectors}
				openSkills={openSkills}
				focusView={focusView}
			/>
			<AutoDefaultOfferDialogs
				offer={autoDefaultOfferSettled ? autoDefaultOffer : undefined}
				folderChoice={folderChoice(folderModes.modes, folderModeKey(project?.projectPath))}
				repoDefaultMode={folderDefaults?.repoDefaultMode ?? null}
			/>
			{barLine !== null && pendingGroup !== null && (
				<GroupLaunchNote name={pendingGroup.name} placement="block" onDismiss={dropPendingGroup} />
			)}
		</div>
	);
}

/**
 * Upstream's draft auto-gate demotion warning (c4a83c53b `Mr`): when the draft's effective mode leaves Auto because the
 * picked model can't run it, a warning names the mode it switched to. `mode` is null until the draft's defaults
 * settle, and the first settled mode is only recorded, so a page that loads already clamped stays silent. Upstream's
 * second branch (id `4wXZUI`, "Auto mode isn’t the default for the selected model…") is gated on `FG(modelId)`, which
 * returns a constant false, so it is dormant and left out.
 */
function useAutoGateDemotedToast(mode: string | null, autoLockNote: string | null): void
{
	const toast = useToast();
	const prevRef = useRef<string | null>(null);
	useEffect(() =>
	{
		const prev = prevRef.current;
		prevRef.current = mode;
		if (prev !== "auto" || mode === null || mode === "auto" || autoLockNote === null) return;
		const next = LaunchPermissionModeSchema.safeParse(mode);
		if (!next.success) return;
		toast(
			{
				kind: "warning",
				message: `Auto mode isn’t available for the selected model. Switched to ${launchPermissionModeLabels[next.data]}.`,
				uniqueKey: "epitaxy-auto-gate-demoted",
			},
		);
	}, [mode, autoLockNote, toast]);
}
