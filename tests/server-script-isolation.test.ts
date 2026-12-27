import {type ChildProcess, execFileSync, spawn} from "node:child_process";
import {once} from "node:events";
import {existsSync, readFileSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {connect, createServer, type Socket} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {afterAll, describe, expect, it} from "vite-plus/test";
import
{
	DEFAULT_SERVER_TITLE,
	decoyOnlyPgrep,
	escapeRegExp,
	releasePort,
	releaseReservedPorts,
	reservePort,
	isolatedServerEnv,
	newServerScriptRun,
	PhaseTimer,
	portIsFree,
	projectRoot,
	runServerScript,
} from "./helpers/server-script";
import {withStdinFile} from "./helpers/stdin-file";

// server.sh's defaults match the user's real production server, so no test may
// run it with them except against decoys. These cases prove the shared helper's
// environment can never reach a real server, and check the production defaults
// with a pgrep that only ever reports this file's own decoy processes.

const fixture = join(projectRoot, "tests", "fixtures", "fake-server.mjs");
const run = newServerScriptRun("server-script-isolation");
const children: ChildProcess[] = [];

afterAll(() =>
{
	releaseReservedPorts();
	for (const child of children)
	{
		child.kill("SIGKILL");
	}
	rmSync(
		run.runDir,
		{
			recursive: true,
			force: true,
		},
	);
});

/** Whether `pattern` (as pgrep -f would apply it) matches `commandLine`. */
function grepMatches(pattern: string, commandLine: string): boolean
{
	try
	{
		withStdinFile(`${commandLine}\n`, (stdin) =>
			execFileSync(
				"grep",
				["-Eq", "--", pattern],
				{
					stdio: [stdin, "pipe", "inherit"],
				},
			),
		);
		return true;
	}
	catch
	{
		return false;
	}
}

/** Spawns a long-lived process in the run directory and resolves once it prints its first line. */
async function spawnDecoy(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<ChildProcess>
{
	const child = spawn(
		"node",
		args,
		{
			cwd: run.runDir,
			detached: true,
			stdio: ["ignore", "pipe", "ignore"],
			env,
		},
	);
	children.push(child);
	await new Promise<void>((resolveReady, reject) =>
	{
		child.stdout.once("data", () =>
		{
			resolveReady();
		});
		child.once("error", reject);
		child.once("exit", (code) =>
		{
			reject(new Error(`Decoy exited before it was ready (code ${String(code)})`));
		});
	});
	return child;
}

/** Whether the child is still running `withinMs` from now; waits on its exit event, so a reaped child is never counted. */
async function aliveAfter(child: ChildProcess, withinMs: number): Promise<boolean>
{
	if (child.exitCode !== null || child.signalCode !== null)
	{
		return false;
	}
	return new Promise((resolveAlive) =>
	{
		const timer = setTimeout(() =>
		{
			resolveAlive(true);
		}, withinMs);
		child.once("exit", () =>
		{
			clearTimeout(timer);
			resolveAlive(false);
		});
	});
}

const keepAlive = "console.log('ready'); setInterval(() => {}, 1_000_000)";

describe("scripts/server.sh test isolation", () =>
{
	it("the helper's environment never matches a real server's title or command line", async () =>
	{
		const patterns = decoyOnlyPgrep(join(run.runDir, "helper-pgrep"), []);
		const env = isolatedServerEnv(
			run,
			{
				port: await reservePort(),
			},
		);
		await runServerScript(
			"status",
			{
				env:
				{
					...env,
					PATH: `${join(run.runDir, "helper-pgrep")}:${process.env["PATH"] ?? ""}`,
				},
				timeoutMs: 20_000,
			},
		);
		const [pattern = ""] = readFileSync(patterns, "utf8").trim().split("\n");
		const home = process.env["HOME"] ?? "/Users/someone";

		expect(
			{
				title: env["SERVER_TITLE"] === DEFAULT_SERVER_TITLE,
				pattern,
				matches:
				{
					realTitle: grepMatches(pattern, `${DEFAULT_SERVER_TITLE} SHELL=/bin/zsh`),
					realTitleAlone: grepMatches(pattern, DEFAULT_SERVER_TITLE),
					otherProject: grepMatches(pattern, "node .output/server/index.mjs"),
					realSnapshot: grepMatches(
						pattern,
						`node ${home}/.cache/claude-code-plans/server-build/20260101T000000-1/.output/server/index.mjs`,
					),
					ownTitle: grepMatches(pattern, `${run.title} SHELL=/bin/zsh`),
				},
			},
		).toStrictEqual(
			{
				title: false,
				pattern: `^${run.title}( |$)|${run.entryMatch}`,
				matches:
				{
					realTitle: false,
					realTitleAlone: false,
					otherProject: false,
					realSnapshot: false,
					ownTitle: true,
				},
			},
		);
	});

	// The one test of the production defaults: no SERVER_TITLE, SERVER_ENTRY_MATCH or SERVER_MATCH. Its pgrep sees
	// only the decoys, so the defaults can't reach the real server even though they would match it.
	it("stop with the production defaults finds a renamed server and its own snapshots, not other projects' servers", async () =>
	{
		const cacheDir = join(run.runDir, "defaults-cache");
		const snapshotEntry = join(
			cacheDir,
			"claude-code-plans",
			"server-build",
			"20260101T000000-1",
			".output",
			"server",
			"index.mjs",
		);
		const titled = await spawnDecoy(
			[fixture, run.instance],
			{
				...process.env,
				PORT: await reservePort(),
				FAKE_SERVER_TITLE: DEFAULT_SERVER_TITLE,
			},
		);
		const snapshot = await spawnDecoy(["-e", keepAlive, snapshotEntry]);
		const otherProject = await spawnDecoy(["-e", keepAlive, ".output/server/index.mjs"]);
		const pgrepDir = join(run.runDir, "defaults-pgrep");
		const patterns = decoyOnlyPgrep(pgrepDir, [titled.pid ?? -1, snapshot.pid ?? -1, otherProject.pid ?? -1]);
		const {SERVER_TITLE: _title, SERVER_ENTRY_MATCH: _entry, SERVER_MATCH: _match, ...base} = process.env;

		const stopped = await runServerScript(
			"stop",
			{
				env:
				{
					...base,
					PATH: `${pgrepDir}:${process.env["PATH"] ?? ""}`,
					PORT: await reservePort(),
					PROJECT_DIR: run.runDir,
					XDG_CACHE_HOME: cacheDir,
					LOG_FILE: join(run.runDir, "defaults.log"),
				},
				timeoutMs: 30_000,
			},
		);

		const expectedPids = [String(titled.pid), String(snapshot.pid)].toSorted();
		expect(
			{
				stopped,
				pattern: readFileSync(patterns, "utf8").trim().split("\n")[0],
				alive:
				{
					titled: await aliveAfter(titled, 5000),
					snapshot: await aliveAfter(snapshot, 5000),
					otherProject: await aliveAfter(otherProject, 100),
				},
			},
		).toStrictEqual(
			{
				stopped: `Stopping server pid(s): ${expectedPids.join("\n")}\n`,
				pattern: `^${DEFAULT_SERVER_TITLE}( |$)|${escapeRegExp(join(cacheDir, "claude-code-plans", "server-build"))}/[^/]+/\\.output/server/index\\.mjs`,
				alive:
				{
					titled: false,
					snapshot: false,
					otherProject: true,
				},
			},
		);
	}, 60_000);
	// A port picked by listen(0) and released could be handed to any process before server.sh binds it, and one
	// test's stop then found another's server on it. Reserved ports sit below every ephemeral range and stay claimed,
	// under a lock file naming this process, until it exits.
	it("reservePort hands out held ports that no listen(0) is ever given", async () =>
	{
		const ports = [await reservePort(), await reservePort()];
		expect(
			ports.map((port) => (
			{
				belowEphemeral: Number(port) >= 20_000 && Number(port) < 30_000,
				lockOwner: readFileSync(join(tmpdir(), "ccb-test-port-reservations", port), "utf8"),
			})),
		).toStrictEqual([
			{
				belowEphemeral: true,
				lockOwner: `${String(process.pid)}\n`,
			},
			{
				belowEphemeral: true,
				lockOwner: `${String(process.pid)}\n`,
			},
		]);
		expect(ports[0]).not.toBe(ports[1]);

		// Node sets SO_REUSEADDR, so a plain listen(port) probe binds over a listener on one specific address (as
		// many dev servers use 127.0.0.1), and a reserved port could already have server.sh-visible listeners: on
		// 2026-12-20 start "stopped" six unrelated processes holding one. Every such listener makes a port unfree.
		const port = ports[0] ?? "";
		releasePort(port);
		const occupied: Record<string, boolean> = {};
		for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"])
		{
			const listener = createServer();
			await new Promise<void>((resolveListening) =>
			{
				listener.listen(
					{
						port: Number(port),
						host,
						ipv6Only: host === "::",
					},
					resolveListening,
				);
			});
			occupied[host] = !(await portIsFree(Number(port)));
			await new Promise((resolveClosed) =>
			{
				listener.close(resolveClosed);
			});
		}
		expect(
			{
				occupied,
				freeOnceClosed: await portIsFree(Number(port)),
			},
		).toStrictEqual(
			{
				occupied:
				{
					"127.0.0.1": true,
					"::1": true,
					"0.0.0.0": true,
					"::": true,
				},
				freeOnceClosed: true,
			},
		);
	}, 30_000);

	// vitest ends its workers without an exit event, so a lock released only on exit was never released at all.
	it("releasePort removes the port's lock, and a reservation sweeps old locks whose owner is dead", async () =>
	{
		const reservations = join(tmpdir(), "ccb-test-port-reservations");
		const port = await reservePort();
		releasePort(port);
		// A pid above every OS's maximum, so no process owns it; dated before the sweep's grace period.
		const stale = join(reservations, "19999");
		writeFileSync(stale, "99999999\n");
		utimesSync(stale, new Date(0), new Date(0));
		releasePort(await reservePort());
		expect(
			{
				released: existsSync(join(reservations, port)),
				stale: existsSync(stale),
			},
		).toStrictEqual(
			{
				released: false,
				stale: false,
			},
		);
	}, 30_000);

	// vitest's own timeout names only the test, so a phase still running at the deadline just under it fails naming
	// itself. A phase that is merely slower than its estimate, as on a loaded machine, passes and is flagged instead.
	it("PhaseTimer fails only a phase still running at its deadline, and lets I/O that arrived during a stall win", async () =>
	{
		const phases = new PhaseTimer(300);
		await phases.step("quick", 1000, () => "done");
		await phases.step("slow", 1, async () => delay(20));
		const failure = await phases
			.step(
				"stalled",
				50,
				async () => new Promise(() => {}),
				() => "stalled diagnostics",
			)
			.catch((error: unknown) => error);

		// The event loop stalls past the deadline after the step's data already reached its socket: when the loop
		// resumes the deadline timer and the data are both due, and the data must win.
		const server = createServer();
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const address = server.address();
		const accepted = once(server, "connection");
		const client = connect(typeof address === "object" && address !== null ? address.port : 0, "127.0.0.1");
		const [serverSide] = (await accepted) as [Socket];
		const stalledLoop = new PhaseTimer(20);
		try
		{
			const arrived = await stalledLoop.step("arrived during a stall", 10, async () =>
			{
				const data = once(client, "data");
				serverSide.write("ready");
				const until = Date.now() + 100;
				while (Date.now() < until)
				{
					// The whole process is descheduled, as under load.
				}
				return String((await data)[0]);
			});
			expect(
				{
					arrived,
					stalledLoop: stalledLoop.report().replaceAll(/\d+ms/g, "Nms"),
					failure: failure instanceof Error ? failure.message.replaceAll(/\d+ms/g, "Nms") : String(failure),
				},
			).toStrictEqual(
				{
					arrived: "ready",
					stalledLoop: "+Nms arrived during a stall: ok in Nms, over its Nms estimate",
					failure:
						"stalled did not finish before the Nms phase deadline\nstalled diagnostics\n--- phases ---\n+Nms quick: ok in Nms\n+Nms slow: ok in Nms, over its Nms estimate\n+Nms stalled: FAILED in Nms",
				},
			);
		}
		finally
		{
			client.destroy();
			serverSide.destroy();
			server.close();
		}
	});
});
