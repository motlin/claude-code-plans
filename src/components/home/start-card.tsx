import {Check, ChevronDown, Folder, MessageCircleMore, SquareTerminal, Zap, type LucideIcon} from "lucide-react";
import {useId, useLayoutEffect, useRef, useState, type ReactNode} from "react";

import {useFolderModeMemory} from "../../hooks/use-folder-mode-memory";
import {requestHomeComposerFocus, requestHomeComposerPrefill} from "../../lib/home-composer-focus";
import
{
	nextStepCandidateKey,
	nextStepIcon,
	nextStepKey,
	nextStepRowKey,
	nextStepTooltip,
	selectNextSteps,
	type NextStepCandidate,
	type NextStepIconName,
	type NextStepId,
	type NextStepRow,
} from "../../lib/home-next-steps";
import {TOUCH_REVEAL} from "../../lib/touch-reveal";
import {POPOVER_SCROLL_BODY_CLASS, PopoverRoot, PopoverTrigger, PopoverContent} from "../ui/popover";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";
import {useHomeDraftUsed, useHomeLaunchFolder, useHomeLaunchOptions, useHomeWorktree} from "./launch-folder";
import {useNextStepsHold} from "./use-next-steps-hold";
import {useNextStepsSlots} from "./use-next-steps-slots";

export interface NextStepsListProps
{
	rows: readonly NextStepRow<NextStepCandidate>[];
	/** The home draft's opening (upstream's composer `mountKey`); a new one drops the latched slot order. */
	openingKey?: number | undefined;
	/** Opens the row's session (its subject). */
	onOpen: (subject: string) => void;
	onDismiss: (candidates: NextStepCandidate[]) => void;
	/** Where a keyboard dismiss sends focus when no row remains; the composer by default. */
	onEmptyFocus?: (() => void) | undefined;
	/** Turns on Worktree for a pressed "Turn on Worktree" row, which then comes back `taken`. */
	onTurnOnWorktree?: ((candidate: NextStepCandidate) => void) | undefined;
	/** Marks a pressed prefill row used for this draft, after its text went to the composer. */
	onPrefill?: ((candidate: NextStepCandidate) => void) | undefined;
	/** Sets the home draft's mode to Auto for a pressed "Turn on auto mode" row. */
	onTurnOnAutoMode?: ((candidate: NextStepCandidate) => void) | undefined;
}

// Upstream's quiet-start row (`_row_iocg1` / `_press_iocg1`): 36px tall, 12px icon gap, 12px/8px inline pad, revealed
// on hover, keyboard focus inside the row, or while its popup is open. Spelled out in full so Tailwind's scanner sees
// every class.
const STEP_BUTTON_CLASS =
	"flex h-9 w-full min-w-0 items-center gap-3 rounded-lg ps-3 pe-2 text-start text-body leading-5 outline-none group-hover/row:bg-fill-ghost-hover group-has-[:focus-visible]/row:bg-fill-ghost-hover group-has-[[aria-expanded=true]]/row:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-hidden";

/** Upstream's quiet-start row ink: secondary at rest, primary while the row is hovered, keyboard-focused or open. */
const STEP_INK_CLASS =
	"text-secondary group-hover/row:text-primary group-has-[:focus-visible]/row:text-primary group-has-[[aria-expanded=true]]/row:text-primary";

/** Upstream's row detail: end-aligned by the line's justify-between, and shown only on hover, focus or touch. */
const STEP_DETAIL_CLASS =
	"min-w-0 max-w-max grow basis-24 truncate pe-1.5 text-secondary opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 touch:opacity-100";

/** Upstream's rest-row caret (CaretDown, 12px), secondary ink that stays put on hover. */
const STEP_CARET_CLASS = "size-3 shrink-0 text-secondary";

/** Reserves the revealed dismiss's width (a control less the row gap) only while it shows. */
const STEP_SPACER_CLASS =
	"hidden shrink-0 items-center group-hover/row:flex group-has-[:focus-visible]/row:flex group-has-[[aria-expanded=true]]/row:flex touch:flex -ms-2";

const DISMISS_SLOT_CLASS = `pointer-events-none absolute inset-y-0 end-1 flex items-center opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 group-has-[[aria-expanded=true]]/row:opacity-100 ${TOUCH_REVEAL}`;

/** Rows that carry upstream's "Waiting" status before their title. */
const WAITING_IDS: ReadonlySet<NextStepId> = new Set(["waiting-session", "resume-session"]);

/** Upstream's quiet-start row icon (cds `Icon`, 20px) in the row ink. */
const NEXT_STEP_ICON_CLASS = `size-5 shrink-0 ${STEP_INK_CLASS}`;

const NEXT_STEP_GLYPHS: Readonly<Record<NextStepIconName, LucideIcon | null>> =
{
	Chat: MessageCircleMore,
	Lightning: Zap,
	CommandLinePrompt: SquareTerminal,
	Folder,
	Github: null,
};

/**
 * Upstream's cds row icons drawn with lucide at the sm stroke (1.25px) until the glyph icons land: `Chat` stands in for
 * the speech bubble with three dots (Anthropicons U+F0B5) on waiting-session rows and the rest row. `Github` draws
 * nothing until a local GitHub mark exists (Primer Octicons `mark-github`).
 */
function NextStepGlyph({
	name,
}: Readonly<
{
	name: NextStepIconName;
}>)
{
	const props =
	{
		"aria-hidden": true,
		"data-next-step-icon": "",
		strokeWidth: 1.25,
		absoluteStrokeWidth: true,
		className: NEXT_STEP_ICON_CLASS,
	} as const;
	const Glyph = NEXT_STEP_GLYPHS[name];
	return Glyph === null ? null : <Glyph {...props} />;
}

function rowCandidates(row: NextStepRow<NextStepCandidate>): NextStepCandidate[]
{
	return row.type === "row" ? [row.candidate] : row.rest;
}

/** Upstream's double-click window: a click this soon after one on a row that has since gone is swallowed. */
const CLICK_GUARD_MS = 500;

function StepSpacer()
{
	return (
		<span aria-hidden="true" data-next-step-spacer className={STEP_SPACER_CLASS}>
			<span className="w-control" />
		</span>
	);
}

/** Upstream's row line: a title and an optional detail that drops out of view when the two don't fit. */
function RowLine({title, detail, lineAttrs}: {title: ReactNode; detail: ReactNode; lineAttrs?: Record<string, string>})
{
	return (
		<span className="flex min-w-0 flex-1 items-center gap-1">
			<span
				{...lineAttrs}
				className="flex h-5 min-w-0 items-baseline gap-x-2 overflow-hidden whitespace-nowrap flex-wrap flex-1 justify-between"
			>
				<span className={`min-w-0 max-w-full truncate ${STEP_INK_CLASS}`}>{title}</span>
				{detail}
			</span>
		</span>
	);
}

/** `listed`: a row inside the rest popup, which drops the "Waiting" status. */
function StepLine({
	candidate,
	listed = false,
}: Readonly<
{
	candidate: NextStepCandidate;
	listed?: boolean;
}>)
{
	return (
		<RowLine
			lineAttrs={
			{
				"data-next-step-line": "",
			}}
			title={
				<>
					{!listed && WAITING_IDS.has(candidate.id) && (
						<>
							<span className="text-upstream-warning">Waiting</span>{" "}
						</>
					)}
					{candidate.title}
				</>
			}
			detail={candidate.detail !== null && <span className={STEP_DETAIL_CLASS}>{candidate.detail}</span>}
		/>
	);
}

/**
 * Upstream's quiet-start "Next steps" list: up to three seats of Waiting session and failing-PR rows, a family past its
 * seats folded into a "Claude is waiting in N more sessions" row whose popup lists the rest. Each row's
 * dismiss shows on hover, keyboard focus, or always on touch. Like upstream, a pointer dismiss focuses the composer;
 * a keyboard dismiss (the X is `:focus-visible`) focuses the last remaining row once the removal commits, else
 * `onEmptyFocus`. While the pointer or focus is in the list its rows are held (`useNextStepsHold`), and a fast second
 * click can't land on a row that slid up under the pointer.
 */
export function NextStepsList({
	rows: incoming,
	openingKey = 0,
	onOpen,
	onDismiss,
	onEmptyFocus = requestHomeComposerFocus,
	onTurnOnWorktree,
	onPrefill,
	onTurnOnAutoMode,
}: Readonly<NextStepsListProps>)
{
	const [openRest, setOpenRest] = useState<string | null>(null);
	const candidates = incoming.flatMap(rowCandidates);
	const hold = useNextStepsHold(
		{
			keys: candidates.map(nextStepCandidateKey),
			pinned: openRest !== null,
		},
	);
	const {held} = hold;
	const ranked =
		held === null || candidates.every((c) => held.has(nextStepCandidateKey(c)))
			? incoming
			: selectNextSteps(
					{
						candidates: candidates.filter((c) => held.has(nextStepCandidateKey(c))),
						dismissed: {},
					},
				);
	// Upstream's order: hold, rank, then the per-opening slot latch.
	const latch = useNextStepsSlots(
		{
			openingKey,
			ranked,
		},
	);
	const rows = latch.slots;
	const focusGone =
		hold.focus !== null &&
		!rows.some(
			(row) =>
				nextStepRowKey(row) === hold.focus ||
				rowCandidates(row).some((c) => nextStepCandidateKey(c) === hold.focus),
		);
	if (focusGone) hold.dropFocus();
	const pinGone = openRest !== null && !rows.some((row) => nextStepRowKey(row) === openRest);
	if (pinGone) setOpenRest(null);
	// Like upstream, the drawn slots are recorded a pass after a held focus or open rest row lets go.
	if (rows.length === 0 || !(focusGone || pinGone)) latch.note();
	const closeRest = () =>
	{
		setOpenRest(null);
		hold.recheckPointer();
	};
	// The time and row key of the last click in the list, for upstream's double-click guard.
	const lastClick = useRef<
	{
		at: number;
		key?: string | undefined;
	}>(
		{
			at: -Infinity,
		},
	);
	const listRef = hold.groupRef;
	// The keys of a keyboard-dismissed row; its focus handoff waits until the dismissal's re-render drops them.
	const pendingFocusKeys = useRef<ReadonlySet<string> | null>(null);
	const onEmptyFocusRef = useRef(onEmptyFocus);
	onEmptyFocusRef.current = onEmptyFocus;
	const rowKeys = rows.map(nextStepRowKey);

	useLayoutEffect(() =>
	{
		const pending = pendingFocusKeys.current;
		if (pending === null || rowKeys.some((key) => pending.has(key))) return;
		pendingFocusKeys.current = null;
		const items = [...(listRef.current?.children ?? [])];
		const last = items.map((li) => li.querySelector<HTMLButtonElement>("button")).findLast(Boolean);
		if (last) last.focus();
		else onEmptyFocusRef.current();
	});
	// The parent unmounts the list with its last row.
	useLayoutEffect(
		() => () =>
		{
			if (pendingFocusKeys.current !== null) onEmptyFocusRef.current();
		},
		[],
	);

	if (rows.length === 0) return null;

	const dismiss = (button: HTMLButtonElement, key: string, candidates: NextStepCandidate[]) =>
	{
		const keyboard = button.matches(":focus-visible");
		pendingFocusKeys.current = keyboard ? new Set([key]) : null;
		latch.forget(key);
		onDismiss(candidates);
		if (!keyboard) requestHomeComposerFocus();
	};

	return (
		<ul
			ref={listRef}
			role="list"
			aria-label="Next steps"
			data-testid="start-card-setup"
			data-start-card-setup=""
			className="flex w-full min-w-0 flex-col empty:hidden"
			onClickCapture={(event) =>
			{
				if (event.detail === 0) return;
				const at = performance.now();
				const target = event.target instanceof Element ? event.target : null;
				if (target === null || !event.currentTarget.contains(target))
				{
					lastClick.current =
					{
						at,
					};
					return;
				}
				const previous = lastClick.current;
				if (
					at - previous.at < CLICK_GUARD_MS &&
					![...event.currentTarget.children].some((li) => li.getAttribute("data-row-key") === previous.key)
				)
				{
					event.stopPropagation();
					return;
				}
				lastClick.current =
				{
					at,
					key: target.closest("li")?.getAttribute("data-row-key") ?? undefined,
				};
			}}
			{...hold.groupProps}
		>
			{rows.map((row) =>
			{
				const candidates = rowCandidates(row);
				const key = nextStepRowKey(row);
				const dismissLabel =
					row.type === "row"
						? (row.candidate.dismissLabel ?? `Dismiss “${row.candidate.title}”`)
						: row.dismissLabel;
				if (row.type === "row" && row.candidate.taken === true)
				{
					return (
						<li key={key} data-row-key={key}>
							<WorktreeTakenRow />
						</li>
					);
				}
				return (
					<li key={key} data-row-key={key}>
						<div className="group/row relative">
							{row.type === "row" ? (
								<StepRowButton
									candidate={row.candidate}
									onOpen={onOpen}
									onTurnOnWorktree={onTurnOnWorktree}
									onPrefill={onPrefill}
									onTurnOnAutoMode={onTurnOnAutoMode}
								/>
							) : (
								<RestRow
									title={row.title}
									rest={row.rest}
									onOpen={onOpen}
									open={openRest === key}
									onOpenChange={(open) =>
									{
										if (open) setOpenRest(key);
										else closeRest();
									}}
									onPopupPointerEnter={hold.groupProps.onPointerLeave}
								/>
							)}
							<span className={DISMISS_SLOT_CLASS}>
								<Tooltip content="Dismiss">
									<button
										type="button"
										data-next-step-dismiss
										aria-label={dismissLabel}
										onClick={(event) =>
										{
											if (row.type === "rest") closeRest();
											dismiss(event.currentTarget, key, candidates);
										}}
										className="pointer-events-auto flex size-6 items-center justify-center rounded-r5 text-primary hover:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus comfortable:size-8 comfortable:rounded-r6"
									>
										<Icon name="X" size="sm" />
									</button>
								</Tooltip>
							</span>
						</div>
					</li>
				);
			})}
		</ul>
	);
}

/**
 * Upstream's pressed "Turn on Worktree" row (`T5`): static, with no hover, tooltip or dismiss, but it keeps its seat.
 */
function WorktreeTakenRow()
{
	return (
		<div
			data-testid="start-card-worktree-apart"
			className="flex h-9 w-full min-w-0 items-center gap-3 rounded-lg ps-3 pe-2 text-start text-body leading-5"
		>
			<span className="min-w-0 flex-1 truncate text-secondary">Worktree is on</span>
			<Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
		</div>
	);
}

/**
 * A next-step row (upstream's `X8`): its icon first when the card copy has one, and upstream's title-over-detail
 * tooltip (or a row's text-only one) lined up with the row's start edge, with a hidden span holding its text that
 * describes the button. A row whose card copy has no tooltip gets neither.
 */
function StepRowButton({
	candidate,
	onOpen,
	onTurnOnWorktree,
	onPrefill,
	onTurnOnAutoMode,
	listed = false,
}: Readonly<
{
	candidate: NextStepCandidate;
	onOpen: (subject: string) => void;
	onTurnOnWorktree?: ((candidate: NextStepCandidate) => void) | undefined;
	onPrefill?: ((candidate: NextStepCandidate) => void) | undefined;
	onTurnOnAutoMode?: ((candidate: NextStepCandidate) => void) | undefined;
	listed?: boolean;
}>)
{
	const titleId = useId();
	const tooltip = nextStepTooltip(candidate);
	const icon = nextStepIcon(candidate);
	const button = (
		<button
			type="button"
			data-testid={`start-card-${candidate.id}`}
			data-next-step-open
			aria-describedby={tooltip === undefined ? undefined : titleId}
			onClick={() =>
			{
				if (candidate.kind === "worktree")
				{
					onTurnOnWorktree?.(candidate);
					requestHomeComposerFocus();
				}
				else if (candidate.kind === "auto-mode")
				{
					// Upstream's `permission.select("auto")`, then `refocus`.
					onTurnOnAutoMode?.(candidate);
					requestHomeComposerFocus();
				}
				else if (candidate.kind === "prefill" && candidate.prefill !== undefined)
				{
					requestHomeComposerPrefill(candidate.prefill);
					onPrefill?.(candidate);
				}
				else
				{
					onOpen(candidate.subject);
				}
			}}
			className={STEP_BUTTON_CLASS}
		>
			{icon !== undefined && <NextStepGlyph name={icon} />}
			<StepLine candidate={candidate} listed={listed} />
			{!listed && <StepSpacer />}
		</button>
	);
	if (tooltip === undefined) return button;
	return (
		<>
			<Tooltip
				content={tooltip.content}
				detail={tooltip.detail}
				side="top"
				align="start"
				stacked
				describeAnchor={false}
				markOpen
				className="w-full"
			>
				{button}
			</Tooltip>
			<span id={titleId} hidden>
				{tooltip.text}
			</span>
		</>
	);
}

/**
 * The "Claude is waiting in N more sessions" row: a caret trigger whose popup, anchored bottom/start and at least as
 * wide as the row, lists the folded sessions as plain rows (no "Waiting", no dismiss). Opening one closes the popup.
 */
function RestRow({
	title,
	rest,
	onOpen,
	open,
	onOpenChange,
	onPopupPointerEnter,
}: Readonly<
{
	title: string;
	rest: readonly NextStepCandidate[];
	onOpen: (subject: string) => void;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Entering the portalled popup counts as leaving the list, like upstream. */
	onPopupPointerEnter: () => void;
}>)
{
	const openListed = (subject: string) =>
	{
		onOpenChange(false);
		onOpen(subject);
	};
	return (
		<PopoverRoot
			open={open}
			onOpenChange={(next) =>
			{
				onOpenChange(next);
			}}
		>
			<PopoverTrigger data-testid="start-card-blocked-sessions" data-next-step-open className={STEP_BUTTON_CLASS}>
				<NextStepGlyph name="Chat" />
				<span className="flex min-w-0 flex-1 items-center gap-1">
					<span className="flex h-5 min-w-0 items-baseline gap-x-2 overflow-hidden whitespace-nowrap flex-wrap flex-1 justify-between">
						<span className={`min-w-0 max-w-full truncate ${STEP_INK_CLASS}`}>{title}</span>
					</span>
					<ChevronDown aria-hidden="true" className={STEP_CARET_CLASS} />
				</span>
				<StepSpacer />
			</PopoverTrigger>
			<PopoverContent
				side="bottom"
				align="start"
				sideOffset={6}
				onPointerEnter={onPopupPointerEnter}
				className="max-h-[var(--available-height)] min-w-[var(--anchor-width)] max-w-[min(26rem,90vw)] rounded-r7 bg-surface-3 shadow-[var(--menu-shadow)] break-words outline-none"
			>
				<div className={POPOVER_SCROLL_BODY_CLASS}>
					<ul role="list" className="flex flex-col gap-0.5 p-1">
						{rest.map((candidate) =>
						{
							const key = nextStepCandidateKey(candidate);
							return (
								<li key={key} data-row-key={key} className="group/row relative">
									<StepRowButton candidate={candidate} onOpen={openListed} listed />
								</li>
							);
						})}
					</ul>
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}

/**
 * Upstream's quiet-start rows (`data-testid="quiet-start-rows"`) under the home composer's env row: the Next steps list
 * bound to the shared home launch folder. Upstream dropped the start card's Recent folders list; the env row's picker
 * keeps the folder choice.
 */
export function HomeQuietStartRows({
	nextSteps,
}: Readonly<
{
	nextSteps?: NextStepsListProps | undefined;
}>)
{
	const {selected} = useHomeLaunchFolder();
	const {takeFromRow} = useHomeWorktree();
	const {markUsed} = useHomeDraftUsed();
	const {setPermissionMode} = useHomeLaunchOptions(selected?.projectPath);
	const {remember} = useFolderModeMemory(selected?.projectPath);
	return (
		<div
			data-testid="quiet-start-rows"
			data-quiet-rows=""
			className="transition-opacity duration-base motion-reduce:transition-none"
		>
			{nextSteps !== undefined && nextSteps.rows.length > 0 && (
				<NextStepsList
					{...nextSteps}
					onTurnOnWorktree={(candidate) =>
					{
						takeFromRow(candidate.subject);
					}}
					onPrefill={(candidate) =>
					{
						markUsed(nextStepKey(candidate));
					}}
					// Upstream's `permission.select("auto")`, the same pick as the chin's Mode menu.
					onTurnOnAutoMode={() =>
					{
						remember("auto");
						setPermissionMode("auto");
					}}
				/>
			)}
		</div>
	);
}
