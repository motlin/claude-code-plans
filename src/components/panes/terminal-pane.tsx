import {Ellipsis} from "lucide-react";
import {useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {z} from "zod";

import {useShortcut, useShortcutKeys} from "../../hooks/use-shortcut";
import {useReducedMotion} from "../../lib/reduced-motion";
import {dispatchTerminalTabs, useShellTabs} from "../../lib/shell-tabs";
import
{
	setTerminalCopyOnSelect,
	setTerminalCursorBlink,
	setTerminalCursorStyle,
	setTerminalScrollback,
	TERMINAL_CURSOR_STYLES,
	TERMINAL_SCROLLBACK_CHOICES,
	type TerminalCursorStyle,
	useTerminalPrefs,
} from "../../lib/terminal-prefs";
import
{
	CLAUDE_TAB_ID,
	type CloseGuard,
	closeGuard,
	cycleTerminalTab,
	type ShellTab,
	terminalTabLabel,
	type TerminalTabsAction,
} from "../../lib/terminal-tabs";
import {ConfirmDialog} from "../confirm-dialog";
import {type ConnectionStatus, HerdrTerminal} from "../herdr-terminal";
import {ShellTerminal} from "../shell-terminal";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import
{
	Menu,
	MenuCheckboxItem,
	MenuContent,
	MenuGroup,
	MenuItem,
	MenuRadioGroup,
	MenuRadioItem,
	MenuSeparator,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger,
	MenuTrigger,
} from "../ui/menu";
import {Tooltip} from "../ui/tooltip";
import type {PaneChrome} from "./pane-registry";
import {PaneHeaderRow} from "./pane-header-row";
import {consumePendingNewTerminal, consumePendingTerminalFocus, subscribeNewTerminal} from "./pending-terminal-focus";
import {GHOST_ICON_BUTTON, type TerminalTabActions, TerminalTabStrip} from "./terminal-tab-strip";
import {useOptionalPaneHost} from "./pane-host-context";
import {PanePagesContext, type PublishedPages, usePublishPages} from "./pane-pages-context";

const STATUS_LABELS: Readonly<Record<ConnectionStatus, string>> =
{
	connecting: "Connecting",
	live: "Live",
	reconnecting: "Reconnecting",
	closed: "Closed",
	error: "Error",
};

function StatusChip({status}: {status: ConnectionStatus})
{
	return (
		<span
			data-terminal-status={status}
			aria-live="polite"
			className="flex shrink-0 items-center gap-1 rounded-full bg-alpha-2 px-1.5 text-caption text-secondary"
		>
			<span
				aria-hidden="true"
				className={`size-1.5 rounded-full ${
					status === "live" ? "bg-success-000" : status === "error" ? "bg-danger-000" : "bg-fill-control"
				}`}
			/>
			{STATUS_LABELS[status]}
		</span>
	);
}

const ShellCreatedResponse = z
	.object(
		{
			ptyKey: z.string().min(1),
		},
	)
	.strict();
const ShellErrorResponse = z
	.object(
		{
			error: z.string().min(1),
		},
	)
	.strict();
const ShellBusyResponse = z
	.object(
		{
			busy: z.array(z.string()),
		},
	)
	.strict();

async function startShell(sessionId: string): Promise<string>
{
	const response = await fetch(
		`/api/sessions/${encodeURIComponent(sessionId)}/shell`,
		{
			method: "POST",
			credentials: "same-origin",
			headers:
			{
				"Content-Type": "application/json",
			},
			body: JSON.stringify({}),
		},
	);
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok)
	{
		const failure = ShellErrorResponse.safeParse(body);
		throw new Error(failure.success ? failure.data.error : "Failed to start shell");
	}
	return ShellCreatedResponse.parse(body).ptyKey;
}

/** The shells still running a foreground command; none when the server cannot say. */
async function busyShells(ptyKeys: readonly string[]): Promise<ReadonlySet<string>>
{
	try
	{
		const response = await fetch(
			"/api/shell-busy",
			{
				method: "POST",
				credentials: "same-origin",
				headers:
				{
					"Content-Type": "application/json",
				},
				body: JSON.stringify(
					{
						ptyKeys,
					},
				),
			},
		);
		if (!response.ok) return new Set();
		return new Set(ShellBusyResponse.parse(await response.json()).busy);
	}
	catch
	{
		return new Set();
	}
}

export interface TerminalPaneAvailability
{
	/** herdr has a live pane running this session's TUI: show the Claude tab. */
	livePane: boolean;
	/** The Claude tab accepts input (herdr writes enabled). */
	interactive: boolean;
	/** Shell tabs are enabled in settings. */
	shells: boolean;
}

interface PendingClose
{
	guard: Extract<
		CloseGuard,
		{
			confirm: true;
		}
	>;
	apply: () => void;
	/** Runs if the person keeps the terminals. */
	decline: () => void;
}

function isFocusInTerminalPane(): boolean
{
	return document.activeElement?.closest('[data-pane-kind="terminal"]') != null;
}

const PANEL_CLASS =
	"flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[inherit] outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-[inset_0_0_0_1px_var(--upstream-fill-accent),inset_0_0_6px_1px_color-mix(in_srgb,var(--upstream-fill-accent)_20%,transparent)]";

/** The Claude tab once herdr closes the session's pane: the TUI is gone, the transcript stays. */
function SessionEnded({sessionId}: {sessionId: string})
{
	const host = useOptionalPaneHost();
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-1 p-4 text-center">
			<p className="text-body text-primary">Session ended</p>
			<a
				href={`/session/${encodeURIComponent(sessionId)}`}
				onClick={(event) =>
				{
					if (host === null) return;
					if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
					event.preventDefault();
					host.closePane("terminal");
				}}
				className="text-body text-accent-100 hover:underline"
			>
				View transcript
			</a>
		</div>
	);
}

/** The `/terminals/$sessionId` pop-out of a session's Terminal pane. */
function terminalPopOutHref(sessionId: string): string
{
	return `/terminals/${encodeURIComponent(sessionId)}`;
}

const CURSOR_STYLE_LABELS: Readonly<Record<TerminalCursorStyle, string>> =
{
	block: "Block",
	bar: "Bar",
	underline: "Underline",
};

const BLINK_REDUCED_MOTION_REASON =
	"This isn’t available while reduced motion is on. To use it, turn off reduced motion in your system settings and set Motion to System in Settings → Appearance.";

function scrollbackLabel(lines: number): string
{
	return `${lines.toLocaleString("en-US")} lines`;
}

/** Upstream's `terminal-view` menu group: the terminal prefs, kept per browser. */
function TerminalViewItems()
{
	const prefs = useTerminalPrefs();
	const reducedMotion = useReducedMotion();
	return (
		<MenuGroup>
			<MenuSub>
				<MenuSubTrigger value={CURSOR_STYLE_LABELS[prefs.cursorStyle]}>Cursor style</MenuSubTrigger>
				<MenuSubContent>
					<MenuRadioGroup value={prefs.cursorStyle} onValueChange={setTerminalCursorStyle}>
						{TERMINAL_CURSOR_STYLES.map((style) => (
							<MenuRadioItem key={style} value={style} closeOnClick>
								{CURSOR_STYLE_LABELS[style]}
							</MenuRadioItem>
						))}
					</MenuRadioGroup>
				</MenuSubContent>
			</MenuSub>
			<MenuCheckboxItem
				checked={prefs.cursorBlink}
				onCheckedChange={setTerminalCursorBlink}
				disabled={reducedMotion}
				disabledReason={BLINK_REDUCED_MOTION_REASON}
			>
				Blink cursor
			</MenuCheckboxItem>
			<MenuCheckboxItem checked={prefs.copyOnSelect} onCheckedChange={setTerminalCopyOnSelect}>
				Copy on select
			</MenuCheckboxItem>
			<MenuSub>
				<MenuSubTrigger value={scrollbackLabel(prefs.scrollback)}>Scrollback</MenuSubTrigger>
				<MenuSubContent>
					<MenuRadioGroup value={prefs.scrollback} onValueChange={setTerminalScrollback}>
						{TERMINAL_SCROLLBACK_CHOICES.map((lines) => (
							<MenuRadioItem key={lines} value={lines} closeOnClick>
								{scrollbackLabel(lines)}
							</MenuRadioItem>
						))}
					</MenuRadioGroup>
				</MenuSubContent>
			</MenuSub>
		</MenuGroup>
	);
}

/**
 * Upstream's pane header menu: "Open in new window" and the terminal prefs, plus locally "Open terminal
 * here" (a herdr shell tab in the session's directory) when the page offers it.
 */
function PaneHeaderMenu({
	sessionId,
	onOpenTerminalHere,
}: {
	sessionId: string;
	onOpenTerminalHere?: (() => void) | undefined;
})
{
	return (
		<Menu>
			<MenuTrigger aria-label="More options" title="More options" className={GHOST_ICON_BUTTON}>
				<Ellipsis aria-hidden="true" className="size-4" />
			</MenuTrigger>
			<MenuContent>
				<MenuItem onSelect={() => window.open(terminalPopOutHref(sessionId), "_blank", "noopener")}>
					Open in new window
				</MenuItem>
				{onOpenTerminalHere !== undefined && (
					<MenuItem onSelect={onOpenTerminalHere}>Open terminal here</MenuItem>
				)}
				<MenuSeparator />
				<TerminalViewItems />
			</MenuContent>
		</Menu>
	);
}

/**
 * The session Terminal pane. Upstream's tabs are plain shells, and so are
 * the **Shell** tabs here. Locally the first tab is **Claude**, the live
 * herdr pane running this session's TUI, whenever herdr has one; once herdr
 * closes that pane the tab stays behind as "Session ended". In the side panel
 * the tabs show in its strip and the pane draws no header of its own.
 *
 * `standalone` places it outside the tile host, as the full-bleed
 * `/terminals/$sessionId` pop-out: no Move, Expand, Close or header menu.
 */
export function TerminalPane({
	sessionId,
	availability,
	claudeEnded,
	chrome,
	standalone = false,
	onOpenTerminalHere,
}: {
	sessionId: string;
	availability: TerminalPaneAvailability;
	claudeEnded: boolean;
	chrome?: PaneChrome;
	standalone?: boolean;
	/** Opens a herdr shell in the session's directory; a rejection shows in the pane's error line. */
	onOpenTerminalHere?: (() => Promise<void>) | undefined;
})
{
	const {livePane, interactive, shells} = availability;
	const showClaude = livePane || claudeEnded;
	const focusRef = useRef<HTMLDivElement>(null);
	const [claudeStatus, setClaudeStatus] = useState<ConnectionStatus>("connecting");
	const [shellStatuses, setShellStatuses] = useState<Readonly<Record<string, ConnectionStatus>>>({});
	const [starting, setStarting] = useState(false);
	const [error, setError] = useState("");
	const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
	// Confirming closes the dialog too, which must not count as declining.
	const confirmedClose = useRef(false);
	const shellTabs = useShellTabs(sessionId);
	const autoStarted = useRef(false);
	// Null in the pane's own tile; in the side panel the strip shows the terminal tabs.
	const panePages = useContext(PanePagesContext);
	const shown = panePages?.shown !== false;

	const tabIds = [...(showClaude ? [CLAUDE_TAB_ID] : []), ...shellTabs.tabs.map((tab) => tab.id)];
	const active =
		shellTabs.active !== null && tabIds.includes(shellTabs.active) ? shellTabs.active : (tabIds[0] ?? null);

	const newTerminal = useCallback(async () =>
	{
		setStarting(true);
		setError("");
		try
		{
			dispatchTerminalTabs(
				sessionId,
				{
					type: "add",
					ptyKey: await startShell(sessionId),
				},
			);
			// Upstream's addTab makes the new tab active and focuses its terminal.
			requestAnimationFrame(() => focusRef.current?.focus());
		}
		catch (cause)
		{
			setError(cause instanceof Error ? cause.message : String(cause));
		}
		finally
		{
			setStarting(false);
		}
	}, [sessionId]);

	useEffect(() =>
	{
		if (shown && consumePendingTerminalFocus()) focusRef.current?.focus();
	}, [shown]);

	// ⌃⇧` from outside the pane. Upstream's opener reuses a lone tab whose shell hasn't started, so when the pane is
	// about to start (or is starting) its first shell on its own, that shell is the new one.
	const newTerminalRef = useRef(newTerminal);
	newTerminalRef.current = newTerminal;
	const startsOwnShellRef = useRef(false);
	startsOwnShellRef.current = !showClaude && shellTabs.tabs.length === 0;
	useEffect(() =>
	{
		const answer = () =>
		{
			if (!consumePendingNewTerminal() || startsOwnShellRef.current) return;
			void newTerminalRef.current();
		};
		answer();
		return subscribeNewTerminal(answer);
	}, []);

	useEffect(() =>
	{
		if (!shown || showClaude || !shells || shellTabs.tabs.length > 0 || autoStarted.current) return;
		autoStarted.current = true;
		void newTerminal();
	}, [shown, showClaude, shells, shellTabs.tabs.length, newTerminal]);

	const shellStatusChange = useCallback(
		(id: string) => (status: ConnectionStatus) =>
		{
			setShellStatuses((current) =>
				current[id] === status
					? current
					:
						{
							...current,
							[id]: status,
						},
			);
		},
		[],
	);
	const statusHandlers = useMemo(
		() => new Map(shellTabs.tabs.map((tab) => [tab.id, shellStatusChange(tab.id)])),
		[shellTabs.tabs, shellStatusChange],
	);
	const closedHandlers = useMemo(
		() =>
			new Map(
				shellTabs.tabs.map((tab) => [
					tab.id,
					() =>
					{
						dispatchTerminalTabs(
							sessionId,
							{
								type: "remove",
								id: tab.id,
							},
						);
					},
				]),
			),
		[shellTabs.tabs, sessionId],
	);
	const restartHandlers = useMemo(
		() =>
			new Map(
				shellTabs.tabs.map((tab) => [
					tab.id,
					async () =>
					{
						const ptyKey = await startShell(sessionId);
						dispatchTerminalTabs(
							sessionId,
							{
								type: "restart",
								id: tab.id,
								ptyKey,
							},
						);
					},
				]),
			),
		[shellTabs.tabs, sessionId],
	);

	const activate = useCallback(
		(id: string) =>
		{
			dispatchTerminalTabs(
				sessionId,
				{
					type: "select",
					id,
				},
			);
			requestAnimationFrame(() => focusRef.current?.focus());
		},
		[sessionId],
	);

	// Upstream's pane-scoped New / Next / Previous terminal: only while focus is in the pane; the session-wide ⌃⇧`
	// handler takes New terminal everywhere else.
	useShortcut(
		"new_terminal",
		() =>
		{
			if (!isFocusInTerminalPane()) return false;
			if (!starting) void newTerminal();
			return true;
		},
		{
			disabled: !shells,
		},
	);
	const cycle = (dir: 1 | -1) =>
	{
		if (!isFocusInTerminalPane()) return false;
		const target = cycleTerminalTab(tabIds, active, dir);
		if (target !== null) activate(target);
		return true;
	};
	const multipleTabs = tabIds.length > 1;
	useShortcut(
		"next_terminal",
		() => cycle(1),
		{
			disabled: !multipleTabs,
		},
	);
	useShortcut(
		"prev_terminal",
		() => cycle(-1),
		{
			disabled: !multipleTabs,
		},
	);
	const newTerminalKeys = useShortcutKeys("new_terminal");

	const tabActions = useMemo<TerminalTabActions & Pick<PublishedPages, "closeMany">>(() =>
	{
		const guardedClose = async (
			kind: "close" | "close-others" | "close-many",
			targets: readonly ShellTab[],
			actions: readonly TerminalTabsAction[],
			decline: () => void = noop,
		) =>
		{
			if (targets.length === 0) return;
			const apply = () =>
			{
				for (const action of actions) dispatchTerminalTabs(sessionId, action);
			};
			const guard = closeGuard(kind, targets, await busyShells(targets.map((tab) => tab.ptyKey)));
			if (guard.confirm)
				setPendingClose(
					{
						guard,
						apply,
						decline,
					},
				);
			else apply();
		};
		return {
			rename: (id, title) =>
			{
				dispatchTerminalTabs(
					sessionId,
					{
						type: "rename",
						id,
						title,
					},
				);
			},
			close: (id) =>
				void guardedClose(
					"close",
					shellTabs.tabs.filter((tab) => tab.id === id),
					[
						{
							type: "request-close",
							ids: [id],
						},
					],
				),
			closeOthers: (id) =>
				void guardedClose(
					"close-others",
					shellTabs.tabs.filter((tab) => tab.id !== id),
					[
						{
							type: "close-others",
							id,
						},
					],
				),
			closeMany: (ids, show, onDeclined) =>
			{
				const targets = shellTabs.tabs.filter((tab) => ids.includes(tab.id));
				// The strip closes the pane along with its last terminal, so no first shell may take its place.
				if (targets.length === shellTabs.tabs.length) autoStarted.current = true;
				void guardedClose(
					targets.length === 1 ? "close" : "close-many",
					targets,
					[
						{
							type: "request-close",
							ids,
						},
						...(show === null
							? []
							: [
									{
										type: "select" as const,
										id: show,
									},
								]),
					],
					onDeclined,
				);
			},
			move: (id, delta) =>
			{
				dispatchTerminalTabs(
					sessionId,
					{
						type: "move",
						id,
						delta,
					},
				);
			},
		};
	}, [sessionId, shellTabs.tabs]);

	const activeStatus =
		active === CLAUDE_TAB_ID
			? claudeEnded
				? "closed"
				: claudeStatus
			: active === null
				? null
				: (shellStatuses[active] ?? "connecting");

	const openTerminalHere = useMemo(
		() =>
			onOpenTerminalHere === undefined
				? undefined
				: () =>
					{
						setError("");
						onOpenTerminalHere().catch((cause: unknown) =>
						{
							setError(cause instanceof Error ? cause.message : String(cause));
						});
					},
		[onOpenTerminalHere],
	);

	// Published with no tab too, so the strip's + menu can still add one.
	const pages = useMemo<PublishedPages>(
		() => (
		{
			tabs: [
				...(showClaude
					? [
							{
								id: CLAUDE_TAB_ID,
								label: "Claude",
								icon: undefined,
								detail: undefined,
								preview: false,
								pinned: true as const,
							},
						]
					: []),
				...shellTabs.tabs.map((tab) => (
				{
					id: tab.id,
					label: terminalTabLabel(tab),
					...(tab.name === undefined
						? {}
						:
							{
								name: tab.name,
							}),
					icon: undefined,
					detail: undefined,
					preview: false,
				})),
			],
			activeId: active,
			showPaneTab: false,
			activate,
			reselect: activate,
			close: tabActions.close,
			closeMany: tabActions.closeMany,
			reorder: tabActions.move,
			rename: tabActions.rename,
			...(shells
				?
					{
						create:
						{
							label: "New terminal",
							disabled: starting,
							run: () => void newTerminal(),
						},
					}
				: {}),
			headerActions: (
				<>
					{activeStatus !== null && <StatusChip status={activeStatus} />}
					<PaneHeaderMenu sessionId={sessionId} onOpenTerminalHere={openTerminalHere} />
				</>
			),
			// The strip's own close rows cover the shells, as upstream's terminal pages leave them to it.
			renderTabMenuItems: () => null,
		}),
		[
			showClaude,
			shellTabs.tabs,
			active,
			activate,
			tabActions,
			shells,
			starting,
			newTerminal,
			activeStatus,
			sessionId,
			openTerminalHere,
		],
	);
	usePublishPages("terminal", pages);

	const surface = (
		<>
			{panePages === null && (
				<PaneHeaderRow
					label="Terminal"
					title={
						<div className="flex min-w-0 items-center gap-1.5">
							<TerminalTabStrip
								showClaude={showClaude}
								tabs={shellTabs.tabs}
								active={active}
								actions={tabActions}
								onActivate={activate}
							/>
							{shells && (
								<Tooltip content="New terminal" shortcut={newTerminalKeys.keys} side="bottom">
									<CdsButton
										variant="ghost"
										iconOnly
										icon={<Icon name="Add" size="auto" />}
										aria-label="New terminal"
										aria-keyshortcuts={newTerminalKeys.ariaKeyShortcuts}
										// Upstream's tab strip while `createBusy`, in its default words. Its own Terminal strip never
										// sets that: there a tab opens before its shell, here only once the shell has started.
										busy={starting}
										busyLabel="Opening new tab…"
										onClick={() => void newTerminal()}
									/>
								</Tooltip>
							)}
							{activeStatus !== null && <StatusChip status={activeStatus} />}
						</div>
					}
					actions={
						standalone ? null : (
							<>
								<PaneHeaderMenu sessionId={sessionId} onOpenTerminalHere={openTerminalHere} />
								{chrome?.controls}
							</>
						)
					}
					moveHandle={chrome?.moveHandle}
				/>
			)}
			{error && (
				<p role="alert" className="px-3 py-1 text-caption text-danger-000">
					{error}
				</p>
			)}
			{showClaude && (
				<div
					ref={active === CLAUDE_TAB_ID ? focusRef : undefined}
					id={`terminal-pane-${CLAUDE_TAB_ID}`}
					role="tabpanel"
					hidden={active !== CLAUDE_TAB_ID}
					tabIndex={0}
					data-owns-typing-and-pastes=""
					aria-label="Claude terminal"
					data-terminal-focus={active === CLAUDE_TAB_ID ? "" : undefined}
					data-tile-focus-target={active === CLAUDE_TAB_ID ? "" : undefined}
					className={PANEL_CLASS}
				>
					{claudeEnded ? (
						<SessionEnded sessionId={sessionId} />
					) : (
						<HerdrTerminal
							sessionId={sessionId}
							variant="pane"
							interactive={interactive}
							onStatusChange={setClaudeStatus}
							multipleTabs={multipleTabs}
							hidden={active !== CLAUDE_TAB_ID}
						/>
					)}
				</div>
			)}
			{shellTabs.tabs.map((tab) => (
				<div
					key={tab.id}
					ref={active === tab.id ? focusRef : undefined}
					id={`terminal-pane-${tab.id}`}
					role="tabpanel"
					hidden={active !== tab.id}
					tabIndex={0}
					data-owns-typing-and-pastes=""
					aria-label={`${terminalTabLabel(tab)} terminal`}
					data-terminal-focus={active === tab.id ? "" : undefined}
					data-tile-focus-target={active === tab.id ? "" : undefined}
					className={PANEL_CLASS}
				>
					<ShellTerminal
						sessionId={sessionId}
						ptyKey={tab.ptyKey}
						closeRequested={tab.closing}
						onClosed={closedHandlers.get(tab.id) ?? noop}
						onRestart={restartHandlers.get(tab.id) ?? resolved}
						onStatusChange={statusHandlers.get(tab.id) ?? noop}
						multipleTabs={multipleTabs}
						hidden={active !== tab.id}
					/>
				</div>
			))}
			<ConfirmDialog
				open={pendingClose !== null}
				onOpenChange={(open) =>
				{
					if (open) return;
					if (!confirmedClose.current) pendingClose?.decline();
					confirmedClose.current = false;
					setPendingClose(null);
				}}
				title={pendingClose?.guard.title ?? ""}
				body={pendingClose?.guard.body ?? ""}
				confirmLabel={pendingClose?.guard.confirmLabel ?? "Close terminal"}
				variant="danger"
				onConfirm={() =>
				{
					confirmedClose.current = true;
					pendingClose?.apply();
				}}
			/>
		</>
	);

	if (!standalone) return surface;
	return (
		<section
			data-pane-kind="terminal"
			data-terminal-standalone=""
			aria-label="Terminal"
			className="relative isolate flex h-full min-h-0 flex-col rounded-card bg-surface-2 shadow-panel-sm"
		>
			{surface}
		</section>
	);
}

function noop(): void
{
}

async function resolved(): Promise<void>
{
}
