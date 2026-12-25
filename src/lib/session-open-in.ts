import type {QueryClient} from "@tanstack/react-query";
import {getCachedCanonicalSessionRouteId} from "./api/session-identity";
import {buildClaudeCopyCommand} from "./claude-launch-command";
import {writeClipboardText} from "./clipboard";
import {copyLink, type Toast} from "./copy-link";
import type {SessionPrLink} from "./sessions";

/** The local stand-in for upstream's `claude --teleport <id>`: resume from the session's directory. */
export function sessionResumeCommand(sessionId: string, cwd: string): string
{
	return buildClaudeCopyCommand(
		{
			cwd,
			args: ["-r", sessionId],
		},
	);
}

export function vscodeFolderUrl(cwd: string): string
{
	return `vscode://file${cwd.split("/").map(encodeURIComponent).join("/")}`;
}

export function claudeAiSessionUrl(bridgeSessionId: string): string
{
	const sessionId = bridgeSessionId.replace(/^cse_/, "session_");
	return `https://claude.ai/code/${encodeURIComponent(sessionId)}`;
}

/** Open PR (menu `g`, ⌥⌘G): the `pr-link` URL in a new tab. */
export function openPullRequest(prUrl: string): void
{
	window.open(prUrl, "_blank", "noopener,noreferrer");
}

/** `https://github.com/owner/repo` from the session's `pr-link`, the one remote URL the index knows. */
export function repositoryUrl(pr: SessionPrLink | undefined): string | null
{
	if (pr === undefined) return null;
	try
	{
		return `${new URL(pr.url).origin}/${pr.repository}`;
	}
	catch
	{
		return null;
	}
}

export function sessionUrl(sessionId: string): string
{
	return `${window.location.origin}/session/${encodeURIComponent(sessionId)}`;
}

export async function copySessionLink(sessionId: string, toast: Toast, queryClient: QueryClient): Promise<void>
{
	await copyLink(sessionUrl(getCachedCanonicalSessionRouteId(queryClient, sessionId)), toast);
}

export async function copySessionResumeCommand(sessionId: string, cwd: string, toast: Toast): Promise<void>
{
	const copied = await writeClipboardText(sessionResumeCommand(sessionId, cwd));
	toast(
		copied
			?
				{
					kind: "success",
					message: "Command copied. Paste it in a terminal to open this session.",
				}
			:
				{
					kind: "error",
					message: "Couldn’t copy the command. Try again.",
				},
	);
}
