import
{
	emptyClaudeEventsState,
	type ClaudeEventsContextValue,
	type ClaudeEventsState,
} from "../../src/hooks/use-claude-events";
import {outsideProvider} from "../../src/lib/outside-provider";

const NEVER_NOTIFIES = () => () => undefined;

/**
 * Make components rendered outside a ClaudeEventsProvider read this SSE state, with subscriptions that never fire unless
 * `context` replaces them, until the file ends (tests/setup.ts).
 */
export function stubClaudeEvents(
	state: Partial<ClaudeEventsState> = {},
	context: Partial<Omit<ClaudeEventsContextValue, "state">> = {},
): void
{
	outsideProvider.claudeEvents =
	{
		state:
		{
			...emptyClaudeEventsState(),
			...state,
		},
		subscribeStatusline: NEVER_NOTIFIES,
		subscribeSessionStates: NEVER_NOTIFIES,
		subscribeReviewOffers: NEVER_NOTIFIES,
		subscribeSessionRemovals: NEVER_NOTIFIES,
		subscribeStreamConnects: NEVER_NOTIFIES,
		dismissHookSchemaDrift: () => undefined,
		...context,
	};
}
