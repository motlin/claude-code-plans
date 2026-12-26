/** Upstream `xf`'s Show more / Show less toggle (`B`), under a list that shows a page of its rows at a time. */
export function ShowMoreButton({expanded, onToggle}: {expanded: boolean; onToggle: () => void})
{
	return (
		<button
			type="button"
			aria-expanded={expanded}
			onKeyDown={(event) =>
			{
				if (event.key === "Enter" && event.repeat) event.preventDefault();
			}}
			onClick={onToggle}
			className="flex min-h-6.5 w-full min-w-0 cursor-pointer items-center rounded px-p5 text-start text-muted-as-secondary hover:text-primary focus-visible:shadow-focus focus-visible:outline-hidden"
		>
			<span className="min-w-0 truncate">{expanded ? "Show less" : "Show more"}</span>
		</button>
	);
}
