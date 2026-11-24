import type {ReactNode} from "react";

function LabelText({label, count}: {label: string; count: number | null})
{
	return (
		<span>
			{label}
			{count !== null && (
				<>
					{" "}
					<span className="text-muted-as-secondary">· {count}</span>
				</>
			)}
		</span>
	);
}

/**
 * A tab's label with its optional " · N" count in upstream's muted-as-secondary: the visible copy sits
 * absolutely over an invisible medium-weight sizer, so the tab's width never shifts between weights.
 */
export function DetailTabLabel({label, count = null}: {label: string; count?: number | null})
{
	return (
		<>
			<span className="absolute inline-flex items-center gap-1.5">
				<LabelText label={label} count={count} />
			</span>
			<span aria-hidden="true" className="invisible inline-flex items-center gap-1.5 font-medium">
				<LabelText label={label} count={count} />
			</span>
		</>
	);
}

/** Upstream's detail tab strip: a hidden-scrollbar horizontal scroller around the `NavigationTabs` underline nav. */
export function DetailTabs({label, children}: {label: string; children: ReactNode})
{
	return (
		<div className="-m-1 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
			<nav
				aria-label={label}
				data-cds="NavigationTabs"
				data-orientation="horizontal"
				className="flex w-max min-w-full items-end gap-[2px] border-b border-border font-sans"
			>
				{children}
			</nav>
		</div>
	);
}
