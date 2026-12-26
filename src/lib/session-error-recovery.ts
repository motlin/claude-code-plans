import type {ApiErrorRecovery} from "../components/api-error-card";
import type {ToastOptions} from "../components/toast-context";
import type {DeliveryResult} from "../hooks/use-composer-queue";
import {FAILURE_MESSAGE} from "../hooks/use-live-launch-options";
import type {LiveOptionChange} from "./launch-options";
import type {ParkDecision} from "./parked-prompts";
import type {RetryModelOptions} from "./retry-model-items";
import type {MessageSessionLine, SessionLine} from "./transcript";
import type {WorkingMarkerState} from "./working-marker";

/** What decides whether the last API error card can act on the live session. */
export interface ErrorRecoveryGate
{
	hasLivePane: boolean;
	writesEnabled: boolean;
	paneStatus: WorkingMarkerState["status"];
	/** A pending question, permission or plan card would swallow a typed prompt. */
	pendingCard: boolean;
	/** A live prompt send is still in flight. */
	isPending: boolean;
	/** The error is the transcript's last entry. */
	isLastEntry: boolean;
}

/** Upstream `ph`: `retryable` gates Try again, `idle` gates Compact session. */
export interface ErrorRecoveryAvailability
{
	retryable: boolean;
	idle: boolean;
}

/**
 * The local `retryable`/`idle`: upstream's not-responding, not-read-only, which
 * for a herdr pane means live, writable, idle, with no dialog open and nothing
 * mid-send. Upstream's attachment lock has no local analogue, so both agree.
 */
export function errorRecoveryAvailability(gate: ErrorRecoveryGate): ErrorRecoveryAvailability
{
	const open =
		gate.hasLivePane &&
		gate.writesEnabled &&
		gate.paneStatus === "idle" &&
		!gate.pendingCard &&
		!gate.isPending &&
		gate.isLastEntry;
	return {
		retryable: open,
		idle: open,
	};
}

/** The session's running model and how to switch it, for Switch model and retry. */
interface ModelSwitch
{
	/** The running model's id, which the menu checks. */
	current: string | undefined;
	/** Applies the model to the pane; false when it couldn't. */
	switchTo: (model: string) => Promise<boolean>;
}

/** The running model, its switch, and how the menu dresses the composer Model menu's rows. */
export type ModelRetry = ModelSwitch & RetryModelOptions;

/** The menu options alone, without the running model and its switch. */
function retryMenuOptions({current: _current, switchTo: _switchTo, ...options}: ModelRetry): RetryModelOptions
{
	return options;
}

/** Types a prompt into the live pane, queueing it like the composer's send when the agent isn't ready. */
async function typePrompt(
	prompt: string,
	send: (prompt: string) => Promise<DeliveryResult>,
	enqueue: (prompt: string) => void,
): Promise<void>
{
	const result = await send(prompt);
	if (result === "not-ready") enqueue(prompt);
}

/** Upstream `Sc`'s failure toast (intl j49tT4). */
const COMPACT_FAILED_MESSAGE = "Couldn’t start compacting.";

/** Upstream `iv`'s failure toast (intl j4hc). */
const RETRY_SEND_FAILED_MESSAGE = "Message couldn’t be sent. Try again.";

/** What a send with a retry toast needs: the throwing send, the queue, the toast and upstream's `xS` guard. */
export interface ToastedSendDeps
{
	/** The live pane send; a refused send throws (a held one resolves `"held"`, silent like `SendStoppedByPromptError`). */
	send: (
		prompt: string,
		options:
		{
			rejection: "throw";
		},
	) => Promise<DeliveryResult>;
	enqueue: (prompt: string) => void;
	toast: (options: ToastOptions) => void;
	/** Upstream `xS`, read when Try again is clicked: a pending turn or held input makes the retry a no-op. */
	isBusy: () => boolean;
	/** Closes the retry toast when aborted, as upstream `Da` clears its toasts on session change or unmount. */
	signal?: AbortSignal;
}

/**
 * Types a prompt without touching the composer; a refused send shows a sticky error toast
 * whose Try again sends it again.
 */
async function sendWithRetryToast(prompt: string, failureMessage: string, deps: ToastedSendDeps): Promise<void>
{
	const attempt = async (): Promise<void> =>
	{
		try
		{
			const result = await deps.send(
				prompt,
				{
					rejection: "throw",
				},
			);
			if (result === "not-ready") deps.enqueue(prompt);
		}
		catch
		{
			deps.toast(
				{
					kind: "error",
					message: failureMessage,
					action:
					{
						label: "Try again",
						onAction: () =>
						{
							if (!deps.isBusy()) void attempt();
						},
					},
					...(deps.signal !== undefined &&
					{
						signal: deps.signal,
					}),
				},
			);
		}
	};
	await attempt();
}

/** Upstream `Sc` (sendCompact): types `/compact`, toasting "Couldn’t start compacting." when it is refused. */
export async function sendCompact(deps: ToastedSendDeps): Promise<void>
{
	await sendWithRetryToast("/compact", COMPACT_FAILED_MESSAGE, deps);
}

/** Upstream `kD`: the retry refusal toast's timeout. */
const ERROR_RETRY_REFUSAL_TOAST_MS = 8000;

/** Upstream `PC`'s refusal copy (intl 5RUpBj, i2RZ3h, M8j1VE); a running flush reads as held. */
const ERROR_RETRY_REFUSAL_MESSAGES: Record<Exclude<ParkDecision, false>, string> =
{
	suspended: "Your messages are held while this session is archived — unarchive it to send them.",
	verdict: "Your usage limit is still exceeded — try again once it resets.",
	holds: "Your messages are still held — use Send anyway first.",
	flush: "Your messages are still held — use Send anyway first.",
};

export function errorRetryRefusalMessage(verdict: Exclude<ParkDecision, false>): string
{
	return ERROR_RETRY_REFUSAL_MESSAGES[verdict];
}

/** Upstream's park gate on Try again (`U_`), read at click time, and the toast that reports a refusal. */
export interface RetryRefusal
{
	verdict: () => ParkDecision;
	toast: (options: ToastOptions) => void;
}

/** Toasts upstream's refusal when the park gate holds the retry; true when it refused. */
function refuseRetry(refusal: RetryRefusal | undefined): boolean
{
	const verdict = refusal?.verdict() ?? false;
	if (verdict === false) return false;
	refusal?.toast(
		{
			kind: "error",
			message: errorRetryRefusalMessage(verdict),
			durationMs: ERROR_RETRY_REFUSAL_TOAST_MS,
		},
	);
	return true;
}

/**
 * The card's handlers through herdr: Try again types upstream's `retryNudge`
 * prompt "Try again" (any composer draft stays put, upstream `nudgeBesideDraft`),
 * Compact session types `/compact`. A not-ready agent queues the prompt like the
 * composer's send. Switch model and retry applies `/model` first and types
 * Try again only once the switch went through. Rewind opens the session's
 * rewind picker (upstream `onOpenRewindPicker`) under the same gate. While the
 * park gate holds (limit still exceeded, or held messages), Try again toasts
 * upstream's refusal and sends nothing, returning false so the card stays unlatched.
 * With `toasted`, a Try again the pane refuses toasts upstream's send failure (`iv`).
 */
export function errorRecoveryHandlers(
	availability: ErrorRecoveryAvailability,
	send: (prompt: string) => Promise<DeliveryResult>,
	enqueue: (prompt: string) => void,
	model?: ModelRetry,
	openRewindPicker?: () => void,
	/** Toasts a refused Try again or `/compact` with a resend action; without it, both are typed through `send`. */
	toasted?: ToastedSendDeps,
	refusal?: RetryRefusal,
): ApiErrorRecovery | undefined
{
	if (!availability.retryable && !availability.idle) return undefined;
	const retry = async () =>
		toasted === undefined
			? typePrompt("Try again", send, enqueue)
			: sendWithRetryToast("Try again", RETRY_SEND_FAILED_MESSAGE, toasted);
	return {
		...(availability.retryable &&
		{
			onRetry: () =>
			{
				if (refuseRetry(refusal)) return false;
				void retry();
				return true;
			},
		}),
		...(availability.idle &&
		{
			onCompact: () =>
			{
				void (toasted === undefined ? typePrompt("/compact", send, enqueue) : sendCompact(toasted));
			},
		}),
		...(availability.retryable &&
			model !== undefined &&
			{
				onRetryWithModel: async (next: string) =>
				{
					if (!(await model.switchTo(next))) return false;
					// Upstream `Hw`: the switch went through, so the card latches even when the retry is refused.
					if (!refuseRetry(refusal)) await retry();
					return true;
				},
			}),
		...(availability.retryable &&
			openRewindPicker !== undefined &&
			{
				onRewind: openRewindPicker,
			}),
		...(model?.current !== undefined &&
		{
			currentModel: model.current,
		}),
		...(model !== undefined &&
		{
			modelMenu: retryMenuOptions(model),
		}),
	};
}

/** Applies a model to the live pane like the chin's pick, with the chin's failure toast. */
export async function switchModelForRetry(
	sessionId: string,
	model: string,
	deps:
	{
		send: (sessionId: string, change: LiveOptionChange) => Promise<void>;
		toast: (options: ToastOptions) => void;
	},
): Promise<boolean>
{
	try
	{
		await deps.send(
			sessionId,
			{
				kind: "model",
				model,
			},
		);
		return true;
	}
	catch (error)
	{
		deps.toast(
			{
				kind: "error",
				message: FAILURE_MESSAGE.model,
				description: error instanceof Error ? error.message : String(error),
			},
		);
		return false;
	}
}

function isTranscriptEntry(line: SessionLine): boolean
{
	return line.type === "assistant" || (line.type === "user" && line.isMeta !== true);
}

/** The transcript's last user or assistant entry (past system and meta records) when it is an API error. */
export function lastEntryError(lines: readonly SessionLine[]): MessageSessionLine | undefined
{
	const last = lines.findLast(isTranscriptEntry);
	return last?.type === "assistant" && (last.isApiErrorMessage === true || last.stopReason === "refusal")
		? last
		: undefined;
}

/** Whether the transcript's last user or assistant entry (past system and meta records) is an API error. */
export function lastEntryIsError(lines: readonly SessionLine[]): boolean
{
	return lastEntryError(lines) !== undefined;
}
