import type {Terminal} from "ghostty-web";
import {useEffect, useRef, useState} from "react";
import {createTerminalFrameConsumer} from "../lib/herdr/terminal-protocol";
import {useTerminalFindBar} from "../hooks/use-terminal-find-bar";
import {type TerminalThemeState, useTerminalTheme} from "../hooks/use-terminal-theme";
import {isMotionReduced} from "../lib/reduced-motion";
import type {GhosttyAppearance} from "../lib/server-fns";
import {installTerminalContrast} from "../lib/terminal-contrast";
import {installTerminalCursorBlink} from "../lib/terminal-cursor-blink";
import {installTerminalFit} from "../lib/terminal-fit";
import {followTerminalCursorPrefs, readTerminalPrefs, terminalCursorOptions} from "../lib/terminal-prefs";
import {applyTerminalTheme} from "../lib/terminal-theme";
import {TerminalPlaceholder} from "./terminal-placeholder";
import {TerminalSelectionStatus} from "./terminal-selection-status";
import {installCopyOnSelect, installTerminalInput, useTerminalSelectionActions} from "./terminal-input";
import {createOscFilter} from "../lib/terminal-osc-filter";
import {loadGhostty, loadTerminalFont} from "./load-ghostty";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "closed" | "error";

/** What a live terminal streams: a Claude session's pane, or any herdr pane by id (a plain shell, say). */
type HerdrTerminalTarget =
	|
	  {
			sessionId: string;
			paneId?: undefined;
	  }
	|
	  {
			paneId: string;
			sessionId?: undefined;
	  };

function streamUrl(interactive: boolean, target: HerdrTerminalTarget, columns: number, rows: number): string
{
	const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
	const path = interactive ? "/api/herdr/control" : "/api/herdr/observe";
	const url = new URL(path, `${protocol}//${window.location.host}`);
	if (target.paneId === undefined) url.searchParams.set("sessionId", target.sessionId);
	else url.searchParams.set("paneId", target.paneId);
	url.searchParams.set("columns", String(columns));
	url.searchParams.set("rows", String(rows));
	return url.toString();
}

/**
 * `page` is the standalone `/terminals/$sessionId` view with its prose header and a
 * fixed-height box; `pane` fills its tile and reports status to the host, which
 * shows it as a compact chip.
 *
 * `interactive` (only when herdr writes are enabled) swaps the read-only
 * observe socket for the control socket: keystrokes go out as `data` frames
 * and resizes as `resize` frames instead of reconnecting. The control session
 * sizes the herdr pane to the view when it attaches.
 *
 * `paneId` in place of `sessionId` streams a herdr pane no Claude session owns;
 * its selection can be copied but has no composer to attach to.
 */
export function HerdrTerminal({
	sessionId,
	paneId,
	variant = "page",
	interactive = false,
	onStatusChange,
	multipleTabs = false,
	hidden = false,
}: HerdrTerminalTarget &
{
	variant?: "page" | "pane";
	interactive?: boolean;
	onStatusChange?: (status: ConnectionStatus) => void;
	/** Its pane shows other tabs, so ⌃⇧] / ⌃⇧[ leave the TUI to cycle them. */
	multipleTabs?: boolean;
	/** Another tab shows in its place, which closes its find bar. */
	hidden?: boolean;
})
{
	const container = useRef<HTMLDivElement>(null);
	const multipleTabsRef = useRef(multipleTabs);
	multipleTabsRef.current = multipleTabs;
	const [status, setStatus] = useState<ConnectionStatus>("connecting");
	const [error, setError] = useState("");
	const [appearance, setAppearance] = useState<GhosttyAppearance | null>(null);
	const {actions: selectionActions, announcement} = useTerminalSelectionActions(sessionId ?? null);
	const [openedTerminal, setOpenedTerminal] = useState<Terminal | null>(null);
	const searchable = status !== "connecting" && status !== "error";
	const {find, findBar, hasCurrentMatch} = useTerminalFindBar(searchable && !hidden ? openedTerminal : null);
	const terminalTheme = useTerminalTheme();
	const {ready: themeReady, fontSize: codeFontSize} = terminalTheme;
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

		let disposed = false as boolean;
		let teardown: (() => void) | null = null;

		/**
		 * Ghostty parses VT sequences in WebAssembly, so the module has to finish
		 * instantiating before a terminal can be constructed. Everything below runs
		 * once that resolves, and is skipped outright if the view unmounted first.
		 */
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
			const terminal = new ghostty.Terminal(
				{
					convertEol: false,
					...terminalCursorOptions(readTerminalPrefs(), isMotionReduced() || !interactive),
					disableStdin: !interactive,
					fontFamily: ghosttyAppearance.fontFamily,
					fontSize: ghosttyAppearance.fontSize,
					scrollback: 0,
					theme: ghosttyAppearance.theme,
				},
			);
			const fitAddon = new ghostty.FitAddon();
			terminal.loadAddon(fitAddon);
			installTerminalFit(terminal, fitAddon);
			terminal.open(element);
			const removeContrast = installTerminalContrast(terminal);
			const removeCursorBlink = installTerminalCursorBlink(terminal);
			const cursor = followTerminalCursorPrefs(terminal, () => interactive);
			installTerminalInput(terminal, selectionActions, () => multipleTabsRef.current, undefined, find);
			const copyOnSelect = installCopyOnSelect(terminal, element, selectionActions.copy);
			setOpenedTerminal(terminal);

			let socket: WebSocket | null = null;
			let retry: ReturnType<typeof setTimeout> | null = null;
			let reconnectForResize: ReturnType<typeof setTimeout> | null = null;
			let stopped = false;
			let viewport =
			{
				columns: 0,
				rows: 0,
			};

			const sendFrame = (frame: Record<string, unknown>): void =>
			{
				if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
			};
			const dataSubscription = interactive
				? terminal.onData((data) =>
					{
						sendFrame(
							{
								type: "data",
								data,
							},
						);
					})
				: null;

			const connect = (): void =>
			{
				if (stopped) return;
				if (retry)
				{
					clearTimeout(retry);
					retry = null;
				}
				fitAddon.fit();
				viewport =
				{
					columns: terminal.cols,
					rows: terminal.rows,
				};
				const nextSocket = new WebSocket(
					streamUrl(
						interactive,
						paneId === undefined
							?
								{
									sessionId,
								}
							:
								{
									paneId,
								},
						viewport.columns,
						viewport.rows,
					),
				);
				const oscFilter = createOscFilter();
				const consumer = createTerminalFrameConsumer(
					{
						reset: () =>
						{
							terminal.reset();
						},
						resize: (columns, rows) =>
						{
							terminal.resize(columns, rows);
						},
						write: (bytes) =>
						{
							terminal.write(oscFilter(bytes));
						},
					},
				);
				socket = nextSocket;
				setStatus((current) => (current === "connecting" ? "connecting" : "reconnecting"));

				nextSocket.addEventListener("message", (event) =>
				{
					try
					{
						const record = consumer.consume(String(event.data));
						if (record.type === "connected") return;
						if (record.type === "observer.error")
						{
							stopped = true;
							setError(record.message);
							setStatus("error");
						}
						else if (record.type === "terminal.frame")
						{
							setError("");
							setStatus("live");
						}
						else setStatus("closed");
					}
					catch (cause)
					{
						stopped = true;
						setError(cause instanceof Error ? cause.message : String(cause));
						setStatus("error");
						nextSocket.close(4000, "invalid terminal stream");
					}
				});
				// The control session sizes the herdr pane from the URL; a resize while connecting was dropped.
				const attached = viewport;
				nextSocket.addEventListener("open", () =>
				{
					if (!interactive || socket !== nextSocket) return;
					fitAddon.fit();
					viewport =
					{
						columns: terminal.cols,
						rows: terminal.rows,
					};
					if (viewport.columns === attached.columns && viewport.rows === attached.rows) return;
					sendFrame(
						{
							type: "resize",
							cols: viewport.columns,
							rows: viewport.rows,
						},
					);
				});
				nextSocket.addEventListener("close", (event) =>
				{
					if (stopped || socket !== nextSocket || event.code === 1000) return;
					setStatus("reconnecting");
					retry = setTimeout(connect, 750);
				});
				nextSocket.addEventListener("error", () =>
				{
					setStatus("reconnecting");
				});
			};

			/** Fits the grid to the view: an interactive socket is told the new size, an observer reconnects at it. */
			const refit = (): void =>
			{
				fitAddon.fit();
				if (terminal.cols === viewport.columns && terminal.rows === viewport.rows) return;
				if (interactive)
				{
					viewport =
					{
						columns: terminal.cols,
						rows: terminal.rows,
					};
					sendFrame(
						{
							type: "resize",
							cols: viewport.columns,
							rows: viewport.rows,
						},
					);
					return;
				}
				socket?.close(1000, "observer viewport resized");
				setStatus("reconnecting");
				connect();
			};

			const resizeObserver = new ResizeObserver(() =>
			{
				if (stopped) return;
				if (reconnectForResize) clearTimeout(reconnectForResize);
				reconnectForResize = setTimeout(refit, 150);
			});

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
						if (!stopped) refit();
					});
				}
				return () =>
				{
					superseded = true;
				};
			};

			resizeObserver.observe(element);
			connect();

			return () =>
			{
				stopped = true;
				applyThemeRef.current = null;
				if (retry) clearTimeout(retry);
				if (reconnectForResize) clearTimeout(reconnectForResize);
				resizeObserver.disconnect();
				dataSubscription?.dispose();
				socket?.close(1000, "terminal view closed");
				setOpenedTerminal(null);
				cursor.dispose();
				copyOnSelect.dispose();
				removeCursorBlink();
				removeContrast();
				terminal.dispose();
			};
		};

		void (async () =>
		{
			const loaded = await loadGhostty();
			if (disposed) return;
			teardown = start(loaded.ghostty, loaded.appearance);
		})().catch((cause: unknown) =>
		{
			if (disposed) return;
			setError(cause instanceof Error ? cause.message : String(cause));
			setStatus("error");
		});

		return () =>
		{
			disposed = true;
			teardown?.();
		};
	}, [sessionId, paneId, interactive, selectionActions, find, themeLoaded]);

	// Like upstream, a new theme, its finding variant or a new font size goes into the open terminal, which keeps its socket and selection.
	useEffect(() =>
	{
		return themeReady ? applyThemeRef.current?.() : undefined;
	}, [themeReady, codeTheme, codeFontSize]);

	useEffect(() =>
	{
		onStatusChange?.(status);
	}, [onStatusChange, status]);

	const background = appearance
		?
			{
				backgroundColor: appearance.theme.background,
			}
		: undefined;

	if (variant === "pane")
	{
		return (
			<div className="relative flex h-full min-h-0 flex-col">
				{error && <p className="px-3 py-1 text-caption text-danger-000">{error}</p>}
				<div
					ref={container}
					data-terminal=""
					className="min-h-0 flex-1 overflow-hidden rounded-b-[inherit] p-2"
					style={background}
				/>
				{findBar}
				{status === "connecting" && !error && <TerminalPlaceholder appearance={appearance} />}
				<TerminalSelectionStatus announcement={announcement} />
			</div>
		);
	}

	return (
		<section aria-label="Live read-only terminal" className="mt-4">
			<div className="mb-2 flex items-center gap-2 text-xs text-t6">
				<span className="rounded bg-surface-0/60 px-1.5 py-0.5 text-secondary">Live read-only view</span>
				<span aria-live="polite">{status}</span>
				<span>JSONL transcript remains authoritative for session content.</span>
			</div>
			{error && <p className="mb-2 text-xs text-danger-000">{error}</p>}
			<TerminalSelectionStatus announcement={announcement} />
			<div className="relative">
				<div
					ref={container}
					data-terminal=""
					className="h-[min(70vh,48rem)] overflow-hidden rounded-md border border-strong p-2"
					style={background}
				/>
				{findBar}
			</div>
		</section>
	);
}
