import {PersistentAllowKindSchema, PersistentAllowSaveSchema} from "./permission-suggestions";
import {z} from "zod";
import {AutoArchiveHoldSchema} from "./auto-archive-hold";
import {SleepInterruptionSchema} from "./sleep-interruption";
import {SessionSummaryStateSchema} from "./api/sessions";
import type
{
	HookBackgroundTaskPayload,
	HookSessionCronPayload,
	MemorySummaryPayload,
	NotificationEntryPayload,
	PendingApprovalPayload,
	PlanSummaryPayload,
	ServerBuildPayload,
	SessionSummaryPayload,
	SessionTranscriptTailsPayload,
	SessionsChangedPayload,
} from "./hook-events";
import type {LiveSubagentNode} from "./live-subagent-store";
import {JsonValueSchema} from "./json-value-schema";
import {PermissionAskEntrySchema} from "./permission-ask";
import {PrStatusSchema} from "./pr-status";
import {RemoteControlStateSchema, SessionBucketSchema} from "./session-state";

/*
 * Client-side validators for the SSE domain-event payloads the server builds from the
 * `hook-events` interfaces, so the browser narrows parsed JSON instead of asserting it.
 * Strict, for the tests; runtime code parses with `runtime-domain-event-payload-schemas.ts`.
 */

export const SessionSummaryPayloadSchema = z
	.strictObject(
		{
			id: z.string(),
			title: z.string(),
			titleIsStandIn: z.literal(true).exactOptional(),
			summary: z.string().optional(),
			aiTitle: z.string().exactOptional(),
			lastUserMessage: z.string().exactOptional(),
			recap: z.string().exactOptional(),
			mtime: z.string(),
			created: z.string(),
			project: z.string(),
			projectName: z.string(),
			messageCount: z.number(),
			gitBranch: z.string().optional(),
			pr: z
				.strictObject(
					{
						number: z.number(),
						url: z.string(),
						repository: z.string(),
					},
				)
				.exactOptional(),
			prStatus: PrStatusSchema.exactOptional(),
			forkedFromSessionId: z.string().exactOptional(),
			forkedFromMessageUuid: z.string().exactOptional(),
			detachedFromParentAt: z.string().exactOptional(),
			archived: z.boolean(),
			remoteControl: z.literal(true).exactOptional(),
			remoteControlState: RemoteControlStateSchema.exactOptional(),
			terminalHost: z.string().exactOptional(),
			autoArchiveHold: AutoArchiveHoldSchema.exactOptional(),
			sleepInterruption: SleepInterruptionSchema.exactOptional(),
			state: SessionSummaryStateSchema,
			awaitingPermission: z.literal(true).exactOptional(),
			dialogOpenAt: z.number().exactOptional(),
			pendingPermissionAsks: z.array(PermissionAskEntrySchema).exactOptional(),
			processStartedAt: z.number().exactOptional(),
			bucket: SessionBucketSchema,
			unseenError: z.literal(true).exactOptional(),
			erroredAt: z.string().exactOptional(),
			failedAt: z.string().exactOptional(),
			liveAgentCount: z.number(),
			unseen: z.boolean(),
			blockedSince: z.string().nullable(),
		},
	)
	// JSON drops the interface's explicitly-undefined `summary` and `gitBranch`; restore the keys.
	.transform(({summary, gitBranch, ...rest}): SessionSummaryPayload => (
	{
		...rest,
		summary,
		gitBranch,
	}));

export const SessionsChangedPayloadSchema: z.ZodType<SessionsChangedPayload> = z.strictObject(
	{
		added: z.array(SessionSummaryPayloadSchema),
		updated: z.array(SessionSummaryPayloadSchema),
		removed: z.array(
			z.strictObject(
				{
					sessionId: z.string(),
					projectDir: z.string(),
				},
			),
		),
	},
);

/** The tools whose unanswered call leaves a session waiting on the user (src/lib/pending-approvals.ts). */
export const PendingApprovalToolNameSchema = z.enum(["ExitPlanMode", "AskUserQuestion"]);

export const PendingApprovalPayloadSchema: z.ZodType<PendingApprovalPayload> = z.strictObject(
	{
		sessionId: z.string(),
		projectId: z.string(),
		projectName: z.string(),
		toolName: PendingApprovalToolNameSchema,
		toolUseId: z.string(),
		blockedSince: z.string(),
		planFilename: z.string().nullable(),
		questionPreview: z.string().nullable(),
		questionOptions: z.array(z.string()),
	},
);

export const PlanSummaryPayloadSchema: z.ZodType<PlanSummaryPayload> = z.strictObject(
	{
		filename: z.string(),
		title: z.string(),
		mtime: z.string(),
	},
);

export const MemorySummaryPayloadSchema: z.ZodType<MemorySummaryPayload> = z.strictObject(
	{
		filename: z.string(),
		title: z.string(),
		mtime: z.string(),
		project: z.string(),
		projectName: z.string(),
	},
);

export const NotificationEntryPayloadSchema: z.ZodType<NotificationEntryPayload> = z
	.strictObject(
		{
			id: z.string(),
			sessionId: z.string(),
			projectId: z.string(),
			projectName: z.string(),
			message: z.string(),
			title: z.string().optional(),
			notificationType: z.string(),
			persistentAllow: PersistentAllowKindSchema.optional(),
			persistentAllowSaves: z.array(PersistentAllowSaveSchema).optional(),
			createdAt: z.number(),
			createdAtIso: z.string(),
		},
	)
	// JSON drops the interface's explicitly-undefined `title`; restore the key.
	.transform(({title, ...rest}) => (
	{
		...rest,
		title,
	}));

export const LiveSubagentNodeSchema: z.ZodType<LiveSubagentNode> = z.strictObject(
	{
		agentId: z.string(),
		sessionId: z.string(),
		parentAgentId: z.string().nullable(),
		agentType: z.string(),
		description: z.string(),
		startedAt: z.string(),
		endedAt: z.string().nullable(),
	},
);

export const HookBackgroundTaskPayloadSchema: z.ZodType<HookBackgroundTaskPayload> = z.strictObject(
	{
		id: z.string(),
		type: z.string(),
		status: z.string(),
		description: z.string(),
		command: z.string().exactOptional(),
		agentType: z.string().exactOptional(),
		server: z.string().exactOptional(),
		tool: z.string().exactOptional(),
		name: z.string().exactOptional(),
	},
);

export const HookSessionCronPayloadSchema: z.ZodType<HookSessionCronPayload> = z.strictObject(
	{
		id: z.string(),
		schedule: z.string(),
		recurring: z.boolean(),
		prompt: z.string(),
	},
);

/**
 * An MCP elicitation a session waits on, kept from its `Elicitation` hook until
 * the matching `ElicitationResult` or the turn ends. `mode` is "form" when the
 * hook omitted it (the MCP default); `requestedSchema` is the server's JSON Schema.
 */
export const PendingElicitationSchema = z.strictObject(
	{
		elicitationId: z.string().optional(),
		serverName: z.string(),
		message: z.string(),
		mode: z.enum(["form", "url"]),
		url: z.string().optional(),
		requestedSchema: JsonValueSchema.optional(),
		receivedAt: z.number(),
	},
);
export type PendingElicitation = z.infer<typeof PendingElicitationSchema>;

/** Payload broadcast when a session's pending elicitations change; the full list, oldest first. */
export const SessionElicitationChangedPayloadSchema = z.strictObject(
	{
		sessionId: z.string(),
		pendingElicitations: z.array(PendingElicitationSchema),
	},
);
export type SessionElicitationChangedPayload = z.infer<typeof SessionElicitationChangedPayloadSchema>;

export const SessionTranscriptTailsPayloadSchema: z.ZodType<SessionTranscriptTailsPayload> = z.strictObject(
	{
		tails: z.array(
			z.strictObject(
				{
					sessionId: z.string(),
					byteOffset: z.int().nonnegative(),
				},
			),
		),
	},
);

export const ServerBuildPayloadSchema: z.ZodType<ServerBuildPayload> = z.strictObject(
	{
		buildSha: z.string(),
	},
);
