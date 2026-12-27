import
{
	Archive,
	ArrowDown,
	ArrowRight,
	ArrowUp,
	ArrowUpRight,
	Bot,
	Calendar,
	ChartColumn,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronUp,
	CircleAlert,
	CircleCheck,
	CircleDashed,
	CircleEllipsis,
	CircleX,
	Clapperboard,
	CloudOff,
	CodeXml,
	Copy,
	CornerDownLeft,
	createLucideIcon,
	Database,
	Download,
	Ellipsis,
	Expand,
	Eye,
	EyeOff,
	File,
	FileDiff,
	Files,
	FoldVertical,
	Folder,
	GitBranch,
	GitCommitHorizontal,
	GitMerge,
	GitMergeConflict,
	GitPullRequest,
	GitPullRequestArrow,
	GitPullRequestClosed,
	GitPullRequestDraft,
	Globe,
	Image,
	Info,
	Laptop,
	type LucideIcon,
	type LucideProps,
	MapPin,
	MessageSquare,
	MessageSquarePlus,
	MessagesSquare,
	Palette,
	PanelBottom,
	PanelLeft,
	PanelRight,
	PanelTop,
	Paperclip,
	Pencil,
	Play,
	Plus,
	Presentation,
	RotateCcw,
	RotateCw,
	ScanSearch,
	Scroll,
	Search,
	Settings,
	Shapes,
	Sheet,
	ShieldCheck,
	ShieldLock,
	Shrink,
	Square,
	SquareArrowOutUpRight,
	StickyNote,
	Trash2,
	TriangleAlert,
	Workflow,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import {createElement, type ComponentType} from "react";

import type {AnthropiconName} from "./anthropicon-names";

/*
 * The lucide stand-in for each Anthropicons glyph the app draws. Only the drawings differ from upstream:
 * `Icon` copies the size, stroke, mirror and rotate contract around them. Every entry ships in the cold
 * bundle wherever `Icon` is used, so add a name only when a surface starts drawing it.
 */
export const ICON_GLYPHS =
{
	Add: Plus,
	Agent: Bot,
	AgentsSimple: Bot,
	Animation: Clapperboard,
	Archive,
	Artifacts: Shapes,
	ArrowClockwise: RotateCw,
	ArrowCounterClockwise: RotateCcw,
	ArrowOutSquare: SquareArrowOutUpRight,
	ArrowReturn: CornerDownLeft,
	ArrowDown,
	ArrowRight,
	ArrowUp,
	ArrowUpRight,
	Attachment: Paperclip,
	CaretDown: ChevronDown,
	ChatAdd: MessageSquarePlus,
	ChatSimple: MessageSquare,
	Chats: MessagesSquare,
	CaretLeft: ChevronLeft,
	CaretRight: ChevronRight,
	Calendar,
	CaretUp: ChevronUp,
	ChangesPlusMinus: FileDiff,
	Chart: ChartColumn,
	Check,
	CheckCircle: CircleCheck,
	CloudSlash: CloudOff,
	Code: CodeXml,
	Collapse: Shrink,
	Compact: FoldVertical,
	Computer: Laptop,
	Copy,
	Database,
	Diagram: Workflow,
	DotsCircle: CircleEllipsis,
	DotsHorizontal: Ellipsis,
	Download,
	Edit: Pencil,
	Expand,
	Eye,
	EyeSlash: EyeOff,
	File,
	Files,
	Folder,
	GitBranch,
	GitCommit: GitCommitHorizontal,
	GitMerge,
	GitMergeConflict,
	GitMergeQueue: GitPullRequestArrow,
	GitMergedSimple: GitMerge,
	GitPullRequest,
	GitPullRequestClosed,
	GitPullRequestDraft,
	Globe,
	Image,
	Info,
	Laptop,
	LockShield: ShieldLock,
	MapPin,
	Note: StickyNote,
	ObjectMagnifier: ScanSearch,
	PaneBottom: PanelBottom,
	PaneLeft: PanelLeft,
	PaneRight: PanelRight,
	PaneTop: PanelTop,
	Palette,
	Placeholder: CircleDashed,
	Play,
	Scroll,
	Search,
	Settings,
	Shapes,
	SidebarRight: PanelRight,
	Slides: Presentation,
	Spreadsheet: Sheet,
	Stop: Square,
	Trash: Trash2,
	Trust: ShieldCheck,
	Warning: TriangleAlert,
	WarningCircle: CircleAlert,
	X,
	XCircle: CircleX,
	ZoomIn,
	ZoomOut,
} satisfies Partial<Record<AnthropiconName, LucideIcon>>;

type GlyphProps = Omit<LucideProps, "ref">;

/** Strips lucide's sizing props so a hand-drawn svg takes only the shared attributes. */
function svgAttributes({size: _size, strokeWidth: _stroke, ...rest}: GlyphProps)
{
	return rest;
}

/** Upstream's `StopFilled`: a filled rounded square about 12px inside the 20px icon box. */
function StopFilled(props: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 20 20",
			...svgAttributes(props),
		},
		createElement(
			"rect",
			{
				x: 4,
				y: 4,
				width: 12,
				height: 12,
				rx: 2.5,
				fill: "currentColor",
			},
		),
	);
}

/** Upstream's `CheckCircleFilled`: a solid disc with the check knocked out. */
function CheckCircleFilled(props: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 24 24",
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				fill: "currentColor",
				fillRule: "evenodd",
				d: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.7 7.7a1 1 0 0 0-1.4-1.4L11 12.6l-2.3-2.3a1 1 0 1 0-1.4 1.4l3 3a1 1 0 0 0 1.4 0l5-5Z",
			},
		),
	);
}

/** Upstream's `WarningFilled` (Anthropicons U+F082 under KH()): a filled triangle with a cut-out exclamation mark. */
export const WARNING_FILLED_PATH =
	"M8.48 2.88a1.75 1.75 0 0 1 3.04 0l6.27 11.1a1.75 1.75 0 0 1-1.52 2.62H3.73a1.75 1.75 0 0 1-1.52-2.62zM9.25 7.25a.75.75 0 0 1 1.5 0v3.5a.75.75 0 0 1-1.5 0zM10 12.6a.9.9 0 1 1 0 1.8.9.9 0 1 1 0-1.8z";

function WarningFilled(props: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 20 20",
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				fill: "currentColor",
				fillRule: "evenodd",
				d: WARNING_FILLED_PATH,
			},
		),
	);
}

/** Upstream's `CaretRightFilled`: a filled right-pointing triangle (the sidebar group caret). */
function CaretRightFilled(props: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 14 14",
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				fill: "currentColor",
				d: "M5 3.4v7.2c0 .42.48.65.81.39l4.5-3.6a.5.5 0 0 0 0-.78l-4.5-3.6A.5.5 0 0 0 5 3.4Z",
			},
		),
	);
}

/** Upstream's `CaretDownFilled`: CaretRightFilled's triangle pointing down (the cds Banner details caret). */
function CaretDownFilled(props: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 14 14",
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				fill: "currentColor",
				d: "M3.4 5h7.2c.42 0 .65.48.39.81l-3.6 4.5a.5.5 0 0 1-.78 0l-3.6-4.5A.5.5 0 0 1 3.4 5Z",
			},
		),
	);
}

/**
 * Upstream's `CaretDownSmall` (Anthropicons U+F003): a short down chevron drawn well inside the box,
 * smaller than `CaretDown`. Stroked at the Icon's scaled width like a lucide glyph.
 */
function CaretDownSmall({strokeWidth, ...props}: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			strokeWidth,
			strokeLinecap: "round",
			strokeLinejoin: "round",
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				d: "M7.8 9.9 12 14.1l4.2-4.2",
			},
		),
	);
}

/** Glyphs lucide has no match for (upstream `_m`'s `*Filled` set and `CaretDownSmall`), drawn locally. */
/**
 * Upstream's `Reorder` (Anthropicons U+E0CF): three horizontal bars, measured live in a 16px box at x 2→14 and
 * y ≈ 3.2 / 8 / 12.8, scaled to the 24-unit box and stroked at the Icon's width.
 */
function Reorder({strokeWidth, ...props}: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			strokeWidth,
			strokeLinecap: "round",
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				d: "M3 4.8h18M3 12h18M3 19.2h18",
			},
		),
	);
}

/**
 * Upstream's `UsageGauge*` dial, redrawn as strokes on the Anthropicons glyphs' measured geometry (U+E12F/U+E130,
 * re-measured 2026-11-23): a 266° arc of radius 8.86 open at the bottom, a filled hub at (12, 13.2), and a 4.34-long
 * needle at the angle the name gives. The font's own outlines are not copied: it carries no redistribution license.
 */
function usageGauge(needle: string)
{
	return function UsageGauge({strokeWidth, ...props}: GlyphProps)
	{
		return createElement(
			"svg",
			{
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth,
				strokeLinecap: "round",
				strokeLinejoin: "round",
				...svgAttributes(props),
			},
			createElement(
				"path",
				{
					d: "M5.94 19.66a8.86 8.86 0 1 1 12.12 0",
				},
			),
			createElement(
				"path",
				{
					d: needle,
				},
			),
			createElement(
				"path",
				{
					d: "M13.15 13.2a1.15 1.15 0 1 1-2.3 0 1.15 1.15 0 0 1 2.3 0Z",
					fill: "currentColor",
					stroke: "none",
				},
			),
		);
	};
}

/** Upstream's `ProgressQuarter`: a ring with its first quarter filled. */
function ProgressQuarter({strokeWidth, ...props}: GlyphProps)
{
	return createElement(
		"svg",
		{
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			strokeWidth,
			...svgAttributes(props),
		},
		createElement(
			"path",
			{
				d: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
			},
		),
		createElement(
			"path",
			{
				d: "M12 6a6 6 0 0 1 6 6h-6Z",
				fill: "currentColor",
				stroke: "none",
			},
		),
	);
}

/** Upstream's `UsageGaugeMiddle` (approaching a limit): the needle straight up. */
const UsageGaugeMiddle = usageGauge("M12 13.2V8.86");

/** Upstream's `UsageGaugeHigh` (limit reached): the needle 30° below horizontal, toward the dial's high end. */
const UsageGaugeHigh = usageGauge("m12 13.2 3.76 2.17");

/** Upstream's `ArrowSplitRight`: lucide's Split, whose branches point up, redrawn pointing right. */
const ArrowSplitRight = createLucideIcon("arrow-split-right", [
	[
		"path",
		{
			d: "M21 16v5h-5",
			key: "lower-head",
		},
	],
	[
		"path",
		{
			d: "M21 8V3h-5",
			key: "upper-head",
		},
	],
	[
		"path",
		{
			d: "M2 12h8.3a4 4 0 0 0 2.872-1.172L21 3",
			key: "upper-branch",
		},
	],
	[
		"path",
		{
			d: "m15 15 6 6",
			key: "lower-branch",
		},
	],
]);

export const DRAWN_GLYPHS =
{
	ArrowSplitRight,
	CaretDownFilled,
	CaretDownSmall,
	CaretRightFilled,
	CheckCircleFilled,
	ProgressQuarter,
	Reorder,
	StopFilled,
	UsageGaugeHigh,
	UsageGaugeMiddle,
	WarningFilled,
} satisfies Partial<Record<AnthropiconName, ComponentType<GlyphProps>>>;

/** Upstream `Cb`: the names that flip under `dir=rtl`. */
export const ICON_MIRRORED: ReadonlySet<AnthropiconName> = new Set<AnthropiconName>([
	"ArrowInSquare",
	"ArrowLeft",
	"ArrowLeftCircle",
	"ArrowOutSquare",
	"ArrowReturn",
	"ArrowRight",
	"ArrowRightCircle",
	"ArrowSplitRight",
	"ArrowUpRight",
	"CaretLeft",
	"CaretRight",
	"Logout",
	"PaperPlane",
	"ArrowBendUpRight",
	"ArrowDownLeft",
	"ArrowDownRight",
	"ArrowUpLeft",
	"ArrowBendUpLeft",
	"CaretRightFilled",
	"CaretLeftDouble",
	"CaretRightDouble",
	"Reply",
]);
