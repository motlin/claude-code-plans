/**
 * Upstream shared-frame `js` (the styled cds Dialog.Popup): the popup gets `_z="[--cds-pad-xl:var(--cds-pad-lg)]"`
 * (16px) and `data-cds-fizzy`. Each pad is a literal class Tailwind can see.
 */
export const DIALOG_PAD =
{
	popup:
	{
		"data-cds": "Dialog",
		"data-cds-fizzy": "",
	},
	p: "p-4",
	mx: "-mx-4",
	mb: "-mb-4",
	mt: "-mt-4",
	px: "px-4",
	pb: "pb-4",
	scrollMb: "last:scroll-mb-4",
	maxHList: "max-h-[calc(50vh+16px)]",
	/** upstream yB: m-[var(--cds-ring-inner)] (0 light, 1px dark) */
	ring: "m-[var(--ring-inner)]",
} as const;

/** Upstream `RQ` (Dialog.Footer): `mt-pad-lg` (16px). */
export const DIALOG_FOOTER_CLASS = "mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end";

/** Upstream Dialog.Footer `align="between"`: Cancel at the start, the other actions together at the end. */
export const DIALOG_FOOTER_BETWEEN_CLASS = "mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between";
