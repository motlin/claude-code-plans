import {useCallback, useEffect, useMemo, useState} from "react";
import {customizePluginFileQueryOptions, customizeSkillFileQueryOptions} from "../../lib/api/customize";
import {type CustomizeLocation, type CustomizeSection, customizeHash} from "../../lib/settings-hash";
import {ContentsViewer} from "./contents-viewer";
import {CustomizeHeader} from "./customize-header";
import {CustomizeNavContext, type CustomizeNavigator, type CustomizeTarget, targetHash} from "./customize-navigation";
import {CommandDetailFrame, ConnectorDetailFrame, PluginDetailFrame, SkillDetailFrame} from "./detail-frames";
import {PluginConnectors, PluginFiles, PluginHooks, PluginOverview, PluginSkills} from "./plugin-detail";
import {ConnectorsSection, PluginsSection, SkillsSection} from "./section-views";
import {CUSTOMIZE_SECTIONS, type CustomizeSearch, dropEmpty} from "./sections";
import {SkillOverview} from "./skill-detail";
import {commandDetailId, parseCommandDetailId} from "./skills-view";
import {CustomizeUnifiedSearch} from "./customize-unified-search";
import {UnifiedPluginsPage} from "./unified-plugins-page";
import type {UnifiedHit} from "./unified-search";
import type {UnifiedSectionId} from "./unified-search-results";
import {assertNever} from "../../lib/assert-never";

const NO_SECTIONS: UnifiedSectionId[] = [];

/** The detail a unified search hit opened, and the search to restore from its "Search" back link. */
interface SearchReturn
{
	section: CustomizeSection;
	id: string;
	listHash: string;
	listSection: CustomizeSection;
	query: string;
	expanded: UnifiedSectionId[];
}

/** The detail `target` opens, as its section and id; null for a list or an external link. */
function openedDetail(target: CustomizeTarget):
{
	section: CustomizeSection;
	id: string;
} | null
{
	switch (target.kind)
	{
		case "list":
			return null;
		case "skill":
			return {
				section: "skills",
				id: target.id,
			};
		case "plugin":
			return {
				section: "plugins",
				id: target.id,
			};
		case "connector":
			return {
				section: "connectors",
				id: target.slug,
			};
		case "command":
			return {
				section: "skills",
				id: commandDetailId(target.source, target.filename),
			};
		default:
			return assertNever(target);
	}
}

interface CustomizeDialogPanelProps
{
	location: CustomizeLocation;
	/** Show upstream's unified Plugins page (`#settings/plugins/yours`) instead of the section list. */
	pluginsPage?: boolean;
	/** Moves the dialog to `hash` (without `#`), replacing the history entry when asked. */
	onNavigate: (hash: string, replace: boolean) => void;
	/** A query for `section`'s header search, from a Settings search "+N more" (upstream panelSearchSeed). */
	searchSeed?:
	{
		section: CustomizeSection;
		query: string;
	} | null;
	/** Called once the panel has taken the seed. */
	onSeedConsumed?: () => void;
}

/**
 * Skills, Connectors and Plugins inside the Settings dialog, as upstream's
 * `#customize/<section>/yours`. The view and open detail live in the hash;
 * Filter and Sort are kept per section for as long as the panel is open. The
 * query is shared: any non-empty one swaps the section body for upstream's
 * unified results, which are the same in every section and view. Like
 * upstream, moving to another section clears it; the query belongs to the
 * section it was typed in, so a "Search" back link restores it there.
 */
export default function CustomizeDialogPanel({
	location,
	pluginsPage = false,
	onNavigate,
	searchSeed = null,
	onSeedConsumed,
}: CustomizeDialogPanelProps)
{
	const [searches, setSearches] = useState<Partial<Record<CustomizeSection, CustomizeSearch>>>({});
	const [typed, setTyped] = useState<
	{
		section: CustomizeSection;
		query: string;
	}>(
		{
			section: location.section,
			query: "",
		},
	);
	// The section last rendered: arriving in another one drops a query typed elsewhere.
	const [seenSection, setSeenSection] = useState(location.section);
	if (location.section !== seenSection)
	{
		setSeenSection(location.section);
		if (typed.section !== location.section)
			setTyped(
				{
					section: location.section,
					query: "",
				},
			);
	}
	// Upstream's header consumes a pending seed once its section shows: the query lands in the field.
	const seedReady = searchSeed !== null && searchSeed.section === location.section;
	const [takenSeed, setTakenSeed] = useState<typeof searchSeed>(null);
	if (seedReady && takenSeed !== searchSeed)
	{
		setTakenSeed(searchSeed);
		setTyped(searchSeed);
	}
	useEffect(() =>
	{
		if (seedReady) onSeedConsumed?.();
	}, [seedReady, onSeedConsumed]);
	const query = typed.section === location.section ? typed.query : "";
	// Show all state belongs to the query it was expanded for, so it survives opening a hit and coming back.
	const [expanded, setExpanded] = useState<
	{
		query: string;
		sections: UnifiedSectionId[];
	}>(
		{
			query: "",
			sections: [],
		},
	);
	const [searchReturn, setSearchReturn] = useState<SearchReturn | null>(null);
	const expandedSections = expanded.query === query ? expanded.sections : NO_SECTIONS;
	const section = CUSTOMIZE_SECTIONS.find((config) => config.id === location.section) ?? CUSTOMIZE_SECTIONS[0];

	const patchSearch = useCallback((id: CustomizeSection, patch: CustomizeSearch) =>
	{
		const {q, ...rest} = patch;
		if ("q" in patch)
			setTyped(
				{
					section: id,
					query: q ?? "",
				},
			);
		setSearches((previous) => (
		{
			...previous,
			[id]: dropEmpty(
				{
					...previous[id],
					...rest,
					view: undefined,
				},
			),
		}));
	}, []);

	const current = customizeHash(
		{
			...location,
			file: null,
		},
	);
	const navigator = useMemo(
		(): CustomizeNavigator => (
		{
			href: (target) => `#${targetHash(target)}`,
			isCurrent: (target) => targetHash(target, false) === current,
			go: (target) =>
			{
				if (target.kind === "list" && target.search !== undefined) patchSearch(target.section, target.search);
				// Moving within the opened detail (its tabs) keeps the way back to the search; anything else drops it.
				const opened = openedDetail(target);
				setSearchReturn((previous) =>
					previous !== null && opened?.section === previous.section && opened.id === previous.id
						? previous
						: null,
				);
				onNavigate(targetHash(target), false);
			},
			searchReturn:
				searchReturn !== null && location.section === searchReturn.section && location.id === searchReturn.id
					?
						{
							href: `#${searchReturn.listHash}`,
							go: () =>
							{
								setTyped(
									{
										section: searchReturn.listSection,
										query: searchReturn.query,
									},
								);
								setExpanded(
									{
										query: searchReturn.query,
										sections: searchReturn.expanded,
									},
								);
								setSearchReturn(null);
								onNavigate(searchReturn.listHash, false);
							},
						}
					: null,
		}),
		[current, onNavigate, patchSearch, searchReturn, location.section, location.id],
	);

	const search: CustomizeSearch =
	{
		...searches[section.id],
		...(section.hasDiscover && location.view === "discover"
			?
				{
					view: "discover" as const,
				}
			: {}),
	};
	const openHit = useCallback(
		(hit: UnifiedHit) =>
		{
			if (hit.open === null) return;
			if (hit.open.kind === "external")
			{
				window.open(hit.open.href, "_blank", "noopener,noreferrer");
				return;
			}
			navigator.go(hit.open);
			const opened = openedDetail(hit.open);
			if (opened !== null)
			{
				setSearchReturn(
					{
						...opened,
						listHash: customizeHash(
							{
								section: section.id,
								view: location.view,
							},
						),
						listSection: section.id,
						query,
						expanded: expandedSections,
					},
				);
			}
		},
		[navigator, section.id, location.view, query, expandedSections],
	);

	return (
		<CustomizeNavContext.Provider value={navigator}>
			{pluginsPage ? (
				<UnifiedPluginsPage />
			) : location.id === null ? (
				// Upstream's pane frame: the header stays put and only the list below it scrolls.
				<div className="flex h-full min-h-0 flex-1 flex-col pt-1">
					{/* Upstream names the pane with an sr-only h2; the header shows the section tabs instead of a title. */}
					<h2 className="sr-only">{section.label}</h2>
					<CustomizeHeader
						embedded
						section={section}
						onSectionSelect={(next) =>
						{
							// Upstream's header tabs replace the hash with the bare section (`#customize/skills`).
							onNavigate(
								customizeHash(
									{
										section: next,
										view: "discover",
									},
								),
								true,
							);
						}}
						search={
							query === ""
								? search
								:
									{
										...search,
										q: query,
									}
						}
						onSearchChange={(patch) =>
						{
							const {view, ...rest} = patch;
							if (Object.keys(rest).length > 0) patchSearch(section.id, rest);
							if ("view" in patch && view !== search.view)
							{
								onNavigate(
									customizeHash(
										{
											section: section.id,
											view: view === "discover" ? "discover" : "yours",
										},
									),
									true,
								);
							}
						}}
					/>
					<div aria-hidden="true" className="shrink-0 h-4" />
					<div className="relative -mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 pt-1">
						<div className="mx-auto w-full max-w-4xl px-5 flex flex-1 flex-col">
							{query === "" ? (
								<SectionBody location={location} search={search} />
							) : (
								<CustomizeUnifiedSearch
									q={query}
									surface="dialog"
									onOpen={openHit}
									expanded={expandedSections}
									onExpandedChange={(sections) =>
									{
										setExpanded(
											{
												query,
												sections,
											},
										);
									}}
								/>
							)}
						</div>
					</div>
				</div>
			) : (
				<DetailBody location={location} id={location.id} />
			)}
		</CustomizeNavContext.Provider>
	);
}

function SectionBody({location, search}: {location: CustomizeLocation; search: CustomizeSearch})
{
	switch (location.section)
	{
		case "skills":
			return <SkillsSection search={search} />;
		case "connectors":
			return <ConnectorsSection search={search} />;
		case "plugins":
			return <PluginsSection search={search} />;
		default:
			return assertNever(location.section);
	}
}

function DetailBody({location, id}: {location: CustomizeLocation; id: string})
{
	switch (location.section)
	{
		case "skills":
		{
			const command = parseCommandDetailId(id);
			if (command !== null)
			{
				return <CommandDetailFrame source={command.source} filename={command.filename} layout="dialog" />;
			}
			return (
				<SkillDetailFrame skillId={id} layout="dialog">
					{(detail) =>
						location.tab === "contents" ? (
							<ContentsViewer
								name={detail.skill.name}
								tree={detail.tree}
								fileQuery={(path) => customizeSkillFileQueryOptions(id, path)}
							/>
						) : (
							<SkillOverview detail={detail} />
						)
					}
				</SkillDetailFrame>
			);
		}
		case "connectors":
			return <ConnectorDetailFrame serverId={id} layout="dialog" />;
		case "plugins":
			return (
				<PluginDetailFrame pluginId={id} layout="dialog">
					{(detail) =>
					{
						switch (location.tab)
						{
							case null:
								return <PluginOverview detail={detail} />;
							case "contents":
								return (
									<ContentsViewer
										key={location.file ?? ""}
										name={`${detail.plugin.name} ${detail.plugin.version}`}
										tree={detail.tree}
										initialFile={location.file ?? undefined}
										fileQuery={(path) => customizePluginFileQueryOptions(id, path)}
									/>
								);
							case "skills":
								return <PluginSkills plugin={detail.plugin} />;
							case "connectors":
								return <PluginConnectors detail={detail} />;
							case "agents":
							case "commands":
								return <PluginFiles plugin={detail.plugin} kind={location.tab} />;
							case "hooks":
								return <PluginHooks hooks={detail.hooks} />;
							default:
								return assertNever(location.tab);
						}
					}}
				</PluginDetailFrame>
			);
		default:
			return assertNever(location.section);
	}
}
