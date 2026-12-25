import {Icon} from "./ui/icon";

/** The inside of upstream's failed cds tile: an Image glyph over its danger line. The tile around it is `relative`. */
export function FailedImageNotice()
{
	return (
		<>
			<span
				aria-hidden
				className="pointer-events-none absolute inset-0 flex items-center justify-center text-ink-muted opacity-50"
			>
				<Icon name="Image" size="lg" />
			</span>
			<span className="absolute inset-x-0 bottom-0 rounded-b-card-xs bg-surface-1 px-sm py-xs text-caption font-normal text-danger select-none">
				<span className="line-clamp-2 break-words [overflow-wrap:anywhere]">This image can’t be shown.</span>
			</span>
		</>
	);
}
