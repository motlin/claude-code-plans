/** Runs async work one at a time per key; different keys run independently. */
export class KeyedMutex
{
	private readonly locks = new Map<string, Promise<unknown>>();

	/** Runs `fn` after every earlier `run` call for `key` has settled. */
	async run<T>(key: string, fn: () => Promise<T>): Promise<T>
	{
		const previous = this.locks.get(key) ?? Promise.resolve();
		const current = previous.then(fn, fn);
		const settled = current.catch(() => undefined);
		this.locks.set(key, settled);
		try
		{
			return await current;
		}
		finally
		{
			if (this.locks.get(key) === settled) this.locks.delete(key);
		}
	}
}
