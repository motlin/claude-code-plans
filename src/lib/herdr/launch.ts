import {homedir} from "node:os";
import {z} from "zod";
import {buildClaudeArgv, validateClaudeLaunchArgs} from "../claude-launch-command";
import {terminalWritesEnabled} from "../config";
import {isDirectory} from "../is-directory";
import {loginShell} from "../login-shell";
import {rejectCrossSite} from "../same-origin-guard";
import {getActiveSessionEntries} from "../active-session-store";
import {herdrRequest, type HerdrResult} from "./client";
import {qualifyHerdrId} from "./herdr-id";
import type {HerdrRequester} from "./panes";
import {chooseHerdrLaunchServer, knownHerdrServers, type HerdrServer} from "./servers";
import {HerdrLayoutAppliedResultSchema} from "./schema";

/**
 * Runs its arguments as one command, then becomes the login shell the user is
 * left at when claude exits. The trap keeps a Ctrl+C that kills the command
 * from ending this shell, and the tab, with it.
 */
const RUN_THEN_SHELL = 'trap : INT; "$@"; exec "$0" -l';

export const HerdrLaunchRequestSchema = z
	.object(
		{
			/** Absent for launches tied to no project, which start in the home directory. */
			cwd: z.string().startsWith("/").optional(),
			prompt: z
				.string()
				.refine((prompt) => prompt.trim() !== "")
				.optional(),
			args: z
				.array(z.string())
				.superRefine((args, context) =>
				{
					const error = validateClaudeLaunchArgs(args);
					if (error !== null)
						context.addIssue(
							{
								code: "custom",
								message: error,
							},
						);
				})
				.optional(),
		},
	)
	.strict();

type HerdrLaunchRequest = z.infer<typeof HerdrLaunchRequestSchema>;

/** A validated launch, with the directory resolved. */
export type LaunchClaudeRequest = HerdrLaunchRequest &
{
	cwd: string;
};

export interface HerdrLaunchResult
{
	tabId: string;
	paneId: string;
	sessionId: string | null;
}

export interface HerdrLaunchDependencies
{
	rejectRequest: (request: Request) => Response | null;
	writesEnabled: () => boolean;
	request: HerdrRequester;
	/** Names the launch in its herdr request id. */
	createLaunchId: () => string;
	/** The new session's id, a UUID as `claude --session-id` requires. */
	createSessionId: () => string;
	/** The shell the new pane starts in and returns to. */
	shell: () => string;
	homeDir: () => string;
	isDirectory: (path: string) => Promise<boolean>;
	/** The herdr server the new tab opens on (see `chooseHerdrLaunchServer`). */
	launchServer: () => HerdrServer;
	/** Opens the new pane running `claude`; a herdr tab when absent. */
	launchClaude?: (
		launch: LaunchClaudeRequest,
		dependencies: HerdrLaunchDependencies,
	) => Promise<HerdrResult<HerdrLaunchResult>>;
}

export const defaultHerdrLaunchDependencies: HerdrLaunchDependencies =
{
	rejectRequest: rejectCrossSite,
	writesEnabled: terminalWritesEnabled,
	request: herdrRequest,
	createLaunchId: () => crypto.randomUUID().replaceAll("-", "").slice(0, 12),
	createSessionId: () => crypto.randomUUID(),
	shell: loginShell,
	homeDir: homedir,
	isDirectory,
	launchServer: () => chooseHerdrLaunchServer(getActiveSessionEntries(), knownHerdrServers()),
};

function failure(code: string, message: string): HerdrResult<never>
{
	return {
		ok: false,
		code,
		message,
	};
}

/**
 * The session a launch runs in, and the flags that make claude use it: a plain
 * `--resume` keeps the resumed id, and the CLI refuses `--session-id` beside it.
 */
function launchSession(
	args: readonly string[],
	createSessionId: () => string,
):
{
	sessionId: string;
	args: string[];
}
{
	const resumeIndex = args.indexOf("--resume");
	const resumed = resumeIndex === -1 || args.includes("--fork-session") ? undefined : args[resumeIndex + 1];
	if (resumed !== undefined)
		return {
			sessionId: resumed,
			args: [...args],
		};
	const sessionId = createSessionId();
	return {
		sessionId,
		args: [...args, "--session-id", sessionId],
	};
}

/**
 * Start `claude` as the command of a new herdr tab, so nothing waits for a
 * shell to be ready to type into. The login shell runs it, for the user's PATH,
 * and gets it as separate arguments that it never parses.
 */
async function launchClaudeInHerdr(
	{cwd, prompt, args = []}: LaunchClaudeRequest,
	{request, createLaunchId, createSessionId, shell, launchServer}: HerdrLaunchDependencies,
): Promise<HerdrResult<HerdrLaunchResult>>
{
	const session = launchSession(args, createSessionId);
	const command = buildClaudeArgv(
		{
			args: session.args,
			...(prompt === undefined
				? {}
				:
					{
						prompt,
					}),
		},
	);
	const shellPath = shell();
	const server = launchServer();
	const response = await request(
		{
			id: `ccp:launch:${createLaunchId()}:layout.apply`,
			method: "layout.apply",
			// Without a tab_id herdr opens a new tab and leaves the existing ones alone.
			params:
			{
				focus: false,
				root:
				{
					type: "pane",
					cwd,
					command: [shellPath, "-lic", RUN_THEN_SHELL, shellPath, ...command],
				},
			},
		},
		undefined,
		server.socketPath,
	);
	if (!response.ok) return response;
	const applied = HerdrLayoutAppliedResultSchema.safeParse(response.value);
	if (!applied.success) return failure("bad-response", "herdr returned an invalid layout.apply result");
	// The ids come back raw from their server; qualifying them routes every later request there too.
	const {tab_id: tabId, root} = applied.data.layout;
	return {
		ok: true,
		value:
		{
			tabId: qualifyHerdrId(tabId, server.session),
			paneId: qualifyHerdrId(root.pane_id, server.session),
			sessionId: session.sessionId,
		},
	};
}

/** The answer to every launch whose folder does not exist. */
export function folderNotFoundResponse(cwd: string): Response
{
	return Response.json(
		{
			error: `Folder does not exist: ${cwd}`,
			code: "folder-not-found",
		},
		{
			status: 400,
		},
	);
}

export async function handleHerdrLaunch(
	request: Request,
	dependencies: HerdrLaunchDependencies = defaultHerdrLaunchDependencies,
): Promise<Response>
{
	const rejection = dependencies.rejectRequest(request);
	if (rejection) return rejection;

	if (!dependencies.writesEnabled())
	{
		return Response.json(
			{
				error: "herdr writes are disabled",
			},
			{
				status: 403,
			},
		);
	}

	const json: unknown = await request.json();
	const parsed = HerdrLaunchRequestSchema.safeParse(json);
	if (!parsed.success)
	{
		return Response.json(
			{
				error: z.prettifyError(parsed.error),
			},
			{
				status: 400,
			},
		);
	}

	const cwd = parsed.data.cwd ?? dependencies.homeDir();
	// Checked here because herdr opens the home folder in place of a missing one.
	if (!(await dependencies.isDirectory(cwd)))
	{
		return folderNotFoundResponse(cwd);
	}

	const launchClaude = dependencies.launchClaude ?? launchClaudeInHerdr;
	const result = await launchClaude(
		{
			...parsed.data,
			cwd,
		},
		dependencies,
	);
	if (!result.ok)
	{
		return Response.json(
			{
				error: result.message,
				code: result.code,
			},
			{
				status: 502,
			},
		);
	}

	return Response.json(
		{
			ok: true,
			...result.value,
		},
	);
}
