import {useQuery} from "@tanstack/react-query";
import {type LucideIcon, Plug, Puzzle, Scroll} from "lucide-react";
import {useState} from "react";
import
{
	customizeClaudeAiConnectorsQueryOptions,
	customizeMcpServersQueryOptions,
	customizeSkillsQueryOptions,
} from "../../lib/api/customize";
import {pluginsQueryOptions, userCommandsQueryOptions} from "../../lib/api/plugins";
import {SegmentedControl} from "../settings/segmented-control";
import {Icon} from "../ui/icon";
import {TextInput} from "../ui/text-input";
import {CustomizeFirstRunCard, CustomizeNoMatches, CustomizePluginsLoadFailedNotice} from "./customize-empty";
import {CustomizeList} from "./customize-list";
import {CustomizeLink} from "./customize-nav";
import {type CustomizeTarget, useCustomizeGo} from "./customize-navigation";
import {CustomizeSectionSkeleton} from "./customize-panel-skeleton";
import
{
	UNIFIED_PLUGINS_TYPES,
	type UnifiedPluginKind,
	type UnifiedPluginsType,
	unifiedPluginGroups,
} from "./unified-plugins-view";

const KIND_ICONS: Record<UnifiedPluginKind, LucideIcon> =
{
	connector: Plug,
	skill: Scroll,
	plugin: Puzzle,
};

const DISCOVER: CustomizeTarget =
{
	kind: "list",
	section: "plugins",
	search:
	{
		view: "discover",
	},
};

/** Upstream's inline text link: underlined at reduced contrast, full contrast on hover. */
const BROWSE_LINK_CLASS =
	"underline underline-offset-[3px] decoration-[color-mix(in_srgb,currentColor,transparent_60%)] hover:decoration-current focus-visible:outline-hidden focus-visible:shadow-focus rounded-sm";

/**
 * Upstream's unified plugins UI at `#settings/plugins/yours`: one "Your plugins" page listing connectors,
 * skills and plugins together under Needs attention and source sections (In this project, Created by you, …), narrowed by a Type filter
 * (All / Connectors / Skills) and a "Filter your plugins" field. Rows open the existing Customize details.
 */
export function UnifiedPluginsPage({q, onQChange: setQ}: {q: string; onQChange: (q: string) => void})
{
	const go = useCustomizeGo();
	const [type, setType] = useState<UnifiedPluginsType>("all");
	const skills = useQuery(customizeSkillsQueryOptions);
	const servers = useQuery(customizeMcpServersQueryOptions);
	const claudeAi = useQuery(customizeClaudeAiConnectorsQueryOptions);
	const plugins = useQuery(pluginsQueryOptions);
	const commands = useQuery(userCommandsQueryOptions);
	const openDiscover = () =>
	{
		go(DISCOVER);
	};

	const loaded =
		skills.data !== undefined && servers.data !== undefined && plugins.data !== undefined
			?
				{
					skills: skills.data,
					servers: servers.data,
					claudeAi: claudeAi.data ?? [],
					plugins: plugins.data,
					commands: commands.data ?? [],
				}
			: null;
	// A required read that failed with nothing cached would otherwise leave the skeleton up for good.
	const failed = [skills, servers, plugins].filter((query) => query.data === undefined && query.isError);
	const filtering = type !== "all" || q.trim() !== "";
	const groups =
		loaded === null
			? []
			: unifiedPluginGroups(
					loaded,
					{
						type,
						q,
					},
				);

	let body;
	if (loaded === null)
	{
		body =
			failed.length > 0 ? (
				<CustomizePluginsLoadFailedNotice
					retrying={failed.some((query) => query.isFetching)}
					onRetry={() =>
					{
						for (const query of failed) void query.refetch();
					}}
				/>
			) : (
				<CustomizeSectionSkeleton />
			);
	}
	else if (!filtering && groups.length === 0)
	{
		body = (
			<CustomizeFirstRunCard
				title="Add your first plugins"
				body="Give Claude role-level expertise with plugins. Add them from Discover, or create your own."
				action="Discover plugins"
				onAction={openDiscover}
			/>
		);
	}
	else
	{
		body = (
			<>
				<CustomizeList
					icon={Puzzle}
					iconSize="sm"
					groups={groups.map((group) => (
					{
						key: group.key,
						title: group.title,
						items: group.rows.map((row) => (
						{
							key: row.key,
							title: row.name,
							// Upstream (c9065ba93 `R()` with unifiedPluginsUi): the contents summary replaces the kind word and description.
							...(row.contains === null
								? {}
								:
									{
										subtitle: row.contains,
									}),
							icon: KIND_ICONS[row.kind],
							...(row.target === null
								? {}
								:
									{
										onView: () =>
										{
											if (row.target !== null) go(row.target);
										},
									}),
						})),
					}))}
					empty={
						<CustomizeNoMatches
							onReset={() =>
							{
								setType("all");
								setQ("");
							}}
						/>
					}
				/>
				{/* Upstream (c76f00e40 `cp`): with plugins present, Discover is a link after the list, not a header button. */}
				<p className="m-0 pt-lg text-body">
					<CustomizeLink target={DISCOVER} className={BROWSE_LINK_CLASS}>
						Browse plugins
					</CustomizeLink>
				</p>
			</>
		);
	}

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col pt-1">
			<h2 className="sr-only">Your plugins</h2>
			<header className="@container mx-auto w-full max-w-4xl px-5 flex shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-3 max-md:pt-3">
				{/* Under a 43.75rem container the Type control drops to its own full-width row below the field. */}
				<div className="customize-type-filter flex shrink-0 @max-[43.75rem]:order-last @max-[43.75rem]:basis-full">
					<SegmentedControl<UnifiedPluginsType>
						aria-label="Type"
						value={type}
						onValueChange={setType}
						options={UNIFIED_PLUGINS_TYPES}
					/>
				</div>
				<TextInput
					type="search"
					placeholder="Filter your plugins"
					aria-label="Filter your plugins"
					maxLength={200}
					value={q}
					onChange={(event) =>
					{
						setQ(event.target.value);
					}}
					className="min-w-48 flex-1"
					slotStart={<Icon name="Search" size="sm" />}
				/>
			</header>
			<div aria-hidden="true" className="shrink-0 h-4" />
			<div className="relative -mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 pt-1">
				<div className="mx-auto w-full max-w-4xl px-5 flex flex-1 flex-col">{body}</div>
			</div>
		</div>
	);
}
