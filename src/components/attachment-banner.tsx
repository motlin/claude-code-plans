import React, {useMemo} from "react";
import {Link} from "@tanstack/react-router";
import
{
	AlertTriangle,
	Ban,
	Bot,
	Braces,
	Brain,
	Calendar,
	ChevronRight,
	CircleCheck,
	ClipboardList,
	FileText,
	Folder,
	FolderOpen,
	Hourglass,
	Key,
	Microscope,
	OctagonX,
	Paperclip,
	PawPrint,
	Pencil,
	Pin,
	Plug,
	Search,
	Users,
	Workflow,
	Wrench,
	Zap,
	type LucideIcon,
} from "lucide-react";
import {assertNever} from "../lib/assert-never";
import {willRetryPhrase} from "../lib/customize/session-mcp-rows";
import {parsePeerMessage, peerOriginOf} from "../lib/agent-message";
import {PeerMessageRow} from "./agent-message-row";
import type {z} from "zod";
import type {AttachmentPayload, GoalStatusAttachment, RenderedRoleSchema} from "../lib/schemas";
import {AttachmentPayloadSchema} from "../lib/runtime-schemas";
import {formatDuration} from "../lib/format-duration";
import {formatTokensShort} from "../lib/session-usage-stats";
import {formatTimestamp, formatRelativeTimestamp} from "../lib/timestamp-format";
import {DebugLink} from "./debug-link";
import {PlanLink} from "./plan-link";

/**
 * Renders a JSONL attachment record as a compact informational banner.
 * Each attachment sub-type gets a contextual icon and label.
 * Accepts JSON-serialized attachment to avoid TanStack serialization issues.
 */
export function AttachmentBanner({
	attachmentJson,
	sessionId,
	uuid,
	rendered,
	renderedInHumanTurn,
	renderedRole,
	absorbedMidTurn,
	sameAsDescriptions,
}: {
	attachmentJson: string;
	sessionId?: string | undefined;
	uuid?: string | undefined;
	/** The exact context text (usually a system-reminder) the attachment rendered. */
	rendered?: readonly string[] | undefined;
	renderedInHumanTurn?: readonly string[] | undefined;
	renderedRole?: RenderedRole | undefined;
	/** A queued_command the CLI absorbed into the running turn instead of starting a new one. */
	absorbedMidTurn?: boolean | undefined;
	/** Descriptions of deferred tools surfaced by `sameAs`, resolved from the earlier definition. */
	sameAsDescriptions?: Readonly<Record<string, string>> | undefined;
})
{
	const attachment = useMemo<AttachmentPayload | null>(() =>
	{
		const parsed = AttachmentPayloadSchema.safeParse(JSON.parse(attachmentJson));
		return parsed.success ? parsed.data : null;
	}, [attachmentJson]);

	if (!attachment) return null;

	const sections = [
		...attachmentDetailSections(attachment, sameAsDescriptions ?? {}),
		...renderedSections(rendered, renderedInHumanTurn, renderedRole),
	];
	const details = sections.length > 0 ? <DetailSections sections={sections} /> : undefined;

	return (
		<AttachmentContent
			attachment={attachment}
			sessionId={sessionId}
			uuid={uuid}
			details={details}
			absorbedMidTurn={absorbedMidTurn === true}
		/>
	);
}

type RenderedRole = z.infer<typeof RenderedRoleSchema>;

interface DetailSection
{
	label: string;
	body: React.ReactNode;
}

const RENDERED_ROLE_LABELS =
{
	system: "System reminder",
	user: "Injected into user turn",
} satisfies Record<RenderedRole, string>;

function renderedSections(
	rendered: readonly string[] | undefined,
	renderedInHumanTurn: readonly string[] | undefined,
	renderedRole: RenderedRole | undefined,
): DetailSection[]
{
	const sections: DetailSection[] = [];
	if (rendered && rendered.length > 0)
	{
		sections.push(
			{
				label: RENDERED_ROLE_LABELS[renderedRole ?? "system"],
				body: rendered.map((text, i) => <Pre key={i}>{text}</Pre>),
			},
		);
	}
	if (renderedInHumanTurn && renderedInHumanTurn.length > 0)
	{
		sections.push(
			{
				label: "Rendered in human turn",
				body: renderedInHumanTurn.map((text, i) => <Pre key={i}>{text}</Pre>),
			},
		);
	}
	return sections;
}

function linesSection(label: string, lines: (string | false | undefined)[]): DetailSection[]
{
	const present = lines.filter((line): line is string => typeof line === "string");
	return present.length > 0
		? [
				{
					label,
					body: <Pre>{present.join("\n")}</Pre>,
				},
			]
		: [];
}

/** Longest failed-server error a detail line shows before cutting to 199 characters and `…`. */
const MAX_MCP_ERROR_LENGTH = 200;

/** A failed MCP server as `name · errorCode: error (will retry …)`, each part only when present. */
function failedServerLine({
	name,
	errorCode,
	error,
	willRetry,
}: {
	name: string;
	errorCode?: string | undefined;
	error?: string | undefined;
	willRetry?: string | undefined;
}): string
{
	const code = errorCode === undefined ? "" : ` · ${errorCode}`;
	const message =
		error === undefined
			? ""
			: `: ${error.length > MAX_MCP_ERROR_LENGTH ? `${error.slice(0, MAX_MCP_ERROR_LENGTH - 1)}…` : error}`;
	const retry = willRetry === undefined ? "" : ` (will ${willRetryPhrase(willRetry)})`;
	return `${name}${code}${message}${retry}`;
}

function textSection(label: string, text: string | undefined): DetailSection[]
{
	return text
		? [
				{
					label,
					body: <Pre>{text}</Pre>,
				},
			]
		: [];
}

function yesNo(value: boolean | undefined): string | undefined
{
	return value === undefined ? undefined : value ? "yes" : "no";
}

function labeled(label: string, value: string | undefined): string | undefined
{
	return value === undefined ? undefined : `${label}: ${value}`;
}

/** Type-specific details for the context attachments injected into the model's turn. */
function attachmentDetailSections(
	attachment: AttachmentPayload,
	sameAsDescriptions: Readonly<Record<string, string>>,
): DetailSection[]
{
	if (attachment.type === "environment")
	{
		const snap = attachment.snapshot;
		return [
			...linesSection("Environment snapshot", [
				labeled("Working directory", snap?.workingDirectory),
				labeled("Worktree", yesNo(snap?.isWorktree)),
				labeled("Git repository", yesNo(snap?.isGitRepo)),
				labeled("Additional directories", snap?.additionalWorkingDirectories?.join(", ")),
				labeled("Platform", snap?.platform),
				labeled("Shell", snap?.shell),
				labeled("OS version", snap?.osVersion),
				labeled("Scratchpad", snap?.scratchpadDirectory),
			]),
			...linesSection(
				"Environment changes",
				(attachment.changes ?? []).map((change) =>
					[
						change.field,
						change.from !== undefined && `(was ${change.from})`,
						change.added?.length && `+${change.added.join(", +")}`,
						change.removed?.length && `-${change.removed.join(", -")}`,
					]
						.filter((part): part is string => typeof part === "string")
						.join(" "),
				),
			),
		];
	}
	if (attachment.type === "instructions")
	{
		const files = attachment.files ?? [];
		return [
			...textSection("Reason", attachment.reason),
			...(files.length > 0
				? [
						{
							label: "Instruction files",
							body: files.map((file) =>
							{
								const title = `${file.path}${file.type ? ` (${file.type})` : ""}`;
								return file.content ? (
									<details key={file.path} className="mt-1">
										<summary className="cursor-pointer font-mono text-[10px]">{title}</summary>
										<Pre>{file.content}</Pre>
									</details>
								) : (
									<div key={file.path} className="mt-1 font-mono text-[10px]">
										{title}
									</div>
								);
							}),
						},
					]
				: []),
			...linesSection("Removed", attachment.removed ?? []),
		];
	}
	if (attachment.type === "model")
	{
		const id = attachment.identity;
		return [
			...linesSection("Model identity", [
				labeled("Model ID", id?.modelId),
				labeled("Name", id?.marketingName ?? undefined),
				labeled("Knowledge cutoff", id?.knowledgeCutoff ?? undefined),
			]),
			...textSection("Model text", attachment.text),
		];
	}
	if (attachment.type === "prompt_snapshot")
	{
		const tools = attachment.tools ?? [];
		const leadingTools = attachment.leadingTools ?? [];
		const systemPrompt = attachment.systemPrompt ?? [];
		return [
			...(tools.length > 0
				? [
						{
							label: `Tools (${tools.length})`,
							body: <Pre>{tools.map((tool) => tool.name).join(", ")}</Pre>,
						},
					]
				: []),
			...(leadingTools.length > 0
				? [
						{
							label: `Leading tools (${leadingTools.length})`,
							body: <Pre>{leadingTools.join(", ")}</Pre>,
						},
					]
				: []),
			...(systemPrompt.length > 0
				? [
						{
							label: `System prompt (${systemPrompt.length} block${systemPrompt.length === 1 ? "" : "s"})`,
							body: systemPrompt.map((block, i) => <Pre key={i}>{block}</Pre>),
						},
					]
				: []),
			...textSection("Host prompt", attachment.hostPrompt),
		];
	}
	if (attachment.type === "agent_listing_delta")
	{
		const builtIn = attachment.builtInTypes ?? [];
		return [
			...linesSection(
				"Added agents",
				attachment.addedLines?.length ? attachment.addedLines : (attachment.addedTypes ?? []),
			),
			...linesSection("Removed agents", attachment.removedTypes ?? []),
			...(builtIn.length > 0
				? [
						{
							label: `Built-in agents (${builtIn.length})`,
							body: <Pre>{builtIn.join(", ")}</Pre>,
						},
					]
				: []),
		];
	}
	if (attachment.type === "hook_success")
	{
		return linesSection("Hook run", [
			labeled("Command", attachment.command),
			labeled("Exit code", attachment.exitCode?.toString()),
			labeled("Account-memory batch", yesNo(attachment.accountMemoryBatch)),
		]);
	}
	if (attachment.type === "fork_briefing") return textSection("Briefing", attachment.text);
	if (attachment.type === "critical_system_reminder") return textSection("Reminder", attachment.content);
	if (attachment.type === "auto_mode_rules") return textSection("Rules", attachment.text);
	if (attachment.type === "tool_offer_record") return linesSection("Offered tools", attachment.offered);
	if (attachment.type === "plugin_note") return textSection("Note", attachment.content.join("\n\n"));
	if (attachment.type === "session_context")
	{
		return [
			...linesSection("Session context", [labeled("User email", attachment.context?.userEmail)]),
			...textSection("Git status", attachment.context?.gitStatus),
		];
	}
	if (attachment.type === "deferred_tools_delta")
	{
		const surfaced = attachment.surfacedDefinitions ?? [];
		const readded = attachment.readdedNames ?? [];
		const runsAgain = attachment.runsAgainNames ?? [];
		const replaced = attachment.replacedNames ?? [];
		const removedByBlock = attachment.removedByBlock ?? [];
		const failed = attachment.failedMcpServers ?? [];
		const needsAuth = attachment.needsAuthMcpServers ?? [];
		return [
			...linesSection(
				`Surfaced tools (${surfaced.length})`,
				surfaced.map((tool) =>
				{
					const description =
						"definition" in tool ? tool.definition.description : sameAsDescriptions[tool.name];
					const summary = description?.split("\n")[0];
					return summary ? `${tool.name}: ${summary}` : tool.name;
				}),
			),
			// causeNeutral: the CLI told the model these were announced earlier, not that a server reconnected.
			...linesSection(
				`Available again${attachment.causeNeutral === true ? ", announced earlier" : ""} (${readded.length})`,
				readded,
			),
			...linesSection(`Can run again (${runsAgain.length})`, runsAgain),
			// Still present: the CLI swapped these tools' definitions mid-session.
			...linesSection(`Definitions replaced (${replaced.length})`, replaced),
			...linesSection(`Removed by block (${removedByBlock.length})`, removedByBlock),
			...linesSection(`Failed MCP servers (${failed.length})`, failed.map(failedServerLine)),
			...linesSection(`Needs sign-in (${needsAuth.length})`, needsAuth),
		];
	}
	if (attachment.type === "queued_command")
	{
		return linesSection("Queued command", [labeled("Run ID", attachment.runId)]);
	}
	if (attachment.type === "output_style")
	{
		return textSection("Turn reminder", attachment.turnReminder);
	}
	if (attachment.type === "output_style_instructions")
	{
		return textSection("Style prompt", attachment.style?.prompt);
	}
	if (attachment.type === "structured_output")
	{
		return textSection("Structured output", JSON.stringify(attachment.data, null, 2));
	}
	if (attachment.type === "session_cron_carry")
	{
		return linesSection(
			`Scheduled tasks (${attachment.tasks.length})`,
			attachment.tasks.map((task) => `${task.cron} (${task.recurring ? "recurring" : "once"}): ${task.prompt}`),
		);
	}
	return [];
}

function DetailSections({sections}: {sections: readonly DetailSection[]})
{
	return (
		<div className="flex flex-col gap-2">
			{sections.map((section, i) => (
				<section key={i} data-attachment-detail={section.label}>
					<div className="text-[10px] font-medium uppercase tracking-wide text-t6">{section.label}</div>
					<div data-detail-body="">{section.body}</div>
				</section>
			))}
		</div>
	);
}

function AttachmentContent({
	attachment,
	sessionId,
	uuid,
	details,
	absorbedMidTurn,
}: {
	attachment: AttachmentPayload;
	sessionId?: string | undefined;
	uuid?: string | undefined;
	details?: React.ReactNode;
	absorbedMidTurn: boolean;
})
{
	const shared =
	{
		sessionId,
		uuid,
		details,
	};
	switch (attachment.type)
	{
		// -- Hook results --
		case "hook_success":
			return (
				<Banner
					icon={<CircleCheck className="h-3.5 w-3.5" />}
					label={`Hook passed: ${attachment.hookName}`}
					{...shared}
				>
					{attachment.durationMs !== undefined && <span className="text-t6">{attachment.durationMs}ms</span>}
				</Banner>
			);
		case "hook_non_blocking_error":
			return (
				<Banner
					icon={<AlertTriangle className="h-3.5 w-3.5" />}
					label={`Hook error (non-blocking): ${attachment.hookName}`}
					{...shared}
				>
					{attachment.stderr && <Pre>{attachment.stderr}</Pre>}
				</Banner>
			);
		case "hook_cancelled":
			return (
				<Banner
					icon={<Ban className="h-3.5 w-3.5" />}
					label={`Hook cancelled: ${attachment.hookName}`}
					{...shared}
				/>
			);
		case "hook_additional_context":
		{
			const content = hookContextText(attachment.content);
			return (
				<Banner
					icon={<Paperclip className="h-3.5 w-3.5" />}
					label={`Hook context: ${attachment.hookName}`}
					{...shared}
				>
					{content.length > 0 && <Pre>{content}</Pre>}
				</Banner>
			);
		}
		case "hook_blocking_error":
		{
			const be = attachment.blockingError;
			const blockingMessage =
				be && typeof be["message"] === "string"
					? be["message"]
					: be && typeof be["reason"] === "string"
						? be["reason"]
						: undefined;
			return (
				<Banner
					icon={<OctagonX className="h-3.5 w-3.5" />}
					label={`Hook blocked: ${attachment.hookName}`}
					{...shared}
				>
					{blockingMessage && <span className="text-t6">{blockingMessage}</span>}
				</Banner>
			);
		}
		// Upstream draws a hook's message as a plain prose line, "PreToolUse:Bash says: …".
		case "hook_system_message":
			return (
				<p className="text-body text-primary whitespace-pre-wrap break-words">
					{typeof attachment.content === "string" && attachment.content.length > 0
						? `${attachment.hookName} says: ${attachment.content}`
						: `${attachment.hookName} says`}
				</p>
			);
		case "async_hook_response":
			return (
				<Banner
					icon={<CircleCheck className="h-3.5 w-3.5" />}
					label={`Async hook completed: ${attachment.hookName}`}
					{...shared}
				>
					{attachment.exitCode !== undefined && <span className="text-t6">exit {attachment.exitCode}</span>}
				</Banner>
			);

		// -- File context --
		case "file":
			return (
				<Banner
					icon={<FileText className="h-3.5 w-3.5" />}
					label={attachment.displayPath ?? attachment.filename}
					{...shared}
				/>
			);
		case "already_read_file":
			return (
				<Banner
					icon={<FileText className="h-3.5 w-3.5" />}
					label={`Already read: ${attachment.displayPath ?? attachment.filename}`}
					{...shared}
				/>
			);
		case "directory":
			return (
				<Banner
					icon={<Folder className="h-3.5 w-3.5" />}
					label={attachment.displayPath ?? attachment.path ?? "directory"}
					{...shared}
				/>
			);
		case "compact_file_reference":
			return (
				<Banner
					icon={<FileText className="h-3.5 w-3.5" />}
					label={attachment.displayPath ?? attachment.filename ?? "file reference"}
					{...shared}
				/>
			);
		case "read_truncation_notice":
			return (
				<Banner icon={<AlertTriangle className="h-3.5 w-3.5" />} label="Read output truncated" {...shared}>
					<Pre>{attachment.banner}</Pre>
				</Banner>
			);
		case "edited_text_file":
			return (
				<Banner icon={<Pencil className="h-3.5 w-3.5" />} label={`Edited: ${attachment.filename}`} {...shared}>
					{attachment.rereadEntry !== undefined && (
						<span className="text-t6">
							Re-read {formatTimestamp(new Date(attachment.rereadEntry.timestamp).toISOString())} ·{" "}
							{`${attachment.rereadEntry.contentLength.toLocaleString("en-US")} chars${attachment.rereadEntry.isPartialView === true ? " · partial view" : ""}`}
						</span>
					)}
				</Banner>
			);
		case "selected_lines_in_ide":
		{
			const filePart = attachment.displayPath ?? attachment.filename ?? "file";
			const linePart =
				attachment.lineStart === undefined
					? ""
					: `:${attachment.lineStart}${attachment.lineEnd === undefined ? "" : `-${attachment.lineEnd}`}`;
			return (
				<Banner
					icon={<Search className="h-3.5 w-3.5" />}
					label={`Selected in ${attachment.ideName ?? "IDE"}: ${filePart}${linePart}`}
					{...shared}
				/>
			);
		}
		case "opened_file_in_ide":
			return (
				<Banner
					icon={<FolderOpen className="h-3.5 w-3.5" />}
					label={`Opened in IDE: ${attachment.filename ?? "file"}`}
					{...shared}
				/>
			);

		// -- System info --
		case "date_change":
			return <Banner icon={<Calendar className="h-3.5 w-3.5" />} label={attachment.newDate} {...shared} />;
		case "command_permissions":
			return (
				<Banner
					icon={<Key className="h-3.5 w-3.5" />}
					label={`Permissions${attachment.model ? ` (${attachment.model})` : ""}`}
					{...shared}
				>
					{attachment.allowedTools && attachment.allowedTools.length > 0 && (
						<span className="text-t6">{attachment.allowedTools.length} tools allowed</span>
					)}
				</Banner>
			);
		case "companion_intro":
			return (
				<Banner
					icon={<PawPrint className="h-3.5 w-3.5" />}
					label={[attachment.name, attachment.species].filter(Boolean).join(" the ") || "Companion"}
					{...shared}
				/>
			);
		case "ultrathink_effort":
			return (
				<Banner
					icon={<Brain className="h-3.5 w-3.5" />}
					label={`Thinking effort: ${attachment.level ?? "unknown"}`}
					{...shared}
				/>
			);

		// -- Plan/mode transitions --
		case "plan_mode":
		{
			return (
				<Banner icon={<ClipboardList className="h-3.5 w-3.5" />} label="Plan mode" {...shared}>
					{attachment.planFilePath && <PlanLink planFilePath={attachment.planFilePath} />}
				</Banner>
			);
		}
		case "plan_mode_exit":
			return <Banner icon={<ClipboardList className="h-3.5 w-3.5" />} label="Exited plan mode" {...shared} />;
		case "plan_mode_reentry":
		{
			return (
				<Banner icon={<ClipboardList className="h-3.5 w-3.5" />} label="Re-entered plan mode" {...shared}>
					{attachment.planFilePath && <PlanLink planFilePath={attachment.planFilePath} />}
				</Banner>
			);
		}
		case "plan_file_reference":
		{
			return (
				<Banner icon={<ClipboardList className="h-3.5 w-3.5" />} label="Plan file" {...shared}>
					{attachment.planFilePath && <PlanLink planFilePath={attachment.planFilePath} />}
				</Banner>
			);
		}
		case "nested_memory":
			return (
				<Banner
					icon={<FileText className="h-3.5 w-3.5" />}
					label={`Memory: ${attachment.displayPath ?? attachment.path ?? "nested"}`}
					{...shared}
				/>
			);
		case "auto_mode":
			return (
				<Banner
					icon={<Bot className="h-3.5 w-3.5" />}
					label={`Auto mode${attachment.reminderType ? `: ${attachment.reminderType}` : ""}`}
					{...shared}
				/>
			);
		case "auto_mode_exit":
			return <Banner icon={<Bot className="h-3.5 w-3.5" />} label="Auto mode exited" {...shared} />;
		case "auto_mode_rules":
			return <Banner icon={<Bot className="h-3.5 w-3.5" />} label="Auto mode rules" {...shared} />;
		case "tool_offer_record":
			return (
				<Banner
					icon={<Wrench className="h-3.5 w-3.5" />}
					label={`Tools offered (${attachment.offered.length})`}
					{...shared}
				/>
			);
		case "plugin_note":
			return (
				<Banner
					icon={<Paperclip className="h-3.5 w-3.5" />}
					label={`Note from ${attachment.plugin}`}
					{...shared}
				/>
			);
		case "max_turns_reached":
			return (
				<Banner
					icon={<AlertTriangle className="h-3.5 w-3.5" />}
					label={`Max turns reached${attachment.maxTurns === undefined ? "" : ` (${attachment.turnCount ?? "?"}/${attachment.maxTurns})`}`}
					{...shared}
				/>
			);
		case "workflow_keyword_request":
			return <Banner icon={<Workflow className="h-3.5 w-3.5" />} label="Workflow keyword request" {...shared} />;
		case "team_context":
			return (
				<Banner
					icon={<Users className="h-3.5 w-3.5" />}
					label={`Team: ${attachment.agentName ?? attachment.agentId ?? "member"}${attachment.teamName ? ` (${attachment.teamName})` : ""}`}
					{...shared}
				>
					{attachment.taskListPath && (
						<Link
							to="/tasks"
							className="inline-flex items-center gap-1 text-upstream-accent hover:underline"
							title={attachment.taskListPath}
						>
							<ClipboardList className="h-3 w-3" />
							View tasks
						</Link>
					)}
					{attachment.teamConfigPath && (
						<span className="truncate font-mono text-[10px] text-t6" title="Team config path">
							{attachment.teamConfigPath}
						</span>
					)}
				</Banner>
			);

		// -- Tool/MCP ecosystem --
		case "deferred_tools_delta":
		{
			const parts: string[] = [];
			if (attachment.addedNames?.length) parts.push(`+${attachment.addedNames.length} tools`);
			if (attachment.removedNames?.length) parts.push(`-${attachment.removedNames.length} tools`);
			if (attachment.removedByBlock?.length) parts.push(`${attachment.removedByBlock.length} blocked`);
			if (attachment.pendingMcpServers?.length)
			{
				const n = attachment.pendingMcpServers.length;
				parts.push(`${n} MCP server${n === 1 ? "" : "s"} pending`);
			}
			if (attachment.failedMcpServers?.length)
			{
				const n = attachment.failedMcpServers.length;
				parts.push(`${n} MCP server${n === 1 ? "" : "s"} failed`);
			}
			if (attachment.needsAuthMcpServers?.length)
			{
				const n = attachment.needsAuthMcpServers.length;
				parts.push(n === 1 ? "1 MCP server needs sign-in" : `${n} MCP servers need sign-in`);
			}
			return (
				<Banner
					icon={<Wrench className="h-3.5 w-3.5" />}
					label={`Deferred tools: ${parts.join(", ") || "updated"}`}
					{...shared}
				/>
			);
		}
		case "agent_listing_delta":
		{
			const parts: string[] = [];
			if (attachment.addedTypes?.length) parts.push(`+${attachment.addedTypes.length} agents`);
			if (attachment.removedTypes?.length) parts.push(`-${attachment.removedTypes.length} agents`);
			return (
				<Banner
					icon={<Bot className="h-3.5 w-3.5" />}
					label={`Agents${attachment.isInitial ? " — initial" : ""}: ${parts.join(", ") || "updated"}`}
					{...shared}
				/>
			);
		}
		case "workflow_size_guideline_change":
			return (
				<Banner
					icon={<Workflow className="h-3.5 w-3.5" />}
					label={`Workflow size: ${attachment.size}`}
					{...shared}
				/>
			);
		case "mcp_instructions_delta":
		{
			const parts: string[] = [];
			if (attachment.addedNames?.length) parts.push(`+${attachment.addedNames.length}`);
			if (attachment.removedNames?.length) parts.push(`-${attachment.removedNames.length}`);
			return (
				<Banner
					icon={<Plug className="h-3.5 w-3.5" />}
					label={`MCP instructions: ${parts.join(", ") || "updated"}`}
					{...shared}
				/>
			);
		}
		case "skill_listing":
			return (
				<Banner
					icon={<Zap className="h-3.5 w-3.5" />}
					label={`Skills${attachment.skillCount === undefined ? "" : ` (${attachment.skillCount})`}${attachment.isInitial ? " — initial" : ""}`}
					{...shared}
				/>
			);
		case "dynamic_skill":
			return (
				<Banner
					icon={<Zap className="h-3.5 w-3.5" />}
					label={`Dynamic skills${attachment.skillNames?.length ? ` (${attachment.skillNames.length})` : ""}: ${attachment.displayPath ?? attachment.skillDir ?? "loaded"}`}
					{...shared}
				/>
			);
		case "invoked_skills":
			return (
				<Banner
					icon={<Zap className="h-3.5 w-3.5" />}
					label={`Invoked ${attachment.skills?.length ?? 0} skill${(attachment.skills?.length ?? 0) === 1 ? "" : "s"}`}
					{...shared}
				/>
			);

		// -- Reminders --
		case "task_reminder":
		case "todo_reminder":
		{
			const kind = attachment.type === "task_reminder" ? "Task" : "Todo";
			return (
				<Banner
					icon={<Pin className="h-3.5 w-3.5" />}
					label={`${kind} reminder${attachment.itemCount === undefined ? "" : ` (${attachment.itemCount} items)`}`}
					{...shared}
				/>
			);
		}
		case "total_tokens_reminder":
			return (
				<Banner icon={<Hourglass className="h-3.5 w-3.5" />} label="Token budget reminder" {...shared}>
					<Pre>{attachment.text}</Pre>
				</Banner>
			);
		case "token_usage":
			return (
				<Banner
					icon={<Hourglass className="h-3.5 w-3.5" />}
					label={`Token usage: ${attachment.used.toLocaleString("en-US")} / ${attachment.total.toLocaleString("en-US")} (${attachment.remaining.toLocaleString("en-US")} left)`}
					{...shared}
				/>
			);
		case "task_status":
		{
			const completed = attachment.status === "completed";
			return (
				<Banner
					icon={completed ? <CircleCheck className="h-3.5 w-3.5" /> : <Hourglass className="h-3.5 w-3.5" />}
					label={`Task ${attachment.status}${attachment.description ? `: ${attachment.description}` : ""}`}
					{...shared}
				>
					<span className="text-t6">#{attachment.taskId}</span>
					{attachment.workflow?.name && (
						<span className="text-t6" title={attachment.workflow.runId}>
							{`Workflow: ${attachment.workflow.name}`}
						</span>
					)}
				</Banner>
			);
		}

		// Verbose only: upstream draws no goal row, the rail's Goal card carries the state.
		case "goal_status":
		{
			if (attachment.sentinel === true)
			{
				return (
					<Banner
						icon={<CircleCheck className="h-3.5 w-3.5" />}
						label={`Goal ${attachment.met ? "cleared" : "set"}: ${attachment.condition}`}
						{...shared}
					/>
				);
			}
			const {Icon, label} = goalCheckHeading(attachment);
			return (
				<Banner icon={<Icon className="h-3.5 w-3.5" />} label={label} {...shared}>
					<span className="text-t6">Goal: {attachment.condition}</span>
					{attachment.reason && <span className="text-t6">Reason: {attachment.reason}</span>}
				</Banner>
			);
		}

		// -- Commands --
		case "queued_command":
		{
			const peerMessage =
				typeof attachment.prompt === "string"
					? parsePeerMessage(attachment.prompt, peerOriginOf(attachment.origin))
					: null;
			if (peerMessage !== null) return <PeerMessageRow message={peerMessage} sentAt={attachment.timestamp} />;
			const queuedRelative = formatRelativeTimestamp(attachment.timestamp);
			const queuedAbsolute = formatTimestamp(attachment.timestamp);
			return (
				<Banner
					icon={<Hourglass className="h-3.5 w-3.5" />}
					label={absorbedMidTurn ? "Sent mid-turn" : "Queued command"}
					{...shared}
				>
					{typeof attachment.prompt === "string" && attachment.prompt.length > 0 && (
						<span className="text-t6 truncate max-w-sm" title={attachment.prompt}>
							{attachment.prompt.length > 80 ? `${attachment.prompt.slice(0, 80)}...` : attachment.prompt}
						</span>
					)}
					{queuedRelative && (
						<span className="text-t6" title={queuedAbsolute ?? undefined}>
							{queuedRelative}
						</span>
					)}
				</Banner>
			);
		}

		// -- Diagnostics --
		case "diagnostics":
			return (
				<Banner
					icon={<Microscope className="h-3.5 w-3.5" />}
					label={`Diagnostics${attachment.isNew ? " (new)" : ""}`}
					{...shared}
				>
					{attachment.files && attachment.files.length > 0 && (
						<span className="text-t6">
							{attachment.files.length} file
							{attachment.files.length === 1 ? "" : "s"}
						</span>
					)}
				</Banner>
			);
		// -- Context injected into the model's turn --
		case "date":
			return (
				<Banner
					icon={<Calendar className="h-3.5 w-3.5" />}
					label={`${attachment.changed ? "Date changed" : "Date"}${attachment.date ? `: ${attachment.date}` : ""}`}
					{...shared}
				/>
			);
		case "environment":
			return (
				<Banner
					icon={<FolderOpen className="h-3.5 w-3.5" />}
					label={`Environment${attachment.snapshot?.workingDirectory ? `: ${attachment.snapshot.workingDirectory}` : attachment.changes?.length ? " update" : ""}`}
					{...shared}
				/>
			);
		case "instructions":
			return (
				<Banner
					icon={<FileText className="h-3.5 w-3.5" />}
					label={`Instructions${attachment.files ? ` (${attachment.files.length} file${attachment.files.length === 1 ? "" : "s"})` : ""}`}
					{...shared}
				/>
			);
		case "model":
		{
			const modelName = attachment.identity?.marketingName ?? attachment.identity?.modelId;
			return (
				<Banner
					icon={<Bot className="h-3.5 w-3.5" />}
					label={`Model${modelName ? `: ${modelName}` : ""}`}
					{...shared}
				/>
			);
		}
		case "output_style":
		case "output_style_instructions":
		{
			const style = typeof attachment.style === "string" ? attachment.style : attachment.style?.name;
			return (
				<Banner
					icon={<Pencil className="h-3.5 w-3.5" />}
					label={`Output style${style ? `: ${style}` : ""}`}
					{...shared}
				/>
			);
		}
		case "session_context":
		case "credential_org":
		case "remote_session_change":
		case "fork_briefing":
			return (
				<Banner
					icon={<Paperclip className="h-3.5 w-3.5" />}
					label={CONTEXT_ATTACHMENT_LABELS[attachment.type]}
					{...shared}
				/>
			);
		case "prompt_snapshot":
		case "deferred_tools_record":
			return (
				<Banner
					icon={<Wrench className="h-3.5 w-3.5" />}
					label={
						attachment.type === "prompt_snapshot"
							? `Prompt snapshot${attachment.tools ? ` (${attachment.tools.length} tools)` : ""}`
							: `Deferred tools${attachment.entries ? ` (${attachment.entries.length})` : ""}`
					}
					{...shared}
				/>
			);
		case "bash_output_audience_note":
		case "batching_reminder_sent":
		case "silent_turn_reminder":
		case "critical_system_reminder":
			return (
				<Banner
					icon={<Pin className="h-3.5 w-3.5" />}
					label={CONTEXT_ATTACHMENT_LABELS[attachment.type]}
					{...shared}
				/>
			);
		case "hook_permission_decision":
			return (
				<Banner
					icon={<Key className="h-3.5 w-3.5" />}
					label={`Permission hook${attachment.decision ? `: ${attachment.decision}` : ""}`}
					{...shared}
				/>
			);
		case "skill_mention":
			return (
				<Banner
					icon={<Wrench className="h-3.5 w-3.5" />}
					label={`Skill mentioned${attachment.skillName ? `: ${attachment.skillName}` : ""}`}
					{...shared}
				/>
			);
		case "inlined_image_paths":
			return (
				<Banner
					icon={<Paperclip className="h-3.5 w-3.5" />}
					label={`Inlined ${attachment.paths.length} image${attachment.paths.length === 1 ? "" : "s"}`}
					{...shared}
				/>
			);
		case "session_cron_carry":
		{
			// The CLI rewrites the carry record when carried tasks end, so a record with no tasks left
			// reports the ended ids instead of a zero carry count.
			const endedCount = attachment.ended?.length ?? 0;
			const [verb, count] =
				attachment.tasks.length === 0 && endedCount > 0
					? ["Ended", endedCount]
					: ["Carried over", attachment.tasks.length];
			return (
				<Banner
					icon={<Hourglass className="h-3.5 w-3.5" />}
					label={`${verb} ${count} scheduled task${count === 1 ? "" : "s"}`}
					{...shared}
				/>
			);
		}
		case "thinking_drop":
		case "thinking_stripped":
			return (
				<Banner
					icon={<Brain className="h-3.5 w-3.5" />}
					label={
						attachment.type === "thinking_drop"
							? `Thinking dropped${attachment.newlyDropped?.blockCount === undefined ? "" : ` (${attachment.newlyDropped.blockCount} blocks)`}`
							: "Thinking stripped"
					}
					{...shared}
				/>
			);
		case "structured_output":
			return <Banner icon={<Braces className="h-3.5 w-3.5" />} label="Structured output" {...shared} />;
		default:
			return assertNever(attachment);
	}
}

/** A goal check's icon and title, in the CLI's wording (2.1.353). */
function goalCheckHeading(check: GoalStatusAttachment):
{
	Icon: LucideIcon;
	label: string;
}
{
	if (check.failed === true)
		return {
			Icon: OctagonX,
			label: `Goal couldn't be achieved${goalRunTotals(check)}`,
		};
	if (check.met)
		return {
			Icon: CircleCheck,
			label: `Goal achieved${goalRunTotals(check)}`,
		};
	return {
		Icon: Hourglass,
		label: "Goal not yet met… continuing",
	};
}

/** The run's totals as " (1.0s · 3 turns · 42 tokens)", or "" when the check recorded none. */
function goalRunTotals({durationMs, iterations, tokens}: GoalStatusAttachment): string
{
	const totals: string[] = [];
	if (durationMs !== undefined) totals.push(formatDuration(durationMs));
	if (iterations !== undefined) totals.push(`${iterations} ${iterations === 1 ? "turn" : "turns"}`);
	if (tokens !== undefined) totals.push(`${formatTokensShort(tokens)} tokens`);
	return totals.length === 0 ? "" : ` (${totals.join(" · ")})`;
}

const CONTEXT_ATTACHMENT_LABELS =
{
	session_context: "Session context",
	credential_org: "Credential organization",
	remote_session_change: "Remote session attribution",
	fork_briefing: "Fork briefing",
	bash_output_audience_note: "Bash output audience note",
	batching_reminder_sent: "Batching reminder",
	silent_turn_reminder: "Silent turn reminder",
	critical_system_reminder: "Critical system reminder",
} satisfies Partial<Record<AttachmentPayload["type"], string>>;

/**
 * `pill` is the bordered, icon-led card upstream claude.ai/code reserves for
 * rows that expand into a body. `status` is its inline status line: no icon,
 * no background, no border, footnote type in the muted `t6` ink.
 */
export type BannerVariant = "pill" | "status";

export function Banner({
	icon,
	label,
	children,
	sessionId,
	uuid,
	variant = "pill",
	details,
}: {
	icon?: React.ReactNode;
	label?: string;
	children?: React.ReactNode;
	sessionId?: string | undefined;
	uuid?: string | undefined;
	variant?: BannerVariant;
	/** Expandable body; when present the pill becomes a disclosure. */
	details?: React.ReactNode | undefined;
})
{
	if (variant === "status")
	{
		return (
			<div className="flex items-center gap-1.5 min-w-0 text-footnote text-t6 select-none">
				{label && <span className="truncate min-w-0">{label}</span>}
				{children}
				{sessionId && <DebugLink sessionId={sessionId} uuid={uuid} className="ml-auto" />}
			</div>
		);
	}
	if (details !== undefined)
	{
		return (
			<details className="group text-xs text-t6 bg-surface-1 rounded-md border border-subtle">
				<summary className="flex flex-wrap items-center gap-2 py-1.5 px-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
					<ChevronRight className="h-3 w-3 shrink-0 transition-transform motion-reduce:transition-none group-open:rotate-90" />
					{icon && <span className="shrink-0">{icon}</span>}
					{label && <span>{label}</span>}
					{children}
					{sessionId && <DebugLink sessionId={sessionId} uuid={uuid} className="ml-auto" />}
				</summary>
				<div className="px-3 pb-2">{details}</div>
			</details>
		);
	}
	return (
		<div className="flex flex-wrap items-center gap-2 py-1.5 px-3 text-xs text-t6 bg-surface-1 rounded-md border border-subtle">
			{icon && <span className="shrink-0">{icon}</span>}
			{label && <span>{label}</span>}
			{children}
			{sessionId && <DebugLink sessionId={sessionId} uuid={uuid} className="ml-auto" />}
		</div>
	);
}

function hookContextText(content: string | readonly unknown[] | undefined): string
{
	if (content === undefined) return "";
	if (typeof content === "string") return content;
	return content.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join("\n");
}

export function Pre({children}: {children: React.ReactNode})
{
	return (
		<pre className="w-full mt-1 text-[10px] leading-tight text-t6 bg-surface-0 rounded px-2 py-1 whitespace-pre-wrap break-all">
			{children}
		</pre>
	);
}
