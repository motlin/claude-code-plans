import type {SettingsContextValue} from "../components/settings-context";
import type {ClaudeEventsContextValue} from "../hooks/use-claude-events";

/**
 * Test seam: what useSettings and the SSE event hooks read when a test renders a component outside their providers,
 * null for their usual unprovided behaviour (unloaded defaults; a throw). A test sets these instead of mocking those
 * modules, so its file can share a worker's loaded modules. Kept apart from both so tests/setup.ts can reset them after
 * every file without loading either.
 */
export const outsideProvider:
{
	settings: SettingsContextValue | null;
	claudeEvents: ClaudeEventsContextValue | null;
} =
{
	settings: null,
	claudeEvents: null,
};

export function resetOutsideProvider(): void
{
	outsideProvider.settings = null;
	outsideProvider.claudeEvents = null;
}
