import {execFile, execFileSync} from "node:child_process";
import {randomInt} from "node:crypto";
import
{
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {basename, join, resolve} from "node:path";
import {promisify} from "node:util";

// Every test that runs scripts/server.sh goes through this helper. The script's
// defaults match the user's real production server (its process title, and its
// snapshot's command line before the rename), so a test using them could
// inspect, and stop, that server. isolatedServerEnv gives each run its own
// title, entry-point pattern, project directory and cache, none of which any
// real server shares.

export const projectRoot = resolve(process.cwd());
export const serverScript = join(projectRoot, "scripts", "server.sh");

/** The title the real production server gives itself (src/lib/server-process-title.ts). */
export const DEFAULT_SERVER_TITLE = "claude-code-browser-server";

/** Escapes a literal for use inside a pgrep (POSIX extended) regular expression. */
export function escapeRegExp(literal: string): string
{
	return literal.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
}

export interface ServerScriptRun
{
	/** A fresh temp directory, realpath'd: lsof reports a process's resolved cwd and server.sh compares it verbatim. */
	readonly runDir: string;
	/** Unique per run; also used as the fake server's command-line marker. */
	readonly instance: string;
	/** A process title no real server has. */
	readonly title: string;
	/** A SERVER_ENTRY_MATCH that only matches entry points under runDir. */
	readonly entryMatch: string;
}

export function newServerScriptRun(prefix: string): ServerScriptRun
{
	const runDir = realpathSync(mkdtempSync(join(tmpdir(), `${prefix}-`)));
	const instance = basename(runDir);
	return {
		runDir,
		instance,
		title: `ccb-test-server-${instance}`,
		entryMatch: `${escapeRegExp(runDir)}/.*\\.output/server/index\\.mjs`,
	};
}

/**
 * server.sh's environment for a test run: the caller's base environment with the run's own title, entry-point
 * pattern, project directory (only processes with this cwd are managed) and cache (snapshots and the log), plus
 * `overrides`.
 */
export function isolatedServerEnv(
	run: ServerScriptRun,
	{
		port,
		projectDir = run.runDir,
		base = process.env,
		overrides = {},
	}:
	{
		port: string;
		projectDir?: string;
		base?: NodeJS.ProcessEnv;
		overrides?: NodeJS.ProcessEnv;
	},
): NodeJS.ProcessEnv
{
	const {SERVER_CMD: _cmd, SERVER_MATCH: _match, SNAPSHOT_ROOT: _snapshots, LOG_FILE: _log, ...rest} = base;
	return {
		...rest,
		PORT: port,
		PROJECT_DIR: projectDir,
		XDG_CACHE_HOME: join(run.runDir, "cache"),
		SERVER_TITLE: run.title,
		SERVER_ENTRY_MATCH: run.entryMatch,
		// tests/fixtures/fake-server.mjs exits once this process is gone, so an aborted run leaves no server behind.
		FAKE_SERVER_OWNER_PID: String(process.pid),
		...overrides,
	};
}

// Ports come from a range below every OS's ephemeral range (macOS 49152+, Linux 32768+), so no listen(0) anywhere
// on the machine is ever handed one. Each is claimed with an exclusive lock file naming the claiming pid and held
// until the test file releases it (releaseReservedPorts in its afterAll) or the process exits, so no two test
// processes, in this file or any other, ever share a port. A port picked by listen(0) and released, as before, could
// be handed to any other process before server.sh bound it. vitest ends its workers without an exit event, so the
// exit hook alone leaked a lock per port; each reservation also sweeps away locks whose owner has died.
const RESERVED_PORTS =
{
	first: 20_000,
	last: 29_999,
};
const reservationDir = join(tmpdir(), "ccb-test-port-reservations");
const heldReservations = new Set<string>();
let releaseRegistered = false;
/** A lock this old is no claim in progress: a reclaim writes a fresh file, so its mtime would be recent. */
const STALE_LOCK_AGE_MS = 60_000;

function isAlive(pid: number): boolean
{
	try
	{
		process.kill(pid, 0);
		return true;
	}
	catch (error)
	{
		return errorField(error, "code") === "EPERM";
	}
}

function claimLock(lock: string): boolean
{
	try
	{
		writeFileSync(
			lock,
			`${String(process.pid)}\n`,
			{
				flag: "wx",
			},
		);
		return true;
	}
	catch (error)
	{
		if (errorField(error, "code") !== "EEXIST")
		{
			throw error;
		}
	}
	if (lockOwnerAlive(lock))
	{
		return false;
	}
	// The claimant died without releasing it.
	rmSync(
		lock,
		{
			force: true,
		},
	);
	try
	{
		writeFileSync(
			lock,
			`${String(process.pid)}\n`,
			{
				flag: "wx",
			},
		);
		return true;
	}
	catch
	{
		return false;
	}
}

/** Whether binding exactly `host`:`port` succeeds; a host this machine lacks (no IPv6 loopback) holds no listener. */
async function canBind(port: number, host: string): Promise<boolean>
{
	return new Promise((resolveBindable) =>
	{
		const probe = createServer();
		probe.once("error", (error) =>
		{
			const code = errorField(error, "code");
			resolveBindable(code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT");
		});
		probe.listen(
			{
				port,
				host,
				ipv6Only: host === "::",
			},
			() =>
			{
				probe.close(() =>
				{
					resolveBindable(true);
				});
			},
		);
	});
}

/**
 * Whether nothing listens on `port`. Node sets SO_REUSEADDR, so one listen(port) binds over a listener on any one
 * specific address; each loopback and wildcard address is probed on its own (catching other users' listeners too),
 * and server.sh's own lookup must report none, since that is what start and stop would treat as the server.
 */
export async function portIsFree(port: number): Promise<boolean>
{
	for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"])
	{
		if (!(await canBind(port, host)))
		{
			return false;
		}
	}
	return portListeners(String(port)).length === 0;
}

function lockOwnerAlive(lock: string): boolean
{
	const owner = Number.parseInt(readFileSync(lock, "utf8"), 10);
	return Number.isInteger(owner) && isAlive(owner);
}

/** Removes every lock whose owner has died, so locks left by killed workers don't pile up. */
function sweepStaleLocks(): void
{
	const cutoff = Date.now() - STALE_LOCK_AGE_MS;
	for (const name of readdirSync(reservationDir))
	{
		const lock = join(reservationDir, name);
		try
		{
			if (statSync(lock).mtimeMs < cutoff && !lockOwnerAlive(lock))
			{
				rmSync(
					lock,
					{
						force: true,
					},
				);
			}
		}
		catch (error)
		{
			// Another process released or reclaimed it first.
			if (errorField(error, "code") !== "ENOENT")
			{
				throw error;
			}
		}
	}
}

/** Gives back a port reservePort handed this process. */
export function releasePort(port: string): void
{
	const lock = join(reservationDir, port);
	if (heldReservations.delete(lock))
	{
		rmSync(
			lock,
			{
				force: true,
			},
		);
	}
}

/** Gives back every port this process reserved. Each file that reserves ports calls it in afterAll. */
export function releaseReservedPorts(): void
{
	for (const lock of heldReservations)
	{
		rmSync(
			lock,
			{
				force: true,
			},
		);
	}
	heldReservations.clear();
}

/** A port no other test process holds and nothing is listening on, reserved for this process until released. */
export async function reservePort(): Promise<string>
{
	mkdirSync(
		reservationDir,
		{
			recursive: true,
		},
	);
	if (!releaseRegistered)
	{
		releaseRegistered = true;
		process.once("exit", releaseReservedPorts);
	}
	sweepStaleLocks();
	const span = RESERVED_PORTS.last - RESERVED_PORTS.first + 1;
	const offset = randomInt(span);
	for (let index = 0; index < span; index++)
	{
		const port = RESERVED_PORTS.first + ((offset + index) % span);
		const lock = join(reservationDir, String(port));
		if (!claimLock(lock))
		{
			continue;
		}
		if (await portIsFree(port))
		{
			heldReservations.add(lock);
			return String(port);
		}
		// Something outside the tests listens here; leave the port for a later claim to retry.
		rmSync(
			lock,
			{
				force: true,
			},
		);
	}
	throw new Error(`No free port in ${String(RESERVED_PORTS.first)}-${String(RESERVED_PORTS.last)}`);
}

const execFileAsync = promisify(execFile);

/**
 * Runs `server.sh <command>` with its own timeout, under the test's, so a stall fails as "server.sh <command>
 * timed out" with its output so far rather than as a bare test timeout that hides which step hung.
 */
export async function runServerScript(
	command: string,
	{
		env,
		cwd = projectRoot,
		timeoutMs,
	}:
	{
		env: NodeJS.ProcessEnv;
		cwd?: string;
		timeoutMs: number;
	},
): Promise<string>
{
	try
	{
		const {stdout} = await execFileAsync(
			"bash",
			[serverScript, command],
			{
				cwd,
				encoding: "utf8",
				env,
				timeout: timeoutMs,
			},
		);
		return stdout;
	}
	catch (error)
	{
		const killed = errorField(error, "killed") === true;
		const stdout = stringField(error, "stdout");
		const stderr = stringField(error, "stderr");
		const what = killed ? `timed out after ${timeoutMs}ms` : "failed";
		throw Object.assign(
			new Error(
				`server.sh ${command} ${what}\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
				{
					cause: error,
				},
			),
			{
				stdout,
				stderr,
			},
		);
	}
}

function errorField(error: unknown, key: string): unknown
{
	return typeof error === "object" && error !== null && key in error ? Reflect.get(error, key) : undefined;
}

function stringField(error: unknown, key: string): string
{
	const value = errorField(error, key);
	return typeof value === "string" ? value : "";
}

/**
 * `server.sh listeners`: one `<pid>\t<address>:<port>` line per TCP socket listening on `port`, sorted. server.sh's
 * own lookup (libproc on macOS, where netstat lists no TCP sockets since macOS 27.2 and lsof -i stats every mount
 * point), so a test sees exactly what start and stop see.
 */
export function portListeners(port: string): string[]
{
	return execFileSync(
		"bash",
		[serverScript, "listeners"],
		{
			encoding: "utf8",
			timeout: 10_000,
			env:
			{
				...process.env,
				PORT: port,
			},
		},
	)
		.split("\n")
		.filter(Boolean)
		.toSorted();
}

/** PIDs listening on `port`, sorted, each once. */
export function portOwners(port: string): string[]
{
	return [...new Set(portListeners(port).map((line) => line.split("\t")[0] ?? ""))].toSorted();
}

/**
 * Puts a `pgrep` on a PATH directory that only ever reports the given decoy PIDs (those whose command line matches
 * the pattern) and appends each pattern it is asked for to `<dir>/patterns`. server.sh run with this PATH can use
 * its production defaults without seeing any real server.
 */
export function decoyOnlyPgrep(dir: string, decoyPids: readonly number[]): string
{
	mkdirSync(
		dir,
		{
			recursive: true,
		},
	);
	writeFileSync(
		join(dir, "pgrep"),
		[
			"#!/bin/bash",
			'pattern="${!#}"',
			`printf '%s\\n' "$pattern" >>"${join(dir, "patterns")}"`,
			`for pid in ${decoyPids.join(" ")}; do`,
			'    if ps -o command= -p "$pid" 2>/dev/null | grep -Eq -- "$pattern"; then echo "$pid"; fi',
			"done",
			"",
		].join("\n"),
		{
			mode: 0o755,
		},
	);
	return join(dir, "patterns");
}

/**
 * Times a test's phases so a stall fails as "<phase> did not finish before the <deadline> phase deadline" with every
 * phase's start offset and duration, never as a bare test timeout that hides which step hung. The deadline sits just
 * under the test's own timeout, so only a phase that would have timed the test out anyway fails: a phase that is
 * merely slower than its estimate, as on a loaded machine, passes and is flagged in the report. A fixture that boots
 * in ~100ms took over 8s under load only because the whole process stalled, not because the fixture hung.
 */
export class PhaseTimer
{
	private readonly started = Date.now();
	private readonly lines: string[] = [];

	constructor(private readonly deadlineMs: number)
	{
	}

	/** `diagnose` runs only when the phase misses the deadline, and its text joins the failure. */
	async step<T>(name: string, estimateMs: number, action: () => Promise<T> | T, diagnose?: () => string): Promise<T>
	{
		const at = Date.now();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<
		{
			done: false;
		}>((resolveDeadline) =>
		{
			// After a stall the deadline timer and the action's I/O are due together, and timers run before I/O; waiting
			// one setImmediate lets I/O that already arrived settle the action first.
			timer = setTimeout(
				() =>
				{
					setImmediate(() =>
					{
						resolveDeadline(
							{
								done: false,
							},
						);
					});
				},
				Math.max(0, this.started + this.deadlineMs - at),
			);
		});
		try
		{
			const outcome = await Promise.race([
				Promise.resolve()
					.then(action)
					.then((value) => (
					{
						done: true as const,
						value,
					})),
				deadline,
			]);
			if (!outcome.done)
			{
				const details = diagnose === undefined ? "" : `\n${diagnose()}`;
				throw new Error(
					`${name} did not finish before the ${String(this.deadlineMs)}ms phase deadline${details}`,
				);
			}
			const elapsed = Date.now() - at;
			this.record(name, at, "ok", elapsed > estimateMs ? `, over its ${String(estimateMs)}ms estimate` : "");
			return outcome.value;
		}
		catch (error)
		{
			this.record(name, at, "FAILED");
			const reason = error instanceof Error ? error.message : String(error);
			throw new Error(
				`${reason}\n--- phases ---\n${this.report()}`,
				{
					cause: error,
				},
			);
		}
		finally
		{
			clearTimeout(timer);
		}
	}

	report(): string
	{
		return this.lines.join("\n");
	}

	private record(name: string, at: number, outcome: string, note = ""): void
	{
		this.lines.push(`+${String(at - this.started)}ms ${name}: ${outcome} in ${String(Date.now() - at)}ms${note}`);
	}
}

/** A process's scheduler state and CPU time, telling a starved process (runnable, little CPU) from a hung one. */
export function processUsage(label: string, pid: number | undefined): string
{
	if (pid === undefined)
	{
		return `${label}: never spawned`;
	}
	try
	{
		const [state = "?", cpu = "?"] = execFileSync(
			"ps",
			["-o", "state=,time=", "-p", String(pid)],
			{
				encoding: "utf8",
				timeout: 2000,
			},
		)
			.trim()
			.split(/\s+/);
		return `${label} pid ${String(pid)}: state ${state}, cpu ${cpu}`;
	}
	catch
	{
		return `${label} pid ${String(pid)}: gone`;
	}
}

/** PIDs of every process whose command line names the run's directory: whatever server.sh launched for it. */
export function serverProcesses(run: ServerScriptRun): number[]
{
	try
	{
		return execFileSync(
			"pgrep",
			["-f", escapeRegExp(run.runDir)],
			{
				encoding: "utf8",
				timeout: 10_000,
			},
		)
			.trim()
			.split("\n")
			.map(Number)
			.filter((pid) => pid !== process.pid)
			.toSorted((a, b) => a - b);
	}
	catch (error)
	{
		// pgrep exits 1 when nothing matches.
		if (errorField(error, "status") === 1)
		{
			return [];
		}
		throw error;
	}
}

/**
 * SIGKILLs every process launched for the run, with its process group (server.sh starts the server as its own group
 * leader), and waits until none is left. Test teardown calls it whether or not server.sh stop succeeded.
 */
export async function killServerProcesses(run: ServerScriptRun, timeoutMs = 10_000): Promise<void>
{
	const pids = serverProcesses(run);
	for (const pid of pids)
	{
		for (const target of [-pid, pid])
		{
			try
			{
				process.kill(target, "SIGKILL");
			}
			catch
			{
				// Not a group leader, or already gone.
			}
		}
	}
	const deadline = Date.now() + timeoutMs;
	let survivors = serverProcesses(run);
	while (survivors.length > 0)
	{
		if (Date.now() > deadline)
		{
			throw new Error(`Processes for ${run.runDir} survived SIGKILL: ${survivors.join(", ")}`);
		}
		await new Promise((resolveWait) =>
		{
			setTimeout(resolveWait, 50);
		});
		survivors = serverProcesses(run);
	}
}
