const SEPARATOR_CLASS =
	"shrink-0 bg-border forced-colors:bg-[color:CanvasText] h-px w-stretch in-data-[cds-popup]:bg-[color:var(--cds-border-line-muted,var(--cds-border))]";

/** Upstream's horizontal cds Separator: a 1px rule, decorative to assistive tech. */
export function Separator()
{
	return (
		<div
			data-orientation="horizontal"
			role="separator"
			aria-orientation="horizontal"
			aria-hidden="true"
			data-cds="Separator"
			className={SEPARATOR_CLASS}
		/>
	);
}
