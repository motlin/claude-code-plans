import type {LucideIcon} from "lucide-react";
import {z} from "zod";
import type {ShortcutId} from "../lib/shortcuts/registry";
import {AppWindow, GitFork, Info, Link2, ListChecks, SquareTerminal} from "lucide-react";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import type {PaneKind} from "../lib/pane-layout";

/**
 * The side panel launcher's pane rows: a registered pane shows when it applies
 * to the session or is already open. Upstream's rows lead (Changes, Files,
 * Background tasks), then the local-only panes View options used to hold.
 */
export function sidePanelItems({
	registered,
	isOpen,
	facts,
}: {
	registered: ReadonlySet<PaneKind>;
	isOpen: (kind: PaneKind) => boolean;
	facts: SidePanelFacts;
}): SidePanelItem[]
{
	return candidates(facts)
		.filter((item) => registered.has(item.kind) && (item.applies || isOpen(item.kind)))
		.map(({applies: _applies, ...item}) => item);
}

/** What the session offers, deciding which launcher rows apply. */
export const SidePanelFactsSchema = z.strictObject(
	{
		artifactCount: z.number().optional(),
		/** The session has a plan for the Plan pane: a linked plan file, plan text, a plan-file edit or todos. */
		hasPlan: z.boolean().optional(),
		/** Earlier transcript messages are still unloaded, so the plan might be in them. */
		hasUnloadedHistory: z.boolean().optional(),
		backgroundTasks: z
			.strictObject(
				{
					total: z.number(),
					running: z.number(),
				},
			)
			.optional(),
		subagentCount: z.number().optional(),
	},
);

export type SidePanelFacts = z.infer<typeof SidePanelFactsSchema>;

export interface SidePanelItem
{
	kind: PaneKind;
	label: string;
	icon: LucideIcon;
	shortcut?: ShortcutId;
	/** How many are running, the row's status text (Background tasks). */
	running?: number;
}

interface SidePanelCandidate extends SidePanelItem
{
	applies: boolean;
}

function candidates(facts: SidePanelFacts): SidePanelCandidate[]
{
	const running = facts.backgroundTasks?.running ?? 0;
	return [
		{
			kind: "changes",
			label: "Changes",
			icon: ICON_GLYPHS.ChangesPlusMinus,
			shortcut: "toggle_changes",
			applies: true,
		},
		{
			kind: "files",
			label: "Files",
			icon: ICON_GLYPHS.Files,
			shortcut: "toggle_files",
			applies: true,
		},
		{
			kind: "background-tasks",
			label: "Background tasks",
			icon: ListChecks,
			applies: (facts.backgroundTasks?.total ?? 0) > 0,
			...(running > 0
				?
					{
						running,
					}
				: {}),
		},
		{
			kind: "terminal",
			label: "Terminal",
			icon: SquareTerminal,
			shortcut: "toggle_terminal",
			applies: true,
		},
		{
			kind: "artifacts",
			label: "Artifacts",
			icon: AppWindow,
			applies: (facts.artifactCount ?? 0) > 0,
		},
		{
			kind: "links",
			label: "Links",
			icon: Link2,
			applies: true,
		},
		{
			kind: "plan",
			label: "Plan",
			icon: ListChecks,
			applies: facts.hasPlan === true || facts.hasUnloadedHistory === true,
		},
		{
			kind: "subagents",
			label: "Subagents",
			icon: GitFork,
			applies: (facts.subagentCount ?? 0) > 0,
		},
		{
			kind: "session-details",
			label: "Session details",
			icon: Info,
			applies: true,
		},
	];
}
