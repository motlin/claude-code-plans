import {describe, expect, it} from "vite-plus/test";
import {HookEventEnvelope, ToolUseUnion} from "../src/lib/hook-events";
import {McpServerDetailResponse, McpServerListResponse, SkillListResponse} from "../src/lib/api/customize";
import {FileRefStatusSchema} from "../src/lib/api/file-refs";
import {PluginFileSchema, PluginListResponse} from "../src/lib/api/plugins";
import
{
	UnifiedSearchDateSchema,
	UnifiedSearchKindSchema,
	UnifiedSearchResponse,
	UnifiedSearchTypeSchema,
} from "../src/lib/api/search";
import {UnifiedSearchParamsSchema} from "../src/lib/api/search-params";
import {SessionSummaryStateSchema} from "../src/lib/api/sessions";
import
{
	RemoteControlStateSchema,
	PullRequestStateSchema,
	SessionBucketReasonSchema,
	SessionBucketSchema,
	SessionStateKindSchema,
} from "../src/lib/session-state";
import {SourceFileResponse} from "../src/lib/api/source";
import
{
	ArtifactActionSchema,
	ArtifactAccessLevelSchema,
	ArtifactAutoOpenSchema,
	ArtifactDbOpSchema,
	ArtifactIntentSchema,
	ArtifactListScopeSchema,
	ArtifactLiveSubscriptionSchema,
	ArtifactToolResultSchema,
	ArtifactUserScopeSchema,
} from "../src/lib/artifact-schemas";
import {AutoArchiveHoldSchema} from "../src/lib/auto-archive-hold";
import {SleepResumeStateSchema} from "../src/lib/sleep-resume";
import {ChangedFileKindSchema} from "../src/lib/changed-file-kind";
import {CodeThemeDarkSchema, CodeThemeLightSchema} from "../src/lib/code-themes";
import {InterfaceFontSchema, ResponseFontSchema} from "../src/lib/appearance";
import {GroupColorSchema, GroupIconSchema} from "../src/lib/group-appearance";
import {EffortLevelSchema, LaunchPermissionModeSchema, LiveOptionChangeSchema} from "../src/lib/launch-options";
import
{
	JobChildKindSchema,
	JobFanKindSchema,
	JobNameSourceSchema,
	JobStateFileSchema,
	JobStateSchema,
	JobTempoSchema,
	JobTimelineEntrySchema,
} from "../src/lib/jobs";
import {NavSectionSchema} from "../src/lib/nav-sections";
import {PaletteFilterSchema, PaletteTypeSchema} from "../src/lib/palette-tokens";
import {PaneLayoutStateSchema} from "../src/lib/pane-layout";
import {PinDropOutcomeSchema} from "../src/lib/pinned-sessions";
import {ContextAttachmentKindSchema} from "../src/lib/context-attach";
import {PendingApprovalToolNameSchema} from "../src/lib/domain-event-payload-schemas";
import {GhPrStateSchema} from "../src/lib/gh-pr-lookup";
import {GhCheckRunConclusionSchema, GhCheckRunStatusSchema, GhStatusContextStateSchema} from "../src/lib/pr-details";
import
{
	GhPrMergeableSchema,
	GhPrMergeStateStatusSchema,
	GhPrReviewDecisionSchema,
	GhPrStatusCacheStateSchema,
	GhStatusSchema,
	PrCheckBucketSchema,
} from "../src/lib/pr-status";
import {RecentsHistorySchema} from "../src/lib/recents-history";
import
{
	RoutineKindSchema,
	RoutineScheduleFilterSchema,
	RoutineSortSchema,
	RoutineStatusFilterSchema,
	RoutineStatusSchema,
} from "../src/lib/routines";
import
{
	notificationTypePresentation,
	notificationTypePresentations,
	schemaChoiceRegistry,
} from "../src/lib/schema-choices";
import {SessionListPrefsSchema} from "../src/lib/session-groups";
import {SidebarSectionSchema} from "../src/lib/sidebar-sections";
import {SessionMenuItemIdSchema} from "../src/lib/session-menu-items";
import
{
	CustomizeDetailTabSchema,
	CustomizeSectionSchema,
	CustomizeViewSchema,
	SettingsTabSchema,
} from "../src/lib/settings-hash";
import
{
	AttachmentPayloadSchema,
	ClassifierArtifactAttestationSchema,
	ClassifierArtifactPublishEnvSchema,
	ClassifierArtifactShareModeSchema,
	ClassifierArtifactShareRoleSchema,
	ClaudeSettingsSchema,
	ContentBlockSchema,
	ContextMirrorFileSchema,
	FileEditToolUseResultSchema,
	GitOperationSchema,
	JsonlRecordSchema,
	McpConfigSchema,
	PluginCatalogCacheSchema,
	PluginCatalogSourceKindSchema,
	PluginInstallScopeSchema,
	RowSourceSchema,
	SessionRegistryFileSchema,
	SessionsIndexSchema,
	TaskFileSchema,
	TaskStatusSchema,
	UserRecordSchema,
} from "../src/lib/schemas";
import
{
	ExitWorktreeActionSchema,
	RemoteTriggerActionSchema,
	ReportFindingsOutcomeSchema,
	ReportFindingsVerdictSchema,
	SendMessageRecipientKindSchema,
	StringifiedBooleanSchema,
	WebSearchModeSchema,
} from "../src/lib/tool-input-schemas";
import {RenderedLineSchema} from "../src/lib/transcript";
import {TerminalAppearanceSchema} from "../src/lib/terminal-theme";
import {TerminalHostSettingSchema} from "../src/lib/terminal-host-setting";
import {TranscriptModeSchema} from "../src/lib/transcript-mode";
import {WorkflowProgressEntrySchema} from "../src/lib/workflow-progress";
import {WorkflowJournalEventSchema, WorkflowLaunchResultSchema, WorkflowRunFileSchema} from "../src/lib/workflow-runs";

/**
 * Walks the Zod schema trees rooted below and records every "choice" node —
 * z.enum values and union variant tags (explicit discriminatedUnion, or plain
 * unions whose arms all share a single literal field, like HookEventEnvelope).
 * Each discovered node must have an entry in `schemaChoiceRegistry` whose key
 * set exactly matches the schema's values. A new enum value, a new union
 * variant, or an entirely new enum anywhere in these trees turns this test red
 * until the registry (and any designated exhaustive handler) is updated.
 */

// Specific schemas are listed before their containers so shared subtrees get
// claimed under their own exported names (the walker visits each node once).
const ROOTS: ReadonlyArray<readonly [string, unknown]> = [
	["TaskStatusSchema", TaskStatusSchema],
	["WorkflowProgressEntrySchema", WorkflowProgressEntrySchema],
	["WorkflowRunFileSchema", WorkflowRunFileSchema],
	["WorkflowJournalEventSchema", WorkflowJournalEventSchema],
	["WorkflowLaunchResultSchema", WorkflowLaunchResultSchema],
	["UnifiedSearchTypeSchema", UnifiedSearchTypeSchema],
	["UnifiedSearchDateSchema", UnifiedSearchDateSchema],
	["UnifiedSearchKindSchema", UnifiedSearchKindSchema],
	["FileRefStatusSchema", FileRefStatusSchema],
	["PaletteTypeSchema", PaletteTypeSchema],
	["PaletteFilterSchema", PaletteFilterSchema],
	["SessionSummaryStateSchema", SessionSummaryStateSchema],
	["RemoteControlStateSchema", RemoteControlStateSchema],
	["SessionBucketSchema", SessionBucketSchema],
	["SessionBucketReasonSchema", SessionBucketReasonSchema],
	["SessionStateKindSchema", SessionStateKindSchema],
	["PullRequestStateSchema", PullRequestStateSchema],
	["GhPrStateSchema", GhPrStateSchema],
	["GhPrMergeableSchema", GhPrMergeableSchema],
	["GhPrMergeStateStatusSchema", GhPrMergeStateStatusSchema],
	["GhPrStatusCacheStateSchema", GhPrStatusCacheStateSchema],
	["GhPrReviewDecisionSchema", GhPrReviewDecisionSchema],
	["GhStatusSchema", GhStatusSchema],
	["GhCheckRunStatusSchema", GhCheckRunStatusSchema],
	["GhCheckRunConclusionSchema", GhCheckRunConclusionSchema],
	["GhStatusContextStateSchema", GhStatusContextStateSchema],
	["PrCheckBucketSchema", PrCheckBucketSchema],
	["SessionListPrefsSchema", SessionListPrefsSchema],
	["SidebarSectionSchema", SidebarSectionSchema],
	["GroupIconSchema", GroupIconSchema],
	["GroupColorSchema", GroupColorSchema],
	["ArtifactAccessLevelSchema", ArtifactAccessLevelSchema],
	["ArtifactUserScopeSchema", ArtifactUserScopeSchema],
	["ClassifierArtifactAttestationSchema", ClassifierArtifactAttestationSchema],
	["ClassifierArtifactPublishEnvSchema", ClassifierArtifactPublishEnvSchema],
	["ClassifierArtifactShareModeSchema", ClassifierArtifactShareModeSchema],
	["ClassifierArtifactShareRoleSchema", ClassifierArtifactShareRoleSchema],
	["RowSourceSchema", RowSourceSchema],
	["ContentBlockSchema", ContentBlockSchema],
	["AttachmentPayloadSchema", AttachmentPayloadSchema],
	["UserRecordSchema", UserRecordSchema],
	["JsonlRecordSchema", JsonlRecordSchema],
	["FileEditToolUseResultSchema", FileEditToolUseResultSchema],
	["GitOperationSchema", GitOperationSchema],
	["TaskFileSchema", TaskFileSchema],
	["SessionRegistryFileSchema", SessionRegistryFileSchema],
	["ContextMirrorFileSchema", ContextMirrorFileSchema],
	["SessionsIndexSchema", SessionsIndexSchema],
	["ClaudeSettingsSchema", ClaudeSettingsSchema],
	["McpConfigSchema", McpConfigSchema],
	["PluginCatalogSourceKindSchema", PluginCatalogSourceKindSchema],
	["PluginCatalogCacheSchema", PluginCatalogCacheSchema],
	["PluginInstallScopeSchema", PluginInstallScopeSchema],
	["RenderedLineSchema", RenderedLineSchema],
	["ArtifactActionSchema", ArtifactActionSchema],
	["ArtifactIntentSchema", ArtifactIntentSchema],
	["ArtifactListScopeSchema", ArtifactListScopeSchema],
	["ArtifactAutoOpenSchema", ArtifactAutoOpenSchema],
	["ArtifactDbOpSchema", ArtifactDbOpSchema],
	["ArtifactLiveSubscriptionSchema", ArtifactLiveSubscriptionSchema],
	["ArtifactToolResultSchema", ArtifactToolResultSchema],
	["ReportFindingsVerdictSchema", ReportFindingsVerdictSchema],
	["ReportFindingsOutcomeSchema", ReportFindingsOutcomeSchema],
	["RemoteTriggerActionSchema", RemoteTriggerActionSchema],
	["ExitWorktreeActionSchema", ExitWorktreeActionSchema],
	["StringifiedBooleanSchema", StringifiedBooleanSchema],
	["SendMessageRecipientKindSchema", SendMessageRecipientKindSchema],
	["WebSearchModeSchema", WebSearchModeSchema],
	["ToolUseUnion", ToolUseUnion],
	["HookEventEnvelope", HookEventEnvelope],
	["SourceFileResponse", SourceFileResponse],
	["PluginFileSchema", PluginFileSchema],
	["PluginListResponse", PluginListResponse],
	["SkillListResponse", SkillListResponse],
	["McpServerListResponse", McpServerListResponse],
	["McpServerDetailResponse", McpServerDetailResponse],
	["PaneLayoutStateSchema", PaneLayoutStateSchema],
	["SettingsTabSchema", SettingsTabSchema],
	["CustomizeSectionSchema", CustomizeSectionSchema],
	["CustomizeViewSchema", CustomizeViewSchema],
	["CustomizeDetailTabSchema", CustomizeDetailTabSchema],
	["CodeThemeLightSchema", CodeThemeLightSchema],
	["CodeThemeDarkSchema", CodeThemeDarkSchema],
	["TerminalAppearanceSchema", TerminalAppearanceSchema],
	["InterfaceFontSchema", InterfaceFontSchema],
	["ResponseFontSchema", ResponseFontSchema],
	["TerminalHostSettingSchema", TerminalHostSettingSchema],
	["NavSectionSchema", NavSectionSchema],
	["RoutineKindSchema", RoutineKindSchema],
	["RoutineStatusSchema", RoutineStatusSchema],
	["RoutineScheduleFilterSchema", RoutineScheduleFilterSchema],
	["RoutineStatusFilterSchema", RoutineStatusFilterSchema],
	["RoutineSortSchema", RoutineSortSchema],
	["JobStateSchema", JobStateSchema],
	["JobTempoSchema", JobTempoSchema],
	["JobNameSourceSchema", JobNameSourceSchema],
	["JobChildKindSchema", JobChildKindSchema],
	["JobFanKindSchema", JobFanKindSchema],
	["JobStateFileSchema", JobStateFileSchema],
	["JobTimelineEntrySchema", JobTimelineEntrySchema],
	["SessionMenuItemIdSchema", SessionMenuItemIdSchema],
	["ChangedFileKindSchema", ChangedFileKindSchema],
	["RecentsHistorySchema", RecentsHistorySchema],
	["TranscriptModeSchema", TranscriptModeSchema],
	["LaunchPermissionModeSchema", LaunchPermissionModeSchema],
	["EffortLevelSchema", EffortLevelSchema],
	["LiveOptionChangeSchema", LiveOptionChangeSchema],
	["PinDropOutcomeSchema", PinDropOutcomeSchema],
	["AutoArchiveHoldSchema", AutoArchiveHoldSchema],
	["SleepResumeStateSchema", SleepResumeStateSchema],
	["ContextAttachmentKindSchema", ContextAttachmentKindSchema],
	["PendingApprovalToolNameSchema", PendingApprovalToolNameSchema],
	["UnifiedSearchParamsSchema", UnifiedSearchParamsSchema],
	["UnifiedSearchResponse", UnifiedSearchResponse],
];

interface DefLike
{
	type: string;
	innerType?: unknown;
	discriminator?: unknown;
	values?: unknown[];
	checks?: Array<
	{
		_zod?:
		{
			def?:
			{
				format?: string;
				prefix?: string;
			};
		};
	}>;
	element?: unknown;
	valueType?: unknown;
	getter?: () => unknown;
	items?: unknown[];
	left?: unknown;
	right?: unknown;
}

function defOf(schema: unknown): DefLike
{
	return (
		schema as
		{
			def: DefLike;
		}
	).def;
}

function shapeOf(schema: unknown): Record<string, unknown>
{
	return (
		schema as
		{
			shape: Record<string, unknown>;
		}
	).shape;
}

function optionsOf(schema: unknown): unknown[]
{
	return (
		schema as
		{
			options: unknown[];
		}
	).options;
}

/** Strips optional/nullable/default wrappers. */
function unwrap(schema: unknown): unknown
{
	let current = schema;
	let def = defOf(current);
	while (def.innerType !== undefined)
	{
		current = def.innerType;
		def = defOf(current);
	}
	return current;
}

/** Flattens nested unions into their object arms (unwrapping wrappers). */
function flattenUnionArms(schema: unknown): unknown[]
{
	const arms: unknown[] = [];
	for (const option of optionsOf(schema))
	{
		const inner = unwrap(option);
		if (defOf(inner).type === "union")
		{
			arms.push(...flattenUnionArms(inner));
		}
		else
		{
			arms.push(inner);
		}
	}
	return arms;
}

/** Literal or enum values of a variant's discriminator field. */
function tagsOfVariant(variant: unknown, discriminator: string): string[]
{
	const field = unwrap(shapeOf(variant)[discriminator]);
	const def = defOf(field);
	if (def.type === "literal")
	{
		return (def.values ?? []).map(String);
	}
	if (def.type === "enum")
	{
		return optionsOf(field).map(String);
	}
	const startsWith = def.checks?.find((check) => check._zod?.def?.format === "starts_with")?._zod?.def?.prefix;
	if (def.type === "string" && startsWith !== undefined)
	{
		return [`${startsWith}*`];
	}
	throw new Error(`Discriminator "${discriminator}" is neither literal nor enum`);
}

/**
 * For a plain union: if every flattened arm is an object sharing a common
 * literal-typed field, that field acts as a de-facto discriminator (e.g.
 * HookEventEnvelope's hook_event_name). When several fields qualify, the one
 * with the most distinct values across arms wins — inside a PreToolUse union
 * every arm has hook_event_name="PreToolUse", so tool_name is the real
 * discriminator. Returns undefined when no common literal field exists.
 */
function defactoDiscriminator(schema: unknown): string | undefined
{
	const arms = flattenUnionArms(schema);
	if (arms.length === 0 || arms.some((arm) => defOf(arm).type !== "object"))
	{
		return undefined;
	}
	let candidates: string[] | undefined;
	for (const arm of arms)
	{
		const literalKeys = Object.entries(shapeOf(arm))
			.filter(([, field]) =>
			{
				const def = defOf(unwrap(field));
				return def.type === "literal" || def.checks?.some((check) => check._zod?.def?.format === "starts_with");
			})
			.map(([key]) => key);
		candidates = candidates === undefined ? literalKeys : candidates.filter((key) => literalKeys.includes(key));
	}
	const distinctValues = (key: string): number => new Set(arms.flatMap((arm) => tagsOfVariant(arm, key))).size;
	return candidates?.toSorted().toSorted((a, b) => distinctValues(b) - distinctValues(a))[0];
}

function collectChoices(): Map<string, string[]>
{
	const found = new Map<string, string[]>();
	const visited = new Set<unknown>();

	function record(path: string, values: string[]): void
	{
		found.set(path, [...new Set(values)].toSorted());
	}

	function walkUnion(schema: unknown, path: string, discriminator: string): void
	{
		const tags: string[] = [];
		for (const option of optionsOf(schema))
		{
			const inner = unwrap(option);
			const innerDef = defOf(inner);
			const optionTags =
				innerDef.type === "union"
					? flattenUnionArms(inner).flatMap((arm) => tagsOfVariant(arm, discriminator))
					: tagsOfVariant(inner, discriminator);
			tags.push(...optionTags);
			walk(inner, `${path}.<${[...new Set(optionTags)].toSorted().join("|")}>`);
		}
		record(path, tags);
	}

	function walk(schema: unknown, path: string): void
	{
		if (visited.has(schema)) return;
		visited.add(schema);
		const def = defOf(schema);
		switch (def.type)
		{
			case "enum":
				record(path, optionsOf(schema).map(String));
				return;
			case "union":
			{
				const discriminator =
					typeof def.discriminator === "string" ? def.discriminator : defactoDiscriminator(schema);
				if (discriminator === undefined)
				{
					for (const [index, option] of optionsOf(schema).entries())
					{
						walk(option, `${path}|${index}`);
					}
				}
				else
				{
					walkUnion(schema, path, discriminator);
				}
				return;
			}
			case "object":
				for (const [key, field] of Object.entries(shapeOf(schema)))
				{
					walk(field, `${path}.${key}`);
				}
				return;
			case "optional":
			case "nullable":
			case "default":
				walk(def.innerType, path);
				return;
			case "array":
				walk(def.element, `${path}[]`);
				return;
			case "record":
				walk(def.valueType, `${path}{}`);
				return;
			case "lazy":
				walk(def.getter?.(), path);
				return;
			case "tuple":
				for (const [index, item] of (def.items ?? []).entries())
				{
					walk(item, `${path}.${index}`);
				}
				return;
			case "intersection":
				walk(def.left, path);
				walk(def.right, path);
				return;
			default:
				// Scalars, literals, pipes — no enumerable choices beneath.
				return;
		}
	}

	for (const [name, schema] of ROOTS)
	{
		walk(schema, name);
	}
	return found;
}

describe("schema choice registry", () =>
{
	const found = collectChoices();

	it("discovers choice nodes in the schema trees", () =>
	{
		expect(found.size).toBeGreaterThan(0);
	});

	it("registers every choice node found in the schemas", () =>
	{
		const problems: string[] = [];
		const sortedEntries = [...found.entries()].toSorted(([a], [b]) => a.localeCompare(b));
		for (const [path, values] of sortedEntries)
		{
			const entry = schemaChoiceRegistry[path];
			if (entry === undefined)
			{
				problems.push(`UNREGISTERED ${path}: [${values.join(", ")}]`);
				continue;
			}
			const registered = Object.keys(entry).toSorted();
			if (JSON.stringify(registered) !== JSON.stringify(values))
			{
				problems.push(
					`MISMATCH ${path}: schema has [${values.join(", ")}] but registry has [${registered.join(", ")}]`,
				);
			}
		}
		expect(problems).toEqual([]);
	});

	it("has no stale registry entries for removed choice nodes", () =>
	{
		const stale = Object.keys(schemaChoiceRegistry).filter((path) => !found.has(path));
		expect(stale, `Registry paths no longer found in any schema: ${stale.join(", ")}`).toEqual([]);
	});
});

describe("notification type presentations", () =>
{
	it("classifies every notification_type the CLI 2.1.307 emits, plus the local ones", () =>
	{
		expect(notificationTypePresentations).toStrictEqual(
			{
				permission_prompt: "permission",
				idle_prompt: "needs_input",
				auth_success: "info",
				elicitation_dialog: "elicitation",
				agent_needs_input: "needs_input",
				agent_completed: "completed",
				elicitation_url_dialog: "elicitation",
				worker_permission_prompt: "permission",
				push_notification: "info",
				computer_use_enter: "info",
				computer_use_exit: "info",
				quota_auto_resume_fired: "info",
				quota_auto_resume_stale: "info",
				quota_auto_resume_disabled: "info",
				model_refusal_fallback: "info",
				auth_storage_failure: "info",
				plugin_notification: "info",
				mcp_elicitation: "elicitation",
				turn_failed: "info",
			},
		);
	});

	it("maps the CLI elicitation dialogs to the elicitation presentation and unknown types to info", () =>
	{
		expect(
			["elicitation_dialog", "elicitation_url_dialog", "mcp_elicitation", "some_future_type", ""].map(
				notificationTypePresentation,
			),
		).toStrictEqual(["elicitation", "elicitation", "elicitation", "info", "info"]);
	});
});
