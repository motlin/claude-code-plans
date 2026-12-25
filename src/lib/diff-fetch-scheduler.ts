/** Upstream `Cs`: how many of a session's diff fetches run at once. */
const MAX_RUNNING = 4;
const MAX_ASKS = 8;

export type FetchKind = "patch" | "lines";

export interface FetchJob
{
	fileKey: string;
	kind: FetchKind;
	signal: AbortSignal | undefined;
}

/** One view's handle on a scheduler: what it shows and asks for decides which of the waiting jobs start next. */
export interface FetchSchedulerView
{
	/** Runs the job once its file is asked for or visible and a slot is free. Aborting only stops a job still waiting. */
	schedule: <T>(job: FetchJob, run: () => Promise<T>) => Promise<T>;
	/** Puts the file ahead of every other until one of its jobs starts, or it has been shown and hidden again. */
	prioritize: (fileKey: string) => void;
	setVisible: (fileKey: string, visible: boolean) => void;
	/** Forgets what this view showed and asked for. */
	detach: () => void;
}

export interface FetchScheduler
{
	attach: () => FetchSchedulerView;
}

interface PendingJob
{
	fileKey: string;
	kind: FetchKind;
	start: () => void;
}

interface Ask
{
	fileKey: string;
	askedBy: FetchSchedulerView;
	shownSinceAsk: Set<FetchSchedulerView>;
}

/**
 * Limits and orders diff fetches (upstream c44d00c7f `ws`): files asked for first, newest ask first, then visible ones;
 * a file's patch before its lines; otherwise first come, first served. Any other file's jobs wait.
 */
export function createFetchScheduler(maxRunning: number = MAX_RUNNING): FetchScheduler
{
	// A Set iterates in insertion order, which stands in for upstream's `seq` tie-break.
	const pending = new Set<PendingJob>();
	const visibleIn = new Map<string, Set<FetchSchedulerView>>();
	let asks: Ask[] = [];
	let running = 0;

	// Upstream `c`.
	function dropAsk(fileKey: string): void
	{
		asks = asks.filter((ask) => ask.fileKey !== fileKey);
	}

	// Upstream `l`.
	function dropShownAsk(view: FetchSchedulerView, fileKey: string): void
	{
		if (asks.find((ask) => ask.fileKey === fileKey)?.shownSinceAsk.has(view)) dropAsk(fileKey);
	}

	// Upstream `u`: lower starts sooner, null must wait.
	function rank({fileKey, kind}: PendingJob): number | null
	{
		const askIndex = asks.findIndex((ask) => ask.fileKey === fileKey);
		if (askIndex === -1 && !visibleIn.has(fileKey)) return null;
		return (askIndex === -1 ? asks.length : askIndex) * 2 + (kind === "patch" ? 0 : 1);
	}

	function nextJob(): PendingJob | undefined
	{
		let next: PendingJob | undefined;
		let lowest = Infinity;
		for (const job of pending)
		{
			const jobRank = rank(job);
			if (jobRank !== null && jobRank < lowest)
			{
				lowest = jobRank;
				next = job;
			}
		}
		return next;
	}

	// Upstream `d`.
	function pump(): void
	{
		while (running < maxRunning)
		{
			const job = nextJob();
			if (job === undefined) return;
			pending.delete(job);
			dropAsk(job.fileKey);
			job.start();
		}
	}

	// Upstream `f`.
	async function schedule<T>({fileKey, kind, signal}: FetchJob, run: () => Promise<T>): Promise<T>
	{
		signal?.throwIfAborted();
		return new Promise<T>((resolve, reject) =>
		{
			const job: PendingJob =
			{
				fileKey,
				kind,
				start: () =>
				{
					signal?.removeEventListener("abort", cancel);
					running += 1;
					void run()
						.then(resolve, reject)
						.finally(() =>
						{
							running -= 1;
							pump();
						});
				},
			};
			function cancel(): void
			{
				pending.delete(job);
				const reason: unknown = signal?.reason;
				reject(
					reason instanceof Error
						? reason
						: new Error(
								"Diff fetch cancelled before it started",
								{
									cause: reason,
								},
							),
				);
			}
			signal?.addEventListener(
				"abort",
				cancel,
				{
					once: true,
				},
			);
			pending.add(job);
			pump();
		});
	}

	function hide(view: FetchSchedulerView, fileKey: string): void
	{
		const views = visibleIn.get(fileKey);
		if (views?.delete(view) && views.size === 0) visibleIn.delete(fileKey);
		dropShownAsk(view, fileKey);
	}

	return {
		attach()
		{
			const view: FetchSchedulerView =
			{
				schedule,
				// Upstream `p`.
				prioritize(fileKey)
				{
					const shownSinceAsk = new Set(visibleIn.get(fileKey)?.has(view) ? [view] : []);
					dropAsk(fileKey);
					asks = [
						{
							fileKey,
							askedBy: view,
							shownSinceAsk,
						},
						...asks,
					].slice(0, MAX_ASKS);
					pump();
				},
				setVisible(fileKey, visible)
				{
					if (!visible)
					{
						hide(view, fileKey);
						return;
					}
					const views = visibleIn.get(fileKey) ?? new Set();
					visibleIn.set(fileKey, views.add(view));
					asks.find((ask) => ask.fileKey === fileKey)?.shownSinceAsk.add(view);
					pump();
				},
				detach()
				{
					for (const [fileKey, views] of visibleIn)
					{
						if (views.has(view)) hide(view, fileKey);
					}
					asks = asks.filter((ask) => ask.askedBy !== view);
				},
			};
			return view;
		},
	};
}
