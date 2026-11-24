/** A detail tab's per-state props, in TanStack `Link`'s `activeProps` / `inactiveProps` shape. */
export type DetailTabStateProps =
{
	className: string;
	"data-active"?: "true";
};

/**
 * Upstream `NavigationTabs` underline tab: `h-control` tall, `px-md`, text-primary ink (the fizzy
 * `--cds-text-muted` override), rounded top, `--cds-solid-primary` underline and medium weight when current,
 * regular control weight, a transparent underline and the ghost pressed fill when not. The transparent border
 * stays out of the shared classes: Tailwind orders `.border-transparent` after the arbitrary border color, so
 * a current tab carrying both paints no underline.
 */
export const DETAIL_TAB_PROPS =
{
	className:
		"relative -mb-px inline-flex h-control shrink-0 items-center justify-center whitespace-nowrap select-none rounded-t border-b-2 bg-transparent px-3 text-body text-primary no-underline transition-shadow duration-fast hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus",
	"data-cds-tab-variant": "underline",
	activeProps:
	{
		className: "font-medium border-[color:var(--cds-solid-primary)]",
		"data-active": "true",
	} satisfies DetailTabStateProps,
	inactiveProps:
	{
		className: "font-control-regular border-transparent active:bg-fill-ghost-hover",
	} satisfies DetailTabStateProps,
} as const;
