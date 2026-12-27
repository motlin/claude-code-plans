import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {homedir} from "node:os";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";

import {ghPrLookup, parseGhPrList, parseGhPrView, type GhPrAnswer} from "./gh-pr-lookup";
import {ghPrDetailsLookup, parseGhPrDetails, type PrDetails} from "./pr-details";
import
{
	keepKnownConflict,
	mergeConflicts,
	parseGhPrStatusCache,
	resolvePrStatus,
	samePrStatus,
	type GhStatus,
	type MergeVerdict,
	type PrCheckRuns,
	type PrStatus,
	type PrStatusWithCheckRuns,
} from "./pr-status";
import type {SessionEntry, SessionPrLink} from "./sessions";
import {errnoCode} from "./narrow";

/** Runs `gh <args>` (argv, never a shell) in `cwd` and resolves its stdout; aborting `signal` kills it. */
export type GhRunner = (args: string[], cwd: string | undefined, signal?: AbortSignal) => Promise<string>;

export interface PrStatusTarget
{
	projectId: string;
	prLink: SessionPrLink | undefined;
	cwd: string | undefined;
	branch: string | undefined;
	/** Last transcript activity; `gh` is only asked about recently active sessions. */
	mtimeMs: number;
}

export interface PrStatusService
{
	/** The best known PR status right now; never waits on `gh` or the disk. */
	lookup(target: PrStatusTarget): PrStatus | null;
	/** `lookup` plus each check of an open or draft PR, or that the first details fetch is still to list them. */
	lookupWithCheckRuns(target: PrStatusTarget): PrStatusWithCheckRuns | null;
	/** What the last telling `gh` call showed; null until one has. */
	ghStatus(): GhStatus | null;
	/** Runs `gh` once, now, to update `ghStatus()`; lookups resume when it is no longer missing. */
	recheckGh(): Promise<void>;
	/** Resolves once every queued refresh has settled (for tests). */
	idle(): Promise<void>;
	/**
	 * Server shutdown: kill the running `gh` and drop the queued refreshes. A queue of calls that each wait out their
	 * timeout would otherwise keep the process alive for minutes after the HTTP server closed.
	 */
	stop(): void;
}

/** Needs a token but no scope, and does not count against the rate limit it reports. */
const GH_CHECK_ARGS = ["api", "rate_limit", "--silent"];

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const OPEN_TTL_MS = 5 * MINUTE;
const FINAL_TTL_MS = 6 * HOUR;
const MAX_BACKOFF_MS = HOUR;
/** How long changed answers wait for the rest of the queue: a restarted server asks `gh` about every recent branch. */
const CHANGE_BATCH_MS = 10 * 1000;

interface GhEntry<T = PrStatus | null>
{
	value: T;
	/** What `value.conflicting` came from, so a known conflict can outlast GitHub's UNKNOWN. */
	verdict: MergeVerdict | null;
	retryAt: number;
	failures: number;
	pending: boolean;
	projects: Set<string>;
}

function sameDetails(a: PrDetails | null, b: PrDetails)
{
	return (
		a !== null &&
		a.headBranch === b.headBranch &&
		a.additions === b.additions &&
		a.deletions === b.deletions &&
		a.unresolvedReviewThreads === b.unresolvedReviewThreads &&
		a.conflicting === b.conflicting &&
		a.failingChecks.join("\u0000") === b.failingChecks.join("\u0000")
	);
}

/** The answer's PR status with its `conflicting` flag, keeping a conflict already known for the same open PR. */
function withConflicts(entry: GhEntry, {status, verdict}: GhPrAnswer): PrStatus
{
	const samePr = entry.value?.number === status.number && (status.state === "open" || status.state === "draft");
	entry.verdict = keepKnownConflict(samePr ? entry.verdict : null, verdict);
	return {
		...status,
		...mergeConflicts(entry.verdict),
	};
}

/** The url of an open or draft PR, the only ones whose details are fetched. */
function unfinishedPrUrl(status: PrStatus | null): string | undefined
{
	return status?.state === "open" || status?.state === "draft" ? status.url : undefined;
}

/** What a failed `gh` call says about `gh` itself; null for any other failure (offline, rate limited, no repository). */
function ghStatusOfFailure(error: unknown): GhStatus | null
{
	if (errnoCode(error) === "ENOENT") return "missing";
	// Exit code 4 is gh's "authentication required"; a revoked token exits 1. Both messages say to run `gh auth login`.
	if (error instanceof Error && error.message.includes("gh auth login")) return "auth";
	return null;
}

/**
 * In-memory PR state for session rows. Sources, in order: the indexed `pr-link` record, the
 * statusline's gh-pr-status-cache.json, then `gh` (serialized, cached with a TTL, exponential
 * backoff on failure). An open or draft PR with a GitHub url also gets its head branch, failing
 * check names, unresolved review threads and merge conflicts from `gh api graphql`, on the same schedule. Lookups answer from memory and queue refreshes in the background;
 * `onChange` fires with the project ids of the sessions whose answers changed, once per batch of refreshes, and
 * `onCheckRunsChange` with the url of a PR whose check runs changed, or could not be read while none are known.
 */
export function createPrStatusService({
	runGh,
	readCacheFile,
	now = Date.now,
	onChange,
	onCheckRunsChange,
	cacheFileTtlMs = MINUTE,
	lookupWindowMs = 14 * DAY,
}: {
	runGh: GhRunner;
	readCacheFile: () => Promise<string | null>;
	now?: () => number;
	onChange: (projectIds: ReadonlySet<string>) => void;
	onCheckRunsChange: (url: string) => void;
	cacheFileTtlMs?: number;
	lookupWindowMs?: number;
}): PrStatusService
{
	let cacheFile = new Map<string, PrStatus>();
	let cacheFileReadAt: number | null = null;
	let cacheFileLoad: Promise<void> | null = null;
	const projectsByUrl = new Map<string, Set<string>>();
	const ghEntries = new Map<string, GhEntry>();
	const detailEntries = new Map<string, GhEntry<PrDetails | null>>();
	const checkRunsByUrl = new Map<string, PrCheckRuns>();
	let queue: Promise<void> = Promise.resolve();
	let queuedRefreshes = 0;
	let changedProjects = new Set<string>();
	let batchStartedAt = 0;
	let ghStatus: GhStatus | null = null;
	const stopping = new AbortController();
	const {signal} = stopping;

	async function ensureCacheFile(): Promise<void>
	{
		if (cacheFileLoad !== null) return cacheFileLoad;
		if (cacheFileReadAt !== null && now() - cacheFileReadAt < cacheFileTtlMs)
		{
			return Promise.resolve();
		}
		cacheFileLoad = readCacheFile()
			.then((text) =>
			{
				const next = text === null ? new Map<string, PrStatus>() : parseGhPrStatusCache(text);
				const changed = new Set<string>();
				for (const url of new Set([...cacheFile.keys(), ...next.keys()]))
				{
					if (samePrStatus(cacheFile.get(url) ?? null, next.get(url) ?? null)) continue;
					for (const projectId of projectsByUrl.get(url) ?? []) changed.add(projectId);
				}
				cacheFile = next;
				if (changed.size > 0) onChange(changed);
			})
			.catch(() => undefined)
			.finally(() =>
			{
				cacheFileReadAt = now();
				cacheFileLoad = null;
			});
		return cacheFileLoad;
	}

	function enqueue(run: () => Promise<void>): void
	{
		queuedRefreshes += 1;
		queue = queue.then(run).then(() =>
		{
			queuedRefreshes -= 1;
			if (changedProjects.size === 0) return;
			if (queuedRefreshes > 0 && now() - batchStartedAt < CHANGE_BATCH_MS) return;
			const changed = changedProjects;
			changedProjects = new Set();
			onChange(changed);
		});
	}

	function noteChanged(projectIds: ReadonlySet<string>): void
	{
		if (changedProjects.size === 0) batchStartedAt = now();
		for (const projectId of projectIds) changedProjects.add(projectId);
	}

	async function refresh(
		entry: GhEntry,
		target: PrStatusTarget,
		args: string[],
		cwd: string | undefined,
		kind: "view" | "list",
	)
	{
		try
		{
			await ensureCacheFile();
			if (signal.aborted) return;
			if (target.prLink !== undefined && cacheFile.has(target.prLink.url))
			{
				entry.retryAt = now() + cacheFileTtlMs;
				return;
			}
			const stdout = await runGh(args, cwd, signal);
			noteGhWorks();
			const answer = kind === "view" ? parseGhPrView(stdout) : parseGhPrList(stdout);
			const value = answer === null ? null : withConflicts(entry, answer);
			entry.failures = 0;
			entry.retryAt =
				now() + (value?.state === "merged" || value?.state === "closed" ? FINAL_TTL_MS : OPEN_TTL_MS);
			if (!samePrStatus(entry.value, value))
			{
				entry.value = value;
				noteChanged(entry.projects);
			}
		}
		catch (error)
		{
			backOff(entry, error);
		}
		finally
		{
			entry.pending = false;
		}
	}

	function noteGhWorks()
	{
		if (ghStatus === "ok") return;
		ghStatus = "ok";
		// Lookups that failed while gh was missing or signed out would otherwise wait out up to an hour.
		for (const entry of [...ghEntries.values(), ...detailEntries.values()])
		{
			if (entry.failures > 0) entry.retryAt = 0;
		}
	}

	async function recheckGh(): Promise<void>
	{
		try
		{
			await runGh(GH_CHECK_ARGS, undefined, signal);
			noteGhWorks();
		}
		catch (error)
		{
			// A gh that ran is installed, whatever it answered.
			ghStatus = ghStatusOfFailure(error) ?? (ghStatus === "missing" ? null : ghStatus);
		}
	}

	function backOff(entry: GhEntry<unknown>, error: unknown)
	{
		ghStatus = ghStatusOfFailure(error) ?? ghStatus;
		entry.failures += 1;
		entry.retryAt = now() + Math.min(MINUTE * 2 ** (entry.failures - 1), MAX_BACKOFF_MS);
	}

	async function refreshDetails(entry: GhEntry<PrDetails | null>, url: string, args: string[])
	{
		if (signal.aborted) return;
		try
		{
			const stdout = await runGh(args, undefined, signal);
			noteGhWorks();
			const {details, checkRuns, verdict} = parseGhPrDetails(stdout);
			entry.verdict = keepKnownConflict(entry.verdict, verdict);
			const value =
			{
				...details,
				...mergeConflicts(entry.verdict),
			};
			entry.failures = 0;
			entry.retryAt = now() + OPEN_TTL_MS;
			if (!sameDetails(entry.value, value))
			{
				entry.value = value;
				noteChanged(entry.projects);
			}
			entry.pending = false;
			if (!isDeepStrictEqual(checkRunsByUrl.get(url), checkRuns))
			{
				checkRunsByUrl.set(url, checkRuns);
				onCheckRunsChange(url);
			}
		}
		catch (error)
		{
			backOff(entry, error);
			entry.pending = false;
			// Whoever was told the list is on its way hears that it isn't.
			if (!checkRunsByUrl.has(url)) onCheckRunsChange(url);
		}
	}

	/** Merge known review details over an open or draft PR, queueing their refresh when due. */
	function withDetails(status: PrStatus | null, target: PrStatusTarget): PrStatus | null
	{
		const url = unfinishedPrUrl(status);
		if (status === null || url === undefined) return status;
		const request = ghPrDetailsLookup(url);
		if (request === null) return status;
		let entry = detailEntries.get(request.key);
		if (entry === undefined)
		{
			entry =
			{
				value: null,
				verdict: null,
				retryAt: 0,
				failures: 0,
				pending: false,
				projects: new Set(),
			};
			detailEntries.set(request.key, entry);
		}
		entry.projects.add(target.projectId);
		if (
			!signal.aborted &&
			ghStatus !== "missing" &&
			!entry.pending &&
			now() >= entry.retryAt &&
			now() - target.mtimeMs < lookupWindowMs
		)
		{
			entry.pending = true;
			const queued = entry;
			enqueue(async () => refreshDetails(queued, url, request.args));
		}
		return entry.value === null
			? status
			:
				{
					...status,
					...entry.value,
				};
	}

	function lookup(target: PrStatusTarget): PrStatus | null
	{
		const {prLink} = target;
		if (prLink !== undefined)
		{
			const projects = projectsByUrl.get(prLink.url) ?? new Set<string>();
			projects.add(target.projectId);
			projectsByUrl.set(prLink.url, projects);
		}
		void ensureCacheFile();

		const request = ghPrLookup(target);
		let entry: GhEntry | undefined;
		if (request !== null)
		{
			entry = ghEntries.get(request.key);
			if (entry === undefined)
			{
				entry =
				{
					value: null,
					verdict: null,
					retryAt: 0,
					failures: 0,
					pending: false,
					projects: new Set(),
				};
				ghEntries.set(request.key, entry);
			}
			entry.projects.add(target.projectId);
			const eligible =
				!signal.aborted &&
				ghStatus !== "missing" &&
				!entry.pending &&
				now() >= entry.retryAt &&
				now() - target.mtimeMs < lookupWindowMs &&
				!(prLink !== undefined && cacheFile.has(prLink.url));
			if (eligible)
			{
				entry.pending = true;
				const queued = entry;
				enqueue(async () => refresh(queued, target, request.args, request.cwd, request.kind));
			}
		}
		return withDetails(
			resolvePrStatus(
				{
					prLink,
					cacheFile,
					gh: entry?.value ?? null,
				},
			),
			target,
		);
	}

	function lookupWithCheckRuns(target: PrStatusTarget): PrStatusWithCheckRuns | null
	{
		const status = lookup(target);
		const url = unfinishedPrUrl(status);
		if (status === null || url === undefined) return status;
		const checkRuns = checkRunsByUrl.get(url);
		if (checkRuns !== undefined)
			return {
				...status,
				checkRuns,
			};
		const request = ghPrDetailsLookup(url);
		// A gh known to be missing or signed out explains the gap better than the lookup that will fail.
		const asking =
			request !== null &&
			detailEntries.get(request.key)?.pending === true &&
			(ghStatus === null || ghStatus === "ok");
		return asking
			?
				{
					...status,
					checkRunsPending: true,
				}
			: status;
	}

	async function idle(): Promise<void>
	{
		let settled: Promise<void> | null = null;
		while (settled !== queue || cacheFileLoad !== null)
		{
			settled = queue;
			await Promise.all([queue, cacheFileLoad]);
		}
	}

	return {
		lookup,
		lookupWithCheckRuns,
		ghStatus: () => ghStatus,
		recheckGh,
		idle,
		stop: () =>
		{
			stopping.abort();
		},
	};
}

const GH_TIMEOUT_MS = 15 * 1000;

/** `gh` (argv, never a shell) with a timeout and prompts off; the real `GhRunner`. */
export async function runGhCommand(args: string[], cwd: string | undefined, signal?: AbortSignal): Promise<string>
{
	return new Promise((resolve, reject) =>
	{
		execFile(
			"gh",
			args,
			{
				cwd,
				timeout: GH_TIMEOUT_MS,
				...(signal === undefined
					? {}
					:
						{
							signal,
						}),
				env:
				{
					...process.env,
					GH_PROMPT_DISABLED: "1",
					NO_COLOR: "1",
				},
			},
			(error: Error | null, stdout: string) =>
			{
				if (error)
				{
					// Node reports a deleted working directory as ENOENT too, as if `gh` itself were missing.
					if (errnoCode(error) === "ENOENT" && cwd !== undefined && !existsSync(cwd))
					{
						reject(new Error(`gh cannot run in ${cwd}: no such directory`));
						return;
					}
					reject(error);
					return;
				}
				resolve(stdout);
			},
		);
	});
}

async function readGhPrStatusCacheFile(): Promise<string | null>
{
	try
	{
		return await readFile(join(homedir(), ".claude", "gh-pr-status-cache.json"), "utf8");
	}
	catch
	{
		return null;
	}
}

let service: PrStatusService | null = null;

/** Start answering PR lookups at server startup; tests never call this, so they never run `gh`. */
export function initPrStatusService(
	onChange: (projectIds: ReadonlySet<string>) => void,
	onCheckRunsChange: (url: string) => void,
): void
{
	service = createPrStatusService(
		{
			runGh: runGhCommand,
			readCacheFile: readGhPrStatusCacheFile,
			onChange,
			onCheckRunsChange,
		},
	);
}

/** Server shutdown: stop running `gh`; later lookups answer null. */
export function stopPrStatusService(): void
{
	service?.stop();
	service = null;
}

/** The session detail's PR status from the running service, or null before `initPrStatusService` (tests). */
export function lookupPrStatusWithCheckRuns(target: PrStatusTarget): PrStatusWithCheckRuns | null
{
	return service?.lookupWithCheckRuns(target) ?? null;
}

/** Whether the server's `gh` works, or null before a `gh` call has shown it (and in tests). */
export function ghStatus(): GhStatus | null
{
	return service?.ghStatus() ?? null;
}

/** Runs `gh` once to update `ghStatus()`; nothing before `initPrStatusService` (tests). */
export async function recheckGh(): Promise<void>
{
	await service?.recheckGh();
}

/** A session row's PR status, or null before `initPrStatusService` (tests) or without data. */
export function lookupSessionPrStatus(entry: SessionEntry): PrStatus | null
{
	return (
		service?.lookup(
			{
				projectId: entry.project,
				prLink: entry.pr,
				cwd: entry.cwd,
				branch: entry.gitBranch,
				mtimeMs: entry.mtime.getTime(),
			},
		) ?? null
	);
}
