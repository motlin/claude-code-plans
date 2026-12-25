/**
 * Whether Claude picked up after the computer slept mid-turn, and how upstream's `kN` (claude.ai/code cf74bc599,
 * crawl 2026-11-10) words it in the transcript's closing line.
 */
import {z} from "zod";
import {formatResumeTime} from "./limit-auto-resume";

/** Upstream `kN`'s resume state `oe`; `none` draws nothing. */
export const SleepResumeStateSchema = z.enum(["expected", "needed", "resumed", "none"]);
export type SleepResumeState = z.infer<typeof SleepResumeStateSchema>;

/** Upstream `SN`: how long after the wake a running turn may still pick up by itself. */
export const PICK_UP_WINDOW_MS = 75_000;

export interface SleepResumeInput
{
	readonly wakeAt: number;
	readonly dismissed: boolean;
	readonly running: boolean;
	/** The turn's newest progress (`turnProgressMs`). */
	readonly progressMs: number | null;
	readonly nowMs: number;
}

/** Upstream `kN`'s `oe`, less the desktop host's `tryAgainDue`: whether Claude picked up after the sleep. */
export function sleepResumeState({wakeAt, dismissed, running, progressMs, nowMs}: SleepResumeInput): SleepResumeState
{
	if (dismissed) return "none";
	if (progressMs !== null && progressMs > wakeAt) return "resumed";
	return running && nowMs - wakeAt < PICK_UP_WINDOW_MS ? "expected" : "needed";
}

const TITLE = "Your computer went to sleep while Claude was working.";

const RESUME_COPY =
{
	expected: "Claude will pick up where it left off.",
	needed: "Claude couldn’t pick up where it left off.",
	resumed: "Claude picked up where it left off.",
} satisfies Record<Exclude<SleepResumeState, "none">, string>;

export function sleepNoticeMessage(state: Exclude<SleepResumeState, "none">): string
{
	return `${TITLE} ${RESUME_COPY[state]}`;
}

export function sleepNoticeDetail(suspendedAt: number): string
{
	return `Claude was working on this when your computer went to sleep at ${formatResumeTime(suspendedAt)} and hasn’t made progress since it woke up.`;
}

const ProgressRecordSchema = z.union([
	z.object(
		{
			type: z.literal("assistant"),
			timestamp: z.string(),
			isApiErrorMessage: z.boolean().optional(),
		},
	),
	z.object(
		{
			type: z.literal("user"),
			timestamp: z.string(),
			message: z.object(
				{
					content: z.tuple(
						[
							z.object(
								{
									type: z.literal("tool_result"),
								},
							),
						],
						z.unknown(),
					),
				},
			),
		},
	),
]);

/**
 * When the turn last moved: its newest reply or tool result. Null when it has none, or when it ended in an API
 * error, which the CLI writes after the wake for a response the sleep cut off.
 */
export function turnProgressMs(records: readonly unknown[]): number | null
{
	for (const record of records.toReversed())
	{
		const {data} = ProgressRecordSchema.safeParse(record);
		if (data === undefined) continue;
		if (data.type === "assistant" && data.isApiErrorMessage === true) return null;
		return Date.parse(data.timestamp);
	}
	return null;
}
