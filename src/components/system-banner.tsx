import {Clock, Laptop, ShieldAlert, SquareTerminal, Webhook} from "lucide-react";
import {assertNever} from "../lib/assert-never";
import {Banner, Pre} from "./attachment-banner";
import {ModelSwitchedCardForLine} from "./refusal-fallback-card";
import {CollapsibleSection} from "./tool-renderers/shared";
import {formatTokenCount} from "../lib/composer-state";
import {compactBoundaryLabel, localCommandOutput} from "./system-banner-text";
import type {SystemLine} from "./system-banner-text";

export type CompactMetadata = SystemLine["compactMetadata"];

function formatMs(ms: number): string
{
	if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)}m`;
	if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
	return `${Math.round(ms)}ms`;
}

/** Headline for the error union (string, or a record with formatted/message). */
/** "N organization(s)" the session used before compaction, qualified by whether that covers it from its start. */
function organizationsSummary(meta: NonNullable<CompactMetadata>): string | undefined
{
	const orgs = meta.preCompactOrganizations;
	if (orgs === undefined || orgs.length === 0) return undefined;
	const count = `${orgs.length} organization${orgs.length === 1 ? "" : "s"}`;
	if (meta.preCompactOrganizationsCoverStart === undefined) return count;
	return meta.preCompactOrganizationsCoverStart ? `${count} since start` : `${count} (not since start)`;
}

function errorHeadline(error: SystemLine["error"]): string | undefined
{
	if (typeof error === "string") return error;
	if (error && typeof error === "object")
	{
		const formatted = error["formatted"];
		if (typeof formatted === "string") return formatted;
		const message = error["message"];
		if (typeof message === "string") return message;
	}
	return undefined;
}

function jsonText(value: unknown): string
{
	return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/**
 * Renders a system JSONL record (compact_boundary, stop_hook_summary,
 * api_error, turn_duration, scheduled_task_fire, local_command, bridge_status,
 * model_refusal_no_fallback) as a compact informational banner, mirroring
 * the visual language of AttachmentBanner; model_refusal_fallback draws
 * upstream's model-switched card.
 */
export function SystemBanner({line, sessionId}: {line: SystemLine; sessionId?: string | undefined})
{
	switch (line.subtype)
	{
		case "compact_boundary":
		{
			const meta = line.compactMetadata;
			const preserved = meta?.preservedMessages;
			const segment = meta?.preservedSegment;
			const organizations = meta && organizationsSummary(meta);
			return (
				<Banner variant="status" label={compactBoundaryLabel(meta)} sessionId={sessionId} uuid={line.uuid}>
					{meta && (
						<span className="truncate min-w-0">
							{meta.trigger === "auto" ? "auto" : "manual"}
							{" · "}
							{formatTokenCount(meta.preTokens)}
							{meta.postTokens !== undefined && ` → ${formatTokenCount(meta.postTokens)} tokens`}
							{meta.durationMs !== undefined && ` · ${formatMs(meta.durationMs)}`}
							{preserved &&
								` · ${preserved.uuids.length}/${preserved.allUuids.length} messages preserved`}
							{organizations !== undefined && ` · ${organizations}`}
						</span>
					)}
					{segment && (
						<span className="font-mono truncate min-w-0">
							head {segment.headUuid.slice(0, 8)} · anchor {segment.anchorUuid.slice(0, 8)} · tail{" "}
							{segment.tailUuid.slice(0, 8)}
						</span>
					)}
				</Banner>
			);
		}
		case "stop_hook_summary":
		{
			const errorCount = line.hookErrors?.length ?? 0;
			const failedIndexes = new Set(line.failedHookErrorIndexes);
			const failedCount = line.hookErrors?.filter((_err, i) => failedIndexes.has(i)).length ?? 0;
			const contextCount = line.hookAdditionalContext?.length ?? 0;
			return (
				<Banner
					icon={<Webhook className="h-3.5 w-3.5" />}
					label={`${line.hookCount ?? 0} stop hooks ran`}
					sessionId={sessionId}
					uuid={line.uuid}
				>
					{errorCount > 0 && (
						<span className="text-danger-000">
							{errorCount} error{errorCount === 1 ? "" : "s"}
						</span>
					)}
					{failedCount > 0 && (
						<span className="text-danger-000">
							{failedCount} from failed hook{failedCount === 1 ? "" : "s"}
						</span>
					)}
					{line.preventedContinuation === true && (
						<span className="text-danger-000">blocked continuation</span>
					)}
					{contextCount > 0 && (
						<span className="text-t6">
							{contextCount} context item{contextCount === 1 ? "" : "s"}
						</span>
					)}
					{(errorCount > 0 || (line.hookInfos?.length ?? 0) > 0) && (
						<div className="basis-full">
							<CollapsibleSection label="Details">
								{line.hookErrors?.map((err, i) => (
									<div key={`err-${i}`}>
										{failedIndexes.has(i) && (
											<span className="text-footnote text-danger-000">Hook failed</span>
										)}
										<Pre>{jsonText(err)}</Pre>
									</div>
								))}
								{line.hookInfos?.map((info, i) => (
									<Pre key={`info-${i}`}>{jsonText(info)}</Pre>
								))}
							</CollapsibleSection>
						</div>
					)}
				</Banner>
			);
		}
		case "api_error":
			return (
				<Banner
					variant="status"
					label={errorHeadline(line.error) ?? "API error"}
					sessionId={sessionId}
					uuid={line.uuid}
				>
					{line.retryAttempt !== undefined && line.maxRetries !== undefined && (
						<span className="shrink-0">
							retry {line.retryAttempt}/{line.maxRetries}
						</span>
					)}
					{line.retryInMs !== undefined && <span className="shrink-0">in {formatMs(line.retryInMs)}</span>}
				</Banner>
			);
		case "turn_duration":
			return (
				<Banner
					variant="status"
					label={line.durationMs === undefined ? "Turn finished" : `Turn took ${formatMs(line.durationMs)}`}
					sessionId={sessionId}
					uuid={line.uuid}
				>
					{line.pendingBackgroundAgentCount !== undefined && line.pendingBackgroundAgentCount > 0 && (
						<span className="shrink-0">
							{line.pendingBackgroundAgentCount} background agent
							{line.pendingBackgroundAgentCount === 1 ? "" : "s"} pending
						</span>
					)}
				</Banner>
			);
		case "scheduled_task_fire":
		{
			const streak = line.noOpStreak ?? 0;
			return (
				<Banner
					icon={<Clock className="h-3.5 w-3.5" />}
					label={line.content ?? "Scheduled task fired"}
					sessionId={sessionId}
					uuid={line.uuid}
				>
					{line.cron !== undefined && (
						<span
							className="font-mono"
							{...(line.taskId === undefined
								? {}
								:
									{
										title: `task ${line.taskId}`,
									})}
						>
							{line.cron}
						</span>
					)}
					{line.taskKind !== undefined && <span>{line.taskKind}</span>}
					{streak > 0 && (
						<span>
							{streak} quiet fire{streak === 1 ? "" : "s"}
						</span>
					)}
					{line.prompt !== undefined && (
						<span className="basis-full line-clamp-2 min-w-0 text-t5" title={line.prompt}>
							{line.prompt}
						</span>
					)}
				</Banner>
			);
		}
		case "local_command":
		{
			const run = line.commandRun;
			const commandText =
				run === undefined ? "Local command" : `/${run.command}${run.args ? ` ${run.args}` : ""}`;
			const output = localCommandOutput(line.content);
			return (
				<Banner icon={<SquareTerminal className="h-3.5 w-3.5" />} sessionId={sessionId} uuid={line.uuid}>
					<span className="font-mono">{commandText}</span>
					{output !== "" && <Pre>{output}</Pre>}
				</Banner>
			);
		}
		case "bridge_status":
			return (
				<Banner
					icon={<Laptop className="h-3.5 w-3.5" />}
					label={line.url === undefined ? (line.content ?? "Remote Control") : "Remote Control connected"}
					sessionId={sessionId}
					uuid={line.uuid}
				>
					{line.url !== undefined && (
						<a
							href={line.url}
							target="_blank"
							rel="noopener noreferrer"
							className="text-upstream-accent hover:underline"
							title={line.url}
						>
							Open in claude.ai
						</a>
					)}
				</Banner>
			);
		case "model_refusal_no_fallback":
			// The API refused the turn and no fallback model retried it.
			return (
				<Banner
					icon={<ShieldAlert className="h-3.5 w-3.5" />}
					label="Request refused"
					sessionId={sessionId}
					uuid={line.uuid}
				>
					{line.apiRefusalCategory !== undefined && (
						<span className="font-mono text-danger-000">{line.apiRefusalCategory}</span>
					)}
					{line.originalModel !== undefined && (
						<span
							className="font-mono"
							{...(line.requestId === undefined
								? {}
								:
									{
										title: line.requestId,
									})}
						>
							{line.originalModel}
						</span>
					)}
					{line.apiRefusalExplanation !== undefined && (
						<span className="basis-full min-w-0 text-t5">{line.apiRefusalExplanation}</span>
					)}
				</Banner>
			);
		case "model_refusal_fallback":
			return (
				<ModelSwitchedCardForLine
					record={
					{
						uuid: line.uuid ?? `record-${line.lineIndex}`,
						originalModel: line.originalModel ?? "",
						fallbackModel: line.fallbackModel ?? "",
						apiRefusalCategory: line.apiRefusalCategory ?? null,
						apiRefusalExplanation: line.apiRefusalExplanation ?? null,
					}}
				/>
			);
		default:
			return assertNever(line.subtype);
	}
}
