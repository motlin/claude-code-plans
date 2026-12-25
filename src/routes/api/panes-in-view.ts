import {createFileRoute} from "@tanstack/react-router";
import {z} from "zod";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {takePanesInViewReminder} from "../../lib/panes-in-view-store";
import {rejectCrossSite} from "../../lib/same-origin-guard";

/** The two fields read from the UserPromptSubmit hook's stdin, which carries many more. */
const PromptHookSchema = z.object(
	{
		session_id: z.string(),
		prompt: z.string(),
	},
);

/**
 * Answers the UserPromptSubmit hook, whose stdout the CLI adds to the prompt's context. Anything but a prompt this app
 * just sent gets an empty body, so nothing unexpected ever reaches Claude.
 */
export async function handlePanesInViewRequest(request: Request): Promise<Response>
{
	const rejection = rejectCrossSite(request);
	if (rejection) return rejection;

	const body: unknown = await request.json().catch(() => null);
	const hook = PromptHookSchema.safeParse(body);
	const reminder = hook.success ? takePanesInViewReminder(hook.data.session_id, hook.data.prompt) : null;
	return new Response(
		reminder ?? "",
		{
			headers:
			{
				"Cache-Control": "no-store",
				"Content-Type": "text/plain; charset=utf-8",
			},
		},
	);
}

export const Route = createFileRoute("/api/panes-in-view")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					POST: async ({request}: {request: Request}) => handlePanesInViewRequest(request),
				},
			),
		},
	},
);
