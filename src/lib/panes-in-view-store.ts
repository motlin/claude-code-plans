import {hmrPersist} from "./hmr-persist";
import {panesInViewReminder, type ShownPane} from "./panes-in-view";

/**
 * The panes-in-view reminder of each prompt this app is typing into a terminal, waiting for the CLI's UserPromptSubmit
 * hook to fetch it. A prompt typed mid-turn is submitted only when the CLI gets to it, so a reminder waits until it is
 * taken, its session ends, or newer ones push it out.
 */
const reminders = hmrPersist(
	"panesInViewStore",
	() =>
		new Map<
			string,
			{
				sessionId: string;
				reminder: string;
			}
		>(),
);

/** Reminders pile up only while the hook is not installed, so this needs to cover no more than a few busy sessions. */
export const MAX_WAITING_REMINDERS = 100;

/** The CLI may trim what was typed, so prompts are compared trimmed. */
function keyOf(sessionId: string, prompt: string): string
{
	return JSON.stringify([sessionId, prompt.trim()]);
}

export function forgetPanesInView(sessionId: string, prompt: string): void
{
	reminders.delete(keyOf(sessionId, prompt));
}

/** Keep the reminder for these panes, replacing the one an earlier send of the same prompt left. */
export function rememberPanesInView(sessionId: string, prompt: string, panes: readonly ShownPane[]): void
{
	forgetPanesInView(sessionId, prompt);
	const reminder = panesInViewReminder(panes);
	if (reminder === null) return;
	reminders.set(
		keyOf(sessionId, prompt),
		{
			sessionId,
			reminder,
		},
	);
	for (const oldest of reminders.keys())
	{
		if (reminders.size <= MAX_WAITING_REMINDERS) break;
		reminders.delete(oldest);
	}
}

/** The prompt's reminder, handed out once; null for a prompt this app did not send. */
export function takePanesInViewReminder(sessionId: string, prompt: string): string | null
{
	const reminder = reminders.get(keyOf(sessionId, prompt))?.reminder ?? null;
	forgetPanesInView(sessionId, prompt);
	return reminder;
}

export function forgetSessionPanesInView(sessionId: string): void
{
	for (const [key, waiting] of reminders)
	{
		if (waiting.sessionId === sessionId) reminders.delete(key);
	}
}
