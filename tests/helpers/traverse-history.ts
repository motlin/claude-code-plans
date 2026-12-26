import {act} from "@testing-library/react";

/**
 * Runs `navigate` and waits for the popstate of the history traversal it starts. jsdom queues that event two tasks deep,
 * so on a busy machine a timer alone can fire before it.
 */
export async function traverseHistory(navigate: () => Promise<void> | void): Promise<void>
{
	const popped = new Promise((resolve) =>
	{
		window.addEventListener(
			"popstate",
			resolve,
			{
				once: true,
			},
		);
	});
	await navigate();
	await act(async () => popped);
}
