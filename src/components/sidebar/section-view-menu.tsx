import {useInfiniteQuery} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {Fragment, type ReactNode, useState} from "react";
import {SlidersVertical} from "lucide-react";

import {recentSessionsInfiniteQueryOptions} from "../../lib/api/sessions";
import
{
	sectionGroupByLabels,
	sessionGroupByLabels,
	sessionSortByLabels,
	sessionSortDirectionLabels,
} from "../../lib/schema-choices";
import {DEFAULT_SESSION_LIST_PREFS, SessionSortDirectionSchema, type SessionListPrefs} from "../../lib/session-groups";
import {createGroup} from "../../lib/session-group-store";
import
{
	DEFAULT_SECTION_VIEW,
	type SectionGroupBy,
	setRoutinesSectionShown,
	setSidebarSectionView,
	type SidebarSection,
	useRoutinesSectionShown,
	useSidebarSections,
} from "../../lib/sidebar-sections";
import
{
	Menu,
	MenuCheckboxItem,
	MenuContent,
	MenuGroup,
	MenuItem,
	MenuLabel,
	MenuRadioGroup,
	MenuRadioItem,
	MenuSeparator,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger,
	MenuTrigger,
} from "../ui/menu";
import {NewGroupDialog} from "../new-group-dialog";
import type {MenuHandle} from "../ui/menu-handle";
import {Tooltip} from "../ui/tooltip";

/** Upstream `tz`'s reason on Reset to defaults while the grouping and sort already are. */
const AT_DEFAULTS_REASON = "Grouping and sorting are already at their defaults.";
/** Upstream `GN`'s reason on View all while there is nothing to view. */
const NOTHING_TO_VIEW_REASON = "There are no other sessions to view.";

/** Upstream `Y.noMetadata`: the reason on the Scheduled section's Show ▸ Metadata. */
const NO_METADATA_REASON = "Metadata is shown for sessions only.";

/** Upstream's Last updated and Date created, then Name. */
const SORT_BY_ORDER = ["activity", "created", "name"] as const satisfies readonly SessionListPrefs["sortBy"][];

/**
 * Upstream `OO` filters `Y8` to Date, Status and None for a manual section: Folder and Environment
 * group the whole column, so only Recents offers them.
 */
const MANUAL_GROUP_BY_ORDER = ["date", "status"] as const satisfies readonly SectionGroupBy[];

/** A radio group, with an optional heading (Show's local-only list filters carry one). */
export function ChoiceGroup<Value extends string>({
	label,
	value,
	options,
	labels,
	onSelect,
}: {
	label?: string;
	value: Value;
	options: readonly Value[];
	labels: Record<Value, string>;
	onSelect: (next: Value) => void;
})
{
	return (
		<MenuRadioGroup
			value={value}
			onValueChange={(next: unknown) =>
			{
				const selected = options.find((option) => option === next);
				if (selected !== undefined) onSelect(selected);
			}}
		>
			{label !== undefined && <MenuLabel>{label}</MenuLabel>}
			{options.map((option) => (
				<MenuRadioItem key={option} value={option}>
					{labels[option]}
				</MenuRadioItem>
			))}
		</MenuRadioGroup>
	);
}

/**
 * Upstream `Y8` for the Sessions section: Date, Status, Folder, then None after a separator. Folder
 * is local "project"; the cloud-only Environment is left out, and Custom is gone because custom
 * groups are their own sections now.
 */
const RECENTS_GROUP_BY_ORDER = ["date", "state", "project"] as const satisfies readonly SessionListPrefs["groupBy"][];

/** Recents' Group by ▸ submenu, shared by its Group and sort menu and the folder header menu. */
export function RecentsGroupBySubmenu({
	prefs,
	onChange,
}: {
	prefs: SessionListPrefs;
	onChange: (next: SessionListPrefs) => void;
})
{
	return (
		<GroupBySubmenu
			value={prefs.groupBy}
			accent={prefs.groupBy !== DEFAULT_SESSION_LIST_PREFS.groupBy}
			options={RECENTS_GROUP_BY_ORDER}
			none="none"
			labels={sessionGroupByLabels}
			onSelect={(next) =>
			{
				onChange(
					{
						...prefs,
						groupBy: next,
					},
				);
			}}
		/>
	);
}

/**
 * Upstream's Group by ▸ submenu (`Y8` + `nq`): the groupings, a separator, then None, as radios.
 */
function GroupBySubmenu<Value extends string>({
	value,
	accent,
	options,
	none,
	labels,
	onSelect,
}: {
	value: Value;
	/** The grouping differs from its default, so the trigger's value reads in the accent ink. */
	accent: boolean;
	/** Every grouping before the separator. */
	options: readonly Value[];
	none: Value;
	labels: Record<Value, string>;
	onSelect: (next: Value) => void;
})
{
	return (
		<MenuSub>
			<MenuSubTrigger value={labels[value]} valueAccent={accent}>
				Group by
			</MenuSubTrigger>
			<MenuSubContent>
				<MenuRadioGroup
					value={value}
					onValueChange={(next: unknown) =>
					{
						const selected = [...options, none].find((option) => option === next);
						if (selected !== undefined) onSelect(selected);
					}}
				>
					{options.map((option) => (
						<MenuRadioItem key={option} value={option}>
							{labels[option]}
						</MenuRadioItem>
					))}
					<MenuSeparator />
					<MenuRadioItem value={none}>{labels[none]}</MenuRadioItem>
				</MenuRadioGroup>
			</MenuSubContent>
		</MenuSub>
	);
}

/** Upstream's Sort by ▸ submenu: the sorts, a separator, then Descending / Ascending. */
export function SortBySubmenu({
	sortBy,
	sortDirection,
	onSortBy,
	onSortDirection,
}: {
	sortBy: SessionListPrefs["sortBy"];
	sortDirection: SessionListPrefs["sortDirection"];
	onSortBy: (next: SessionListPrefs["sortBy"]) => void;
	onSortDirection: (next: SessionListPrefs["sortDirection"]) => void;
})
{
	return (
		<MenuSub>
			<MenuSubTrigger
				value={sessionSortByLabels[sortBy]}
				valueAccent={
					sortBy !== DEFAULT_SECTION_VIEW.sortBy || sortDirection !== DEFAULT_SECTION_VIEW.sortDirection
				}
			>
				Sort by
			</MenuSubTrigger>
			<MenuSubContent>
				<ChoiceGroup value={sortBy} options={SORT_BY_ORDER} labels={sessionSortByLabels} onSelect={onSortBy} />
				<MenuSeparator />
				<ChoiceGroup
					value={sortDirection}
					options={SessionSortDirectionSchema.options}
					labels={sessionSortDirectionLabels}
					onSelect={onSortDirection}
				/>
			</MenuSubContent>
		</MenuSub>
	);
}

/**
 * Upstream's `df-chrome-btn` "Group and sort" header trigger (`AR`): 24px, with a 20px header glyph. Given a
 * `handle`, it is one of a shared menu's detached triggers: `open` drives its `aria-expanded`, and `held` marks it
 * as the trigger the open menu was re-anchored to after its own header vanished.
 */
export function GroupSortTrigger({
	handle,
	id,
	open,
	held = false,
}:
{
	handle?: MenuHandle<unknown>;
	id?: string;
	open?: boolean;
	held?: boolean;
} = {})
{
	return (
		<Tooltip content="Group and sort">
			<MenuTrigger
				{...(handle === undefined
					? {}
					:
						{
							handle,
						})}
				{...(id === undefined
					? {}
					:
						{
							id,
						})}
				{...(open === undefined
					? {}
					:
						{
							"aria-expanded": open,
						})}
				aria-label="Group and sort"
				data-row-action=""
				data-row-glyph=""
				data-held={held ? "" : undefined}
				className="aria-expanded:touch-none relative -my-1 flex size-6 shrink-0 items-center justify-center rounded-r5 text-[color:var(--sb-heading-ink,var(--color-secondary))] hover:text-primary data-[popup-open]:text-primary aria-expanded:text-primary hover:bg-fill-button-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus data-[popup-open]:bg-fill-button-ghost-hover"
			>
				<SlidersVertical aria-hidden="true" className="size-5" />
			</MenuTrigger>
		</Tooltip>
	);
}

/**
 * Upstream `GN` View all: it opens the Sessions page, waits with "Loading…" while the list loads, and
 * is disabled with a reason while there are no sessions at all.
 */
export function ViewAllSessionsItem({statusFilter}: {statusFilter: SessionListPrefs["statusFilter"]})
{
	const navigate = useNavigate();
	// Shares the list's query cache, so this adds no request.
	const {data, isPending} = useInfiniteQuery(recentSessionsInfiniteQueryOptions(undefined, statusFilter));
	const empty = data?.pages.every((page) => page.sessions.length === 0) ?? false;
	return (
		<MenuItem
			disabled={isPending || empty}
			disabledReason={isPending ? undefined : NOTHING_TO_VIEW_REASON}
			{...(isPending
				?
					{
						trailing: "Loading…",
					}
				: {})}
			onSelect={() =>
				void navigate(
					{
						to: "/sessions",
					},
				)
			}
		>
			View all
		</MenuItem>
	);
}

/** View all on the Scheduled section: it opens the Scheduled page. */
function ViewAllScheduledItem()
{
	const navigate = useNavigate();
	return (
		<MenuItem
			onSelect={() =>
				void navigate(
					{
						to: "/routines",
					},
				)
			}
		>
			View all
		</MenuItem>
	);
}

/** Upstream `tz`: ─ New section ─ Reset to defaults (disabled at defaults, with its reason) and View all. */
export function GroupSortFooter({
	atDefaults,
	onReset,
	onNewSection,
	viewAll,
}: {
	atDefaults: boolean;
	onReset: () => void;
	onNewSection: () => void;
	/** The menu's last item, which opens the section's full page. */
	viewAll: ReactNode;
})
{
	return (
		<Fragment>
			<MenuSeparator />
			<MenuItem onSelect={onNewSection}>New section</MenuItem>
			<MenuSeparator />
			<MenuItem disabled={atDefaults} disabledReason={AT_DEFAULTS_REASON} onSelect={onReset}>
				Reset to defaults
			</MenuItem>
			{viewAll}
		</Fragment>
	);
}

/** The New section dialog behind a Group and sort menu's New section; creating one changes no grouping. */
export function NewSectionDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void})
{
	return (
		<NewGroupDialog
			open={open}
			onOpenChange={onOpenChange}
			onCreate={(name) =>
			{
				createGroup(name);
			}}
		/>
	);
}

/** Upstream `gf`'s Scheduled row, in every section's Show submenu: whether the sidebar has a Scheduled section. */
export function ScheduledSectionCheckbox()
{
	return (
		<MenuCheckboxItem checked={useRoutinesSectionShown()} onCheckedChange={setRoutinesSectionShown}>
			Scheduled
		</MenuCheckboxItem>
	);
}

/**
 * Upstream `Ne`, in every section's Show submenu: a checkbox per manual section, to hide it or bring it back.
 * A section's own menu leaves that section out, since its Hide section covers it.
 */
export function ManualSectionCheckboxes({own}: {own?: SidebarSection})
{
	// Fixed when the submenu opens, so a section listed there because it was hidden stays listed once checked.
	const [omittedId] = useState(own?.shown === true ? own.id : undefined);
	const listed = useSidebarSections().filter((section) => section.kind === "manual" && section.id !== omittedId);
	if (listed.length === 0) return null;
	return (
		<>
			<MenuSeparator />
			<MenuGroup>
				<MenuLabel>Sections</MenuLabel>
				{listed.map((section) => (
					<MenuCheckboxItem
						key={section.id}
						checked={section.shown}
						onCheckedChange={(shown) =>
						{
							setSidebarSectionView(
								section.id,
								{
									shown,
								},
							);
						}}
					>
						<span
							dir="auto"
							className="block truncate [text-align:-webkit-match-parent] supports-[text-align:match-parent]:[text-align:match-parent]"
						>
							{section.name}
						</span>
					</MenuCheckboxItem>
				))}
			</MenuGroup>
		</>
	);
}

/**
 * Upstream `P6`/`Rf`: a manual section's or Scheduled's own Group and sort. Group by Date or Status splits
 * the section under its own headings; Sort by orders it; Show ▸ Metadata gives a manual section two-line rows.
 */
export function SectionViewMenu({
	section,
	statusFilter,
}: {
	section: SidebarSection;
	statusFilter: SessionListPrefs["statusFilter"];
})
{
	const [newSectionOpen, setNewSectionOpen] = useState(false);
	const groupBy = section.groupBy === "date" || section.groupBy === "status" ? section.groupBy : "none";
	const atDefaults =
		groupBy === "none" &&
		section.sortBy === DEFAULT_SECTION_VIEW.sortBy &&
		section.sortDirection === DEFAULT_SECTION_VIEW.sortDirection;
	return (
		<>
			<Menu>
				<GroupSortTrigger />
				<MenuContent align="end" density="comfortable" className="!min-w-[200px]">
					<GroupBySubmenu
						value={groupBy}
						accent={groupBy !== "none"}
						options={MANUAL_GROUP_BY_ORDER}
						none="none"
						labels={sectionGroupByLabels}
						onSelect={(next) =>
						{
							setSidebarSectionView(
								section.id,
								{
									groupBy: next === "none" ? null : next,
								},
							);
						}}
					/>
					<SortBySubmenu
						sortBy={section.sortBy}
						sortDirection={section.sortDirection}
						onSortBy={(next) =>
						{
							setSidebarSectionView(
								section.id,
								{
									sortBy: next,
								},
							);
						}}
						onSortDirection={(next) =>
						{
							setSidebarSectionView(
								section.id,
								{
									sortDirection: next,
								},
							);
						}}
					/>
					<MenuSub>
						<MenuSubTrigger>Show</MenuSubTrigger>
						<MenuSubContent>
							<MenuCheckboxItem
								checked={section.show.metadata}
								disabled={section.kind === "routines"}
								disabledReason={NO_METADATA_REASON}
								onCheckedChange={(checked) =>
								{
									setSidebarSectionView(
										section.id,
										{
											show:
											{
												metadata: checked,
											},
										},
									);
								}}
							>
								Metadata
							</MenuCheckboxItem>
							<MenuSeparator />
							<ScheduledSectionCheckbox />
							<ManualSectionCheckboxes own={section} />
						</MenuSubContent>
					</MenuSub>
					<GroupSortFooter
						atDefaults={atDefaults}
						onReset={() =>
						{
							setSidebarSectionView(
								section.id,
								{
									groupBy: null,
									sortBy: DEFAULT_SECTION_VIEW.sortBy,
									sortDirection: DEFAULT_SECTION_VIEW.sortDirection,
								},
							);
						}}
						onNewSection={() =>
						{
							setNewSectionOpen(true);
						}}
						viewAll={
							section.kind === "routines" ? (
								<ViewAllScheduledItem />
							) : (
								<ViewAllSessionsItem statusFilter={statusFilter} />
							)
						}
					/>
				</MenuContent>
			</Menu>
			<NewSectionDialog open={newSectionOpen} onOpenChange={setNewSectionOpen} />
		</>
	);
}
