import type {LucideIcon} from "lucide-react";

const SIZE_CLASS =
{
	/** The unified Plugins page's rows (c9065ba93): 28px tile, radius 8. */
	sm: "size-7 rounded-r6",
	/** List rows: 36px tile, radius 8. */
	md: "size-9 rounded-r6",
	/** Discover cards: 48px tile, radius 8. */
	card: "size-12 rounded-r6",
	/** Detail headers: 44px tile, radius 12. */
	lg: "size-11 rounded-card",
} as const;

/** Upstream's glyph is 20px everywhere but the Discover card (26px) and the unified Plugins rows (18px). */
const GLYPH_CLASS =
{
	sm: "size-[18px]",
	md: "size-5",
	card: "size-[26px]",
	lg: "size-5",
} as const satisfies Record<keyof typeof SIZE_CLASS, string>;

export type IconTileSize = keyof typeof SIZE_CLASS;

interface IconTileProps
{
	icon: LucideIcon;
	size?: IconTileSize;
}

/** Upstream `tabbed-list-icon-tile`: bordered surface-0 square holding a 20px glyph. */
export function IconTile({icon: Icon, size = "md"}: IconTileProps)
{
	return (
		<div
			aria-hidden="true"
			data-testid="customize-icon-tile"
			className={`flex shrink-0 items-center justify-center border border-border bg-surface-0 text-muted-as-secondary ${SIZE_CLASS[size]}`}
		>
			<Icon className={GLYPH_CLASS[size]} />
		</div>
	);
}
