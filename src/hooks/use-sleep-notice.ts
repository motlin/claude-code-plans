import {useCallback, useEffect, useMemo, useState} from "react";

import type {SessionNotice} from "../components/session-notice-line";
import type {ToastOptions} from "../components/toast-context";
import {createCappedStorageMap} from "../lib/capped-storage-map";
import type {SleepInterruption} from "../lib/sleep-interruption";
import
{
	PICK_UP_WINDOW_MS,
	sleepNoticeDetail,
	sleepNoticeMessage,
	sleepResumeState,
	turnProgressMs,
} from "../lib/sleep-resume";
import type {DeliveryResult} from "./use-composer-queue";
import {AFTER_SLEEP_NUDGE} from "./use-limit-auto-resume";

/** Upstream `So` (intl Z/j4hc), its toast for a refused send. */
const CONTINUE_FAILED_MESSAGE = "Message couldn’t be sent. Try again.";

/** What the notice's Continue needs from the session's live pane. */
export interface SleepContinue
{
	interrupt: () => Promise<void>;
	/** The live pane send; a refused send throws. */
	send: (
		prompt: string,
		options:
		{
			rejection: "throw";
		},
	) => Promise<DeliveryResult>;
	/** Queues the nudge like the composer's send when the agent isn't ready for it. */
	enqueue: (prompt: string) => void;
	toast: (options: ToastOptions) => void;
}

/** Upstream `DN`: stops the stalled turn, then sends the after-sleep nudge. A failed stop sends nothing. */
async function continueAfterSleep({interrupt, send, enqueue, toast}: SleepContinue): Promise<void>
{
	try
	{
		await interrupt();
	}
	catch
	{
		return;
	}
	try
	{
		const result = await send(
			AFTER_SLEEP_NUDGE,
			{
				rejection: "throw",
			},
		);
		if (result === "not-ready") enqueue(AFTER_SLEEP_NUDGE);
	}
	catch
	{
		toast(
			{
				kind: "error",
				message: CONTINUE_FAILED_MESSAGE,
			},
		);
	}
}

interface DismissedSleep
{
	suspendedAt: number;
	at: number;
}

/** The last sleep each session's notice was dismissed for, per browser. */
const dismissedSleeps = createCappedStorageMap<DismissedSleep>(
	{
		key: "ccp-dismissed-sleep-notices",
		cap: 200,
		valid: (value): value is DismissedSleep =>
			typeof value === "object" &&
			value !== null &&
			"suspendedAt" in value &&
			typeof value.suspendedAt === "number",
	},
);

/**
 * Upstream `kN`'s rework branch: the urgent closing line of a session the computer's sleep interrupted, or undefined
 * when none did or the user dismissed it. Upstream's line has no dismiss action; its band does.
 */
export function useSleepNotice({
	sessionId,
	interruption,
	running,
	records,
	focusComposer,
	sleepContinue,
}: {
	sessionId: string;
	interruption: SleepInterruption | undefined;
	running: boolean;
	records: readonly unknown[];
	focusComposer: () => void;
	/** Offers Continue once Claude couldn't pick up; undefined when no live pane can take it. */
	sleepContinue: SleepContinue | undefined;
}): SessionNotice | undefined
{
	const suspendedAt = interruption?.suspendedAt;
	const wakeAt = interruption?.wakeAt;
	const [dismissedAt, setDismissedAt] = useState<number | null>(null);
	const storedDismissal = useMemo(
		() => (suspendedAt === undefined ? undefined : dismissedSleeps.read(sessionId)?.suspendedAt),
		[sessionId, suspendedAt],
	);
	const progressMs = useMemo(() => (wakeAt === undefined ? null : turnProgressMs(records)), [wakeAt, records]);
	const [checks, setChecks] = useState(0);
	const state =
		wakeAt === undefined
			? "none"
			: sleepResumeState(
					{
						wakeAt,
						dismissed: suspendedAt === dismissedAt || suspendedAt === storedDismissal,
						running,
						progressMs,
						nowMs: Date.now(),
					},
				);
	useEffect(() =>
	{
		if (state !== "expected" || wakeAt === undefined) return undefined;
		const timer = setTimeout(
			() =>
			{
				setChecks((count) => count + 1);
			},
			wakeAt + PICK_UP_WINDOW_MS - Date.now(),
		);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [state, wakeAt, checks]);
	const [continuingSessionId, setContinuingSessionId] = useState<string | null>(null);
	const continuing = continuingSessionId === sessionId;
	const onContinue = useCallback(
		async (target: SleepContinue) =>
		{
			setContinuingSessionId(sessionId);
			await continueAfterSleep(target);
			setContinuingSessionId(null);
		},
		[sessionId],
	);
	return useMemo(
		() =>
			state === "none" || suspendedAt === undefined
				? undefined
				:
					{
						message: sleepNoticeMessage(state),
						// Upstream keeps the detail once resumed too, where "hasn’t made progress" is no longer true.
						...(state === "resumed"
							? {}
							:
								{
									detail: sleepNoticeDetail(suspendedAt),
								}),
						actions: [
							...(state === "needed" && sleepContinue !== undefined
								? [
										{
											label: continuing ? "Continuing…" : "Continue",
											busy: continuing,
											onAction: () =>
											{
												void onContinue(sleepContinue);
											},
										},
									]
								: []),
							{
								label: "Dismiss",
								onAction: () =>
								{
									dismissedSleeps.write(
										sessionId,
										{
											suspendedAt,
										},
									);
									setDismissedAt(suspendedAt);
								},
							},
						],
						focusComposer,
					},
		[state, suspendedAt, sessionId, focusComposer, sleepContinue, continuing, onContinue],
	);
}
