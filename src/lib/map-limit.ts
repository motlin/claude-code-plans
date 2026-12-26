/** Run `fn` over `items` with at most `limit` in flight at once. */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void>
{
	// One shared iterator: each worker pulls the next unclaimed item.
	const remaining = items.values();
	const workers = Array.from(
		{
			length: Math.min(limit, items.length),
		},
		async () =>
		{
			for (const item of remaining) await fn(item);
		},
	);
	await Promise.all(workers);
}
