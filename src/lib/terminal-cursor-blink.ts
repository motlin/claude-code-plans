import type {Terminal} from "ghostty-web";

/** The half-period ghostty-web compiles in; the live-terminal test fails if an upgrade changes it. */
const GHOSTTY_BLINK_MS = 530;
/** How long xterm shows, then hides, a blinking cursor. */
const BLINK_MS = 600;

/**
 * The slice of ghostty-web's `CanvasRenderer` its cursor blink runs on, private in its types.
 * Times are on the `performance.now()` clock.
 */
interface BlinkRenderer
{
	/** When the current blink started, cursor shown; undefined while the cursor does not blink. */
	cursorBlinkSince?: number | undefined;
	/** When the drawn frame's cursor next toggles, which the terminal schedules a frame for; infinite for never. */
	blinkDeadline: number;
	/** `time` picks the blink phase and nothing else. */
	render(
		buffer: unknown,
		forceAll?: boolean,
		viewportY?: number,
		scrollbackProvider?: unknown,
		scrollbarOpacity?: number,
		time?: number,
	): unknown;
	resetCursorBlink(): void;
}

/** ghostty-web's private `rendererThread`, whose type its declarations leave out. */
interface FrameScheduler
{
	/** Draws on the next animation frame. */
	wakeup(): void;
}

function isFrameScheduler(value: unknown): value is FrameScheduler
{
	return typeof value === "object" && value !== null && typeof Reflect.get(value, "wakeup") === "function";
}

function isBlinkRenderer(value: unknown): value is BlinkRenderer
{
	return (
		typeof value === "object" &&
		value !== null &&
		typeof Reflect.get(value, "render") === "function" &&
		typeof Reflect.get(value, "resetCursorBlink") === "function" &&
		typeof Reflect.get(value, "blinkDeadline") === "number"
	);
}

/** Whole blink phases since the blink started: even ones show the cursor. */
function blinkPhase(since: number, time: number): number
{
	return Math.floor(Math.max(0, time - since) / BLINK_MS);
}

/** Toggles the cursor every {@link BLINK_MS} by drawing each frame at the time ghostty would be in that phase. */
function installBlinkPeriod(renderer: BlinkRenderer): void
{
	const render = renderer.render.bind(renderer);
	renderer.render = (buffer, forceAll, viewportY, scrollbackProvider, scrollbarOpacity, time = performance.now()) =>
	{
		const {cursorBlinkSince: since} = renderer;
		// Half a phase in, so rounding can't land the frame in the phase before.
		const ghosttyTime = since === undefined ? time : since + (blinkPhase(since, time) + 0.5) * GHOSTTY_BLINK_MS;
		const painted = render(buffer, forceAll, viewportY, scrollbackProvider, scrollbarOpacity, ghosttyTime);
		// The draw itself starts or stops the blink when the app asked for it.
		const {cursorBlinkSince: drawnSince} = renderer;
		if (drawnSince !== undefined && Number.isFinite(renderer.blinkDeadline))
		{
			renderer.blinkDeadline = drawnSince + (blinkPhase(drawnSince, time) + 1) * BLINK_MS;
		}
		return painted;
	};
}

/**
 * Blinks an opened terminal's cursor as xterm does: every 600 ms, and shown again at once, for a
 * full period, on input. ghostty-web already holds it steady while unfocused, and
 * `followTerminalCursorPrefs` turns it off under reduced motion. Returns the input-listener
 * cleanup; a terminal without the expected internals (a ghostty-web upgrade that renamed them)
 * is left as-is.
 */
export function installTerminalCursorBlink(terminal: Terminal): () => void
{
	const renderer: unknown = terminal.renderer;
	const thread: unknown = Reflect.get(terminal, "rendererThread");
	if (!isBlinkRenderer(renderer) || !isFrameScheduler(thread)) return () => undefined;
	installBlinkPeriod(renderer);
	const input = terminal.onData(() =>
	{
		renderer.resetCursorBlink();
		// ghostty waits for the echo to draw, which a slow or silent app may not send.
		thread.wakeup();
	});
	return () =>
	{
		input.dispose();
	};
}
