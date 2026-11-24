import {useQuery} from "@tanstack/react-query";
import {type LucideIcon, Plug, Puzzle, Scroll} from "lucide-react";
import {useState} from "react";
import
{
	customizeClaudeAiConnectorsQueryOptions,
	customizeMcpServersQueryOptions,
	customizeSettingsTogglesQueryOptions,
	customizeSkillsQueryOptions,
} from "../../lib/api/customize";
import {pluginsQueryOptions, userCommandsQueryOptions} from "../../lib/api/plugins";
import {SegmentedControl} from "../settings/segmented-control";
import {Icon} from "../ui/icon";
import {TextInput} from "../ui/text-input";
import
{
	CUSTOMIZE_SECONDARY_BUTTON_CLASS,
	CustomizeFirstRunCard,
	CustomizeNotice,
	CustomizePluginsLoadFailedNotice,
} from "./customize-empty";
import {CustomizeList} from "./customize-list";
import {useCustomizeGo} from "./customize-navigation";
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

const KIND_WORDS: Record<UnifiedPluginKind, string> =
{
	connector: "Connector",
	skill: "Skill",
	plugin: "Plugin",
};

/**
 * Upstream's unified plugins UI at `#settings/plugins/yours`: one "Your plugins" page listing connectors,
 * skills and plugins together by state (Needs attention, Active, Not active), narrowed by a Type filter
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
	const toggles = useQuery(customizeSettingsTogglesQueryOptions);
	const commands = useQuery(userCommandsQueryOptions);
	const openDiscover = () =>
	{
		go(
			{
				kind: "list",
				section: "plugins",
				search:
				{
					view: "discover",
				},
			},
		);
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
					toggles: toggles.data,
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
			<CustomizeList
				icon={Puzzle}
				groups={groups.map((group) => (
				{
					key: group.key,
					title: group.title,
					items: group.rows.map((row) => (
					{
						key: row.key,
						title: row.name,
						source: KIND_WORDS[row.kind],
						subtitle: row.description,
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
				empty={<CustomizeNotice title="No matches" body="Nothing in your plugins matches this filter." />}
			/>
		);
	}

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col pt-1">
			<h2 className="sr-only">Your plugins</h2>
			<header className="mx-auto w-full max-w-4xl px-5 flex shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-3 max-md:pt-3">
				<SegmentedControl<UnifiedPluginsType>
					aria-label="Type"
					value={type}
					onValueChange={setType}
					options={UNIFIED_PLUGINS_TYPES}
				/>
				<div className="ms-auto flex min-w-0 items-center justify-end gap-2">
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
						className="w-64"
						slotStart={<Icon name="Search" size="sm" />}
					/>
					<button type="button" onClick={openDiscover} className={CUSTOMIZE_SECONDARY_BUTTON_CLASS}>
						Discover
					</button>
				</div>
			</header>
			<div aria-hidden="true" className="shrink-0 h-4" />
			<div className="relative -mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 pt-1">
				<div className="mx-auto w-full max-w-4xl px-5 flex flex-1 flex-col">{body}</div>
			</div>
		</div>
	);
}
