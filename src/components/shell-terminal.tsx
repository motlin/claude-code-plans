import type {Terminal} from "ghostty-web";
import {useEffect, useId, useRef, useState} from "react";
import
{
	decodeTerminalBytes,
	encodeTerminalText,
	parseShellServerFrame,
	type ShellClientFrame,
} from "../lib/herdr/terminal-protocol";
import {useTerminalFindBar} from "../hooks/use-terminal-find-bar";
import {type TerminalThemeState, useTerminalTheme} from "../hooks/use-terminal-theme";
import {isMotionReduced} from "../lib/reduced-motion";
import type {GhosttyAppearance} from "../lib/server-fns";
import {installTerminalContrast} from "../lib/terminal-contrast";
import {installTerminalCursorBlink} from "../lib/terminal-cursor-blink";
import
{
	followTerminalCursorPrefs,
	readTerminalPrefs,
	subscribeTerminalPrefs,
	terminalCursorOptions,
} from "../lib/terminal-prefs";
import {installTerminalFit} from "../lib/terminal-fit";
import {installTerminalScrollbar, TERMINAL_SCROLLBAR_SLIDER} from "../lib/terminal-scrollbar";
import {applyTerminalTheme} from "../lib/terminal-theme";
import
{
	formatLinkMessage,
	INITIAL_TERMINAL_LIFECYCLE,
	reduceTerminalLifecycle,
	type TerminalLifecycle,
	type TerminalLifecycleEvent,
	terminalOverlay,
	terminalStatus,
} from "../lib/terminal-lifecycle";
import type {ConnectionStatus} from "./herdr-terminal";
import {createOscFilter} from "../lib/terminal-osc-filter";
import {createPromptMarks, type PromptMarks} from "../lib/terminal-prompt-marks";
import {loadGhostty, loadTerminalFont} from "./load-ghostty";
import {NoticeBanner} from "./notice-banner";
import {PanePlaceholder} from "./panes/pane-placeholder";
import {TerminalCommandMarks} from "./terminal-command-marks";
import {TerminalPlaceholder} from "./terminal-placeholder";
import {CdsButton} from "./ui/button";
import {TerminalSelectionStatus} from "./terminal-selection-status";
import {installCopyOnSelect, installTerminalInput, useTerminalSelectionActions} from "./terminal-input";

/** Upstream's ShellTerminal `contentPadding` (`SC`): pad-md above and below, and the left gutter for command marks. */
const SHELL_TERMINAL_GUTTER = "var(--cds-pad-md)";

/** Socket closes that mean "stop", not "reconnect". */
const FINAL_CLOSE_CODES = new Set([1000, 1008, 4001, 4404]);

function shellSocketUrl(ptyKey: string): string
{
	const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
	return `${protocol}//${window.location.host}/api/shell/${encodeURIComponent(ptyKey)}`;
}

/**
 * One Shell tab: a login `$SHELL` PTY on the server, attached over
 * `/api/shell/$ptyKey`. Reconnects replay the PTY's buffered output, so a
 * dropped socket or a re-mounted pane picks up where it left off, with dim
 * in-band lines saying the connection went and came back. Once the shell
 * exits, a bar below the terminal offers Restart shell (a new PTY for this tab
 * via `onRestart`); once the socket fails for good, it offers Reconnect (the
 * same PTY). A terminal that fails to load, or a shell that ended before this
 * terminal showed it, takes the pane's centre instead, with one button.
 * `closeRequested` sends the close frame, which ends the PTY, then reports
 * `onClosed` so the tab can go. Without a live socket the idle timeout on the
 * server reaps the PTY instead.
 */
export function ShellTerminal({
	sessionId,
	ptyKey,
	closeRequested,
	onClosed,
	onRestart,
	onStatusChange,
	multipleTabs = false,
	hidden = false,
}: {
	/** The session whose composer ⇧⌘L attaches the selection to. */
	sessionId: string;
	ptyKey: string;
	closeRequested: boolean;
	onClosed: () => void;
	/** Start a new shell for this tab; rejects with the reason it could not. */
	onRestart: () => Promise<void>;
	onStatusChange?: (status: ConnectionStatus) => void;
	/** Its pane shows other tabs, so ⌃⇧] / ⌃⇧[ leave the shell to cycle them. */
	multipleTabs?: boolean;
	/** Another tab shows in its place, which closes its find bar. */
	hidden?: boolean;
})
{
	const root = useRef<HTMLDivElement>(null);
	const container = useRef<HTMLDivElement>(null);
	const centredButton = useRef<HTMLButtonElement>(null);
	const multipleTabsRef = useRef(multipleTabs);
	multipleTabsRef.current = multipleTabs;
	const sendRef = useRef<((frame: ShellClientFrame) => boolean) | null>(null);
	const reconnectRef = useRef<(() => void) | null>(null);
	const dispatchRef = useRef<(event: TerminalLifecycleEvent) => void>(() => {});
	const restartingRef = useRef(false);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;
	const [lifecycle, setLifecycle] = useState<TerminalLifecycle>(INITIAL_TERMINAL_LIFECYCLE);
	/** Each press of Try again loads the terminal once more. */
	const [loadAttempt, setLoadAttempt] = useState(0);
	const [restarting, setRestarting] = useState(false);
	const [appearance, setAppearance] = useState<GhosttyAppearance | null>(null);
	const [commandMarks, setCommandMarks] = useState<
	{
		marks: PromptMarks;
		terminal: Terminal;
	} | null>(null);
	const {actions: selectionActions, announcement} = useTerminalSelectionActions(sessionId);
	const searchable =
		lifecycle.opened &&
		(lifecycle.phase === "live" || lifecycle.phase === "reconnecting" || lifecycle.phase === "exited");
	const {find, findBar, hasCurrentMatch} = useTerminalFindBar(
		searchable && !hidden ? (commandMarks?.terminal ?? null) : null,
	);
	const terminalTheme = useTerminalTheme();
	const {ready: themeReady, mode, fontSize: codeFontSize} = terminalTheme;
	const codeTheme = hasCurrentMatch ? terminalTheme.finding : terminalTheme.theme;
	/** The last theme that finished loading, which stays on while the next one loads. */
	const themeRef = useRef<Pick<TerminalThemeState, "theme" | "fontSize"> | null>(null);
	if (themeReady)
		themeRef.current =
		{
			theme: codeTheme,
			fontSize: codeFontSize,
		};
	const themeLoaded = themeRef.current !== null;
	const applyThemeRef = useRef<(() => () => void) | null>(null);

	useEffect(() =>
	{
		const element = container.current;
		if (!element || !themeLoaded) return undefined;

		let disposed = false;
		let teardown: (() => void) | null = null;
		let terminalWrite: ((text: string) => void) | null = null;
		let applyCursor: (() => void) | null = null;
		let state = restartingRef.current
			? reduceTerminalLifecycle(
					INITIAL_TERMINAL_LIFECYCLE,
					{
						type: "restart",
					},
				).state
			: INITIAL_TERMINAL_LIFECYCLE;
		restartingRef.current = false;
		setLifecycle(state);

		const dispatch = (event: TerminalLifecycleEvent): void =>
		{
			if (disposed) return;
			const step = reduceTerminalLifecycle(state, event);
			state = step.state;
			setLifecycle(state);
			applyCursor?.();
			if (step.link !== null) terminalWrite?.(formatLinkMessage(step.link, window.location.host));
		};
		dispatchRef.current = dispatch;

		const start = (ghostty: typeof import("ghostty-web"), loadedAppearance: GhosttyAppearance): (() => void) =>
		{
			const themed = (): GhosttyAppearance =>
				applyTerminalTheme(
					loadedAppearance,
					themeRef.current?.theme ?? null,
					themeRef.current?.fontSize ?? null,
				);
			const ghosttyAppearance = themed();
			setAppearance(ghosttyAppearance);
			const prefs = readTerminalPrefs();
			const terminal = new ghostty.Terminal(
				{
					convertEol: false,
					...terminalCursorOptions(prefs, isMotionReduced()),
					fontFamily: ghosttyAppearance.fontFamily,
					fontSize: ghosttyAppearance.fontSize,
					scrollback: prefs.scrollback,
					theme: ghosttyAppearance.theme,
				},
			);
			const fitAddon = new ghostty.FitAddon();
			terminal.loadAddon(fitAddon);
			installTerminalFit(terminal, fitAddon);
			terminal.open(element);
			const removeScrollbar = installTerminalScrollbar(terminal, element);
			const removeContrast = installTerminalContrast(terminal);
			const removeCursorBlink = installTerminalCursorBlink(terminal);
			// Like upstream, an ended shell's cursor stops blinking.
			const cursor = followTerminalCursorPrefs(terminal, () => terminalOverlay(state)?.kind !== "ended");
			applyCursor = cursor.apply;
			terminalWrite = (text) =>
			{
				terminal.write(text);
			};
			const marks = createPromptMarks(terminal);
			// ghostty trims the oldest rows at once when the limit drops.
			const unsubscribeScrollback = subscribeTerminalPrefs(() =>
			{
				terminal.options.scrollback = readTerminalPrefs().scrollback;
				marks.handleScrollbackLimit();
			});
			installTerminalInput(
				terminal,
				selectionActions,
				() => multipleTabsRef.current,
				(direction) => marks.scrollToCommand(direction),
				find,
			);
			const copyOnSelect = installCopyOnSelect(terminal, element, selectionActions.copy);
			const marksResizeSubscription = terminal.onResize(() =>
			{
				marks.handleResize();
			});
			setCommandMarks(
				{
					marks,
					terminal,
				},
			);

			let socket: WebSocket | null = null;
			let retry: ReturnType<typeof setTimeout> | null = null;
			let resizeTimer: ReturnType<typeof setTimeout> | null = null;
			let stopped = false;

			const send = (frame: ShellClientFrame): boolean =>
			{
				if (socket?.readyState !== WebSocket.OPEN) return false;
				socket.send(JSON.stringify(frame));
				return true;
			};
			sendRef.current = send;
			const dataSubscription = terminal.onData((data) =>
				send(
					{
						type: "data",
						data: encodeTerminalText(data),
					},
				),
			);
			const sendSize = (): void =>
			{
				fitAddon.fit();
				// The ended bar takes its height from the terminal, and an ended shell has no size to set.
				if (stopped) return;
				send(
					{
						type: "resize",
						cols: terminal.cols,
						rows: terminal.rows,
					},
				);
			};

			applyThemeRef.current = () =>
			{
				const next = themed();
				terminal.options.theme = next.theme;
				setAppearance(next);
				let superseded = false;
				if (terminal.options.fontSize !== next.fontSize)
				{
					void loadTerminalFont(next).then(() =>
					{
						if (superseded || disposed) return;
						terminal.options.fontSize = next.fontSize;
						sendSize();
					});
				}
				return () =>
				{
					superseded = true;
				};
			};

			const connect = (): void =>
			{
				if (stopped) return;
				retry = null;
				const nextSocket = new WebSocket(shellSocketUrl(ptyKey));
				const oscFilter = createOscFilter();
				socket = nextSocket;

				nextSocket.addEventListener("open", sendSize);
				nextSocket.addEventListener("message", (event) =>
				{
					let frame;
					try
					{
						frame = parseShellServerFrame(String(event.data));
					}
					catch
					{
						stopped = true;
						dispatch(
							{
								type: "error",
								message: "invalid shell frame",
							},
						);
						nextSocket.close(4000, "invalid shell frame");
						return;
					}
					switch (frame.type)
					{
						case "opened":
							terminal.reset();
							marks.reset();
							marks.write(oscFilter(decodeTerminalBytes(frame.buffered)));
							dispatch(
								{
									type: "opened",
								},
							);
							return;
						case "data":
							marks.write(oscFilter(decodeTerminalBytes(frame.data)));
							return;
						case "exit":
							stopped = true;
							dispatch(
								{
									type: "exited",
								},
							);
							return;
						case "error":
							stopped = true;
							// A missing PTY is a shell that is gone, not a broken connection.
							dispatch(
								frame.message === "Shell not found"
									?
										{
											type: "exited",
										}
									:
										{
											type: "error",
											message: frame.message,
										},
							);
					}
				});
				nextSocket.addEventListener("close", (event) =>
				{
					if (socket !== nextSocket) return;
					socket = null;
					if (event.code === 4404)
					{
						stopped = true;
						dispatch(
							{
								type: "exited",
							},
						);
					}
					if (stopped || FINAL_CLOSE_CODES.has(event.code))
					{
						stopped = true;
						return;
					}
					dispatch(
						{
							type: "lost",
						},
					);
					retry = setTimeout(connect, 750);
				});
			};

			reconnectRef.current = () =>
			{
				if (retry) clearTimeout(retry);
				socket?.close(1000, "shell reconnecting");
				socket = null;
				stopped = false;
				dispatch(
					{
						type: "reconnect",
					},
				);
				connect();
			};

			const resizeObserver = new ResizeObserver(() =>
			{
				if (resizeTimer) clearTimeout(resizeTimer);
				resizeTimer = setTimeout(sendSize, 150);
			});
			resizeObserver.observe(element);
			fitAddon.fit();
			connect();

			return () =>
			{
				stopped = true;
				sendRef.current = null;
				reconnectRef.current = null;
				applyThemeRef.current = null;
				terminalWrite = null;
				applyCursor = null;
				cursor.dispose();
				unsubscribeScrollback();
				copyOnSelect.dispose();
				if (retry) clearTimeout(retry);
				if (resizeTimer) clearTimeout(resizeTimer);
				resizeObserver.disconnect();
				dataSubscription.dispose();
				marksResizeSubscription.dispose();
				setCommandMarks(null);
				socket?.close(1000, "shell view closed");
				removeCursorBlink();
				removeContrast();
				removeScrollbar();
				terminal.dispose();
			};
		};

		void loadGhostty()
			.then(({ghostty, appearance: loadedAppearance}) =>
			{
				if (disposed) return;
				dispatch(
					{
						type: "loaded",
					},
				);
				teardown = start(ghostty, loadedAppearance);
			})
			.catch(() =>
			{
				dispatch(
					{
						type: "load-failed",
					},
				);
			});

		return () =>
		{
			disposed = true;
			teardown?.();
		};
	}, [ptyKey, selectionActions, find, themeLoaded, loadAttempt]);

	// Like upstream, a new theme, its finding variant or a new font size goes into the open terminal, which keeps its shell, scrollback and selection.
	useEffect(() =>
	{
		return themeReady ? applyThemeRef.current?.() : undefined;
	}, [themeReady, codeTheme, codeFontSize]);

	useEffect(() =>
	{
		if (!closeRequested) return;
		sendRef.current?.(
			{
				type: "close",
			},
		);
		onClosedRef.current();
	}, [closeRequested]);

	const status = terminalStatus(lifecycle);
	useEffect(() =>
	{
		onStatusChange?.(status);
	}, [onStatusChange, status]);

	const restart = (): void =>
	{
		setRestarting(true);
		restartingRef.current = true;
		onRestart()
			.catch((cause: unknown) =>
			{
				restartingRef.current = false;
				dispatchRef.current(
					{
						type: "start-failed",
						message: cause instanceof Error ? cause.message : String(cause),
					},
				);
			})
			.finally(() =>
			{
				setRestarting(false);
			});
	};

	const overlay = terminalOverlay(lifecycle);
	const centred = overlay?.kind === "load-failed" || (overlay?.kind === "ended" && !overlay.kept);

	// Like upstream, the centred button takes focus from the pane it covers, or when nothing else holds it.
	useEffect(() =>
	{
		const pane = root.current;
		if (!centred || hidden || pane === null) return;
		const focused = pane.ownerDocument.activeElement;
		if (focused === null || focused.contains(pane) || pane.contains(focused)) centredButton.current?.focus();
	}, [centred, hidden]);

	const noticeTitleId = useId();
	const noticeTitle = overlay !== null && overlay.kind !== "placeholder" && (
		<span id={noticeTitleId}>{overlay.title}</span>
	);
	const endedAction = overlay?.kind === "ended" &&
	{
		"aria-describedby": noticeTitleId,
		disabled: restarting,
		onClick: overlay.action === "restart" ? restart : () => reconnectRef.current?.(),
		children: overlay.action === "restart" ? "Restart shell" : "Reconnect",
	};
	const slider = TERMINAL_SCROLLBAR_SLIDER[mode];

	return (
		<div
			ref={root}
			className="relative flex h-full min-h-0 flex-col rounded-b-[inherit]"
			style={
			{
				padding: `${SHELL_TERMINAL_GUTTER} 0`,
				"--terminal-gutter": SHELL_TERMINAL_GUTTER,
				"--terminal-scrollbar-slider": slider.rest,
				"--terminal-scrollbar-slider-hover": slider.hover,
				"--terminal-scrollbar-slider-active": slider.active,
				...(appearance
					?
						{
							backgroundColor: appearance.theme.background,
						}
					: {}),
			}}
		>
			<div
				ref={container}
				data-terminal=""
				className={`relative min-h-0 flex-1 overflow-hidden rounded-b-[inherit]${centred ? " invisible" : ""}`}
				style={
				{
					paddingLeft: "var(--terminal-gutter)",
				}}
			/>
			{commandMarks && appearance && (
				<TerminalCommandMarks
					marks={commandMarks.marks}
					terminal={commandMarks.terminal}
					theme={appearance.theme}
				/>
			)}
			{findBar}
			{overlay?.kind === "placeholder" && <TerminalPlaceholder appearance={appearance} />}
			<TerminalSelectionStatus announcement={announcement} />
			{overlay?.kind === "load-failed" && (
				<div className="absolute inset-0">
					<PanePlaceholder
						role="alert"
						title={noticeTitle}
						actions={
							<CdsButton
								ref={centredButton}
								size="sm"
								aria-describedby={noticeTitleId}
								data-initial-focus=""
								onClick={() =>
								{
									setLoadAttempt((attempt) => attempt + 1);
								}}
							>
								Try again
							</CdsButton>
						}
					/>
				</div>
			)}
			{overlay?.kind === "ended" && endedAction && !overlay.kept && (
				<div className="absolute inset-0">
					<PanePlaceholder
						{...(lifecycle.phase === "start-failed"
							?
								{
									role: "alert",
								}
							: {})}
						title={noticeTitle}
						body={overlay.detail ?? undefined}
						actions={<CdsButton ref={centredButton} size="sm" data-initial-focus="" {...endedAction} />}
					/>
				</div>
			)}
			{overlay?.kind === "ended" && endedAction && overlay.kept && (
				<div className="max-h-full shrink-0 overflow-y-auto px-sm pt-xs">
					<NoticeBanner keyline={null} role="alert" action={<CdsButton {...endedAction} />}>
						{noticeTitle}
						{overlay.detail !== null && <p className="text-caption text-secondary">{overlay.detail}</p>}
					</NoticeBanner>
				</div>
			)}
		</div>
	);
}
