// fallow-ignore-file duplicate-export -- each twin keeps its strict original's name so a call site swaps only the import path
/**
 * Lenient twins (see `toLenient`) of the strict schemas in `domain-event-payload-schemas.ts`. The browser parses
 * live events with these, so a key the server added after the page loaded never drops the event;
 * `tests/domain-event-payload-schemas.test.ts` holds the strict originals to what the server sends, and
 * `tests/runtime-schema-usage.test.ts` fails when runtime code parses with a strict one.
 */
import {toLenient} from "./lenient-schema";
import
{
	HookBackgroundTaskPayloadSchema as StrictHookBackgroundTaskPayloadSchema,
	HookSessionCronPayloadSchema as StrictHookSessionCronPayloadSchema,
	LiveSubagentNodeSchema as StrictLiveSubagentNodeSchema,
	MemorySummaryPayloadSchema as StrictMemorySummaryPayloadSchema,
	NotificationEntryPayloadSchema as StrictNotificationEntryPayloadSchema,
	PendingApprovalPayloadSchema as StrictPendingApprovalPayloadSchema,
	PlanSummaryPayloadSchema as StrictPlanSummaryPayloadSchema,
	ServerBuildPayloadSchema as StrictServerBuildPayloadSchema,
	SessionSummaryPayloadSchema as StrictSessionSummaryPayloadSchema,
	SessionTranscriptTailsPayloadSchema as StrictSessionTranscriptTailsPayloadSchema,
	SessionsChangedPayloadSchema as StrictSessionsChangedPayloadSchema,
} from "./domain-event-payload-schemas";

export const HookBackgroundTaskPayloadSchema = /* @__PURE__ */ toLenient(StrictHookBackgroundTaskPayloadSchema);
export const HookSessionCronPayloadSchema = /* @__PURE__ */ toLenient(StrictHookSessionCronPayloadSchema);
export const LiveSubagentNodeSchema = /* @__PURE__ */ toLenient(StrictLiveSubagentNodeSchema);
export const MemorySummaryPayloadSchema = /* @__PURE__ */ toLenient(StrictMemorySummaryPayloadSchema);
export const NotificationEntryPayloadSchema = /* @__PURE__ */ toLenient(StrictNotificationEntryPayloadSchema);
export const PendingApprovalPayloadSchema = /* @__PURE__ */ toLenient(StrictPendingApprovalPayloadSchema);
export const PlanSummaryPayloadSchema = /* @__PURE__ */ toLenient(StrictPlanSummaryPayloadSchema);
export const ServerBuildPayloadSchema = /* @__PURE__ */ toLenient(StrictServerBuildPayloadSchema);
export const SessionSummaryPayloadSchema = /* @__PURE__ */ toLenient(StrictSessionSummaryPayloadSchema);
export const SessionTranscriptTailsPayloadSchema = /* @__PURE__ */ toLenient(StrictSessionTranscriptTailsPayloadSchema);
export const SessionsChangedPayloadSchema = /* @__PURE__ */ toLenient(StrictSessionsChangedPayloadSchema);
