import {useEffect, useMemo, useState} from "react";

import type {SessionNotice} from "../components/session-notice-line";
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
}: {
	sessionId: string;
	interruption: SleepInterruption | undefined;
	running: boolean;
	records: readonly unknown[];
	focusComposer: () => void;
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
		[state, suspendedAt, sessionId, focusComposer],
	);
}
