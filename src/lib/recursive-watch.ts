import {randomUUID} from "node:crypto";
import {EventEmitter} from "node:events";
import {watch as watchNative, type FSWatcher as NativeWatcher, type Stats} from "node:fs";
import {rm, stat, writeFile} from "node:fs/promises";
import {basename, join} from "node:path";
import {resolveDirectoryRoots} from "./config";
import {isContainedPath} from "./workspace-files";

const DEBOUNCE_MS = 100;

/** Sentinel written into each root until the native watcher reports it back. */
const PROBE_PREFIX = ".claude-code-browser-watch-probe-";
const PROBE_RETRY_MS = 25;
const PROBE_TIMEOUT_MS = 1000;

export interface RecursiveWatcher
{
	once(event: "ready", listener: () => void): this;
	/**
	 * Settles once the watcher is delivering events, or once it closes first: a wait on a watcher that a restarted
	 * dev server closed mid-startup must still end, or its tracked activity names every later event-loop stall.
	 */
	whenReady(): Promise<void>;
	on(event: "add" | "change" | "unlink", listener: (path: string) => void): this;
	/** Also watch `roots`, skipping any already inside a watched root, and settle once their events are delivered. */
	addRoots(roots: readonly string[]): Promise<void>;
	close(): Promise<void>;
}

function hasErrorCode(error: unknown, code: string): boolean
{
	return error instanceof Error && "code" in error && typeof error.code === "string" && error.code === code;
}

/**
 * Prefer a git-ignored directory for the probe so a repository root never shows
 * the sentinel as an untracked file, even for the milliseconds it exists.
 */
async function resolveProbeDirectory(root: string): Promise<string>
{
	const gitDirectory = join(root, ".git");
	try
	{
		if ((await stat(gitDirectory)).isDirectory()) return gitDirectory;
	}
	catch
	{
		// A watched root does not have to be a git repository.
	}
	return root;
}

class RecursiveWatcherImpl extends EventEmitter implements RecursiveWatcher
{
	private readonly debounceByPath = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly nativeWatchers = new Map<string, NativeWatcher>();
	private readonly probeObservers = new Map<string, () => void>();
	private readonly probeTimers = new Set<ReturnType<typeof setTimeout>>();
	private closed = false;
	private settleReady: () => void = () =>
	{
	};
	private readonly ready = new Promise<void>((resolve) =>
	{
		this.settleReady = resolve;
	});

	constructor(
		roots: readonly string[],
		private readonly ignored: (path: string, stats?: Stats) => boolean,
	)
	{
		super();
		void this.start(roots);
	}

	override once(event: "ready", listener: () => void): this
	{
		return super.once(event, listener);
	}

	override on(event: "add" | "change" | "unlink", listener: (path: string) => void): this
	{
		return super.on(event, listener);
	}

	async whenReady(): Promise<void>
	{
		return this.ready;
	}

	async close(): Promise<void>
	{
		if (this.closed) return Promise.resolve();
		this.closed = true;

		for (const timer of this.debounceByPath.values()) clearTimeout(timer);
		this.debounceByPath.clear();
		for (const timer of this.probeTimers) clearTimeout(timer);
		this.probeTimers.clear();
		for (const observe of this.probeObservers.values()) observe();
		this.probeObservers.clear();

		for (const watcher of this.nativeWatchers.values()) watcher.close();
		this.nativeWatchers.clear();

		this.removeAllListeners();
		this.settleReady();
		return Promise.resolve();
	}

	private async start(roots: readonly string[]): Promise<void>
	{
		await this.addRoots(roots);
		if (!this.closed) this.emit("ready");
		this.settleReady();
	}

	async addRoots(roots: readonly string[]): Promise<void>
	{
		const resolvedRoots = await resolveDirectoryRoots(roots, new Set(), "widest");
		if (this.closed) return;

		const attachedRoots: string[] = [];
		for (const root of resolvedRoots)
		{
			// A root that contains a watched one attaches beside it: the debounce folds their events for one path together.
			if ([...this.nativeWatchers.keys()].some((watchedRoot) => isContainedPath(root, watchedRoot))) continue;
			try
			{
				const watcher = watchNative(
					root,
					{
						recursive: true,
						persistent: true,
					},
					(_event, relativePath) =>
					{
						this.handleNativeEvent(root, relativePath);
					},
				);
				watcher.on("error", (error) =>
				{
					this.handleNativeError(root, watcher, error);
				});
				this.nativeWatchers.set(root, watcher);
				attachedRoots.push(root);
			}
			catch (error)
			{
				console.error(`Recursive watcher failed for root ${root}:`, error);
			}
		}

		await Promise.all(attachedRoots.map(async (root) => this.waitUntilArmed(root)));
	}

	/**
	 * A returned native watcher is not necessarily delivering events yet: macOS
	 * arms the FSEvents stream asynchronously, so a write issued right after
	 * `watch()` returns can be dropped. Announce readiness only once the watcher
	 * has reported a sentinel of our own back to us, or once the probe's budget
	 * runs out. The budget is a timer, not a check between file operations: when
	 * FSEvents stalls, the probe's own stat, write and removal can hang for
	 * minutes, and startup must fall back to the unconfirmed watcher instead.
	 */
	private async waitUntilArmed(root: string): Promise<void>
	{
		let expire: () => void = () =>
		{
		};
		const expired = new Promise<"expired">((resolve) =>
		{
			expire = () =>
			{
				resolve("expired");
			};
		});
		// close() clears it with the other probe timers: a shutdown must not wait out the budget, and settles ready itself.
		const deadline = setTimeout(expire, PROBE_TIMEOUT_MS);
		this.probeTimers.add(deadline);
		let timedOut = false;
		const probePath = this.probePath(root);
		const probing = this.probe(probePath, () => timedOut);
		// Remove the sentinel only after the last write settles, so a write that lands late is not left behind.
		const removed = probing.then(async () => this.removeProbe(probePath));
		const outcome = await Promise.race([probing, expired]);
		timedOut = true;
		if ((outcome === "unconfirmed" || outcome === "expired") && !this.closed)
		{
			console.error(`Recursive watcher could not confirm event delivery for root ${root}`);
		}
		// Ready waits for the removal so a watched root never shows the sentinel, but not past the budget.
		await Promise.race([removed, expired]);
		clearTimeout(deadline);
		this.probeTimers.delete(deadline);
	}

	private async probePath(root: string): Promise<string>
	{
		return join(await resolveProbeDirectory(root), `${PROBE_PREFIX}${process.pid}-${randomUUID()}`);
	}

	/** Rewrite a sentinel until the watcher reports it back, the root cannot be written, or `expired()` says stop. */
	private async probe(
		probePathPromise: Promise<string>,
		expired: () => boolean,
	): Promise<"confirmed" | "unconfirmed" | "unwritable">
	{
		const probePath = await probePathPromise;
		const observed = new Promise<void>((resolve) =>
		{
			this.probeObservers.set(probePath, resolve);
		});

		try
		{
			while (!this.closed && !expired())
			{
				await writeFile(probePath, "", "utf8");
				if (await this.raceProbe(observed)) return "confirmed";
			}
			return "unconfirmed";
		}
		catch
		{
			// A root we cannot write into cannot be probed; trust the native watcher.
			return "unwritable";
		}
		finally
		{
			this.probeObservers.delete(probePath);
		}
	}

	private async removeProbe(probePathPromise: Promise<string>): Promise<void>
	{
		await rm(
			await probePathPromise,
			{
				force: true,
			},
		).catch(() => {});
	}

	/** Resolve true when the probe came back, false when it is time to rewrite it. */
	private async raceProbe(observed: Promise<void>): Promise<boolean>
	{
		return new Promise((resolve) =>
		{
			const timer = setTimeout(() =>
			{
				this.probeTimers.delete(timer);
				resolve(false);
			}, PROBE_RETRY_MS);
			this.probeTimers.add(timer);
			void observed.then(() =>
			{
				clearTimeout(timer);
				this.probeTimers.delete(timer);
				resolve(true);
			});
		});
	}

	private handleNativeEvent(root: string, relativePath: string | Buffer | null): void
	{
		if (this.closed || typeof relativePath !== "string") return;

		const path = join(root, relativePath);
		if (basename(path).startsWith(PROBE_PREFIX))
		{
			this.probeObservers.get(path)?.();
			return;
		}
		if (this.ignored(path)) return;

		// macOS reports a mutation of the watched directory itself under the root's
		// own basename, which reads as a child path that never existed.
		const describesRootItself = relativePath === basename(root);

		const existingTimer = this.debounceByPath.get(path);
		if (existingTimer !== undefined) clearTimeout(existingTimer);
		this.debounceByPath.set(
			path,
			setTimeout(() =>
			{
				this.debounceByPath.delete(path);
				void this.classifyAndEmit(path, describesRootItself);
			}, DEBOUNCE_MS),
		);
	}

	private async classifyAndEmit(path: string, describesRootItself: boolean): Promise<void>
	{
		try
		{
			const stats = await stat(path);
			if (!this.closed && stats.isFile() && !this.ignored(path, stats))
			{
				this.emit("change", path);
			}
		}
		catch (error)
		{
			if (!this.closed && hasErrorCode(error, "ENOENT"))
			{
				if (describesRootItself) return;
				this.emit("unlink", path);
			}
			else if (!this.closed)
			{
				console.error(`Recursive watcher could not classify ${path}:`, error);
			}
		}
	}

	private handleNativeError(root: string, watcher: NativeWatcher, error: Error): void
	{
		if (this.closed || this.nativeWatchers.get(root) !== watcher) return;
		console.error(`Recursive watcher failed for root ${root}:`, error);
		watcher.close();
		this.nativeWatchers.delete(root);
	}
}

export function createRecursiveWatcher(
	roots: readonly string[],
	ignored: (path: string, stats?: Stats) => boolean,
): RecursiveWatcher
{
	return new RecursiveWatcherImpl(roots, ignored);
}
