import {FILE_TYPE_ICON_SIZE_PX, type FileTypeIconSize} from "./file-type-icon-size";
import {LazyFileTypeIcon} from "./lazy-file-type-icon";
import {Icon} from "./ui/icon";

/** Upstream `L`: the glyph centred over the hidden `@`, out of flow so it adds no width. */
const GLYPH_CLASS = "absolute inset-y-0 start-1/2 my-auto -translate-x-1/2";

/**
 * A mention's text with its `@` kept in the DOM but invisible (so copy keeps `@path`) and the file or folder
 * glyph drawn over it at `size`. `anchorClassName` spaces the `@` from what surrounds it.
 */
export function MentionGlyphText({
	text,
	target,
	folder,
	size,
	anchorClassName = "relative",
}: {
	/** The mention as written, `@` first, quotes included. */
	text: string;
	/** The path it names; its file name picks the glyph. */
	target: string;
	folder: boolean;
	size: FileTypeIconSize;
	anchorClassName?: string;
})
{
	const px = `${FILE_TYPE_ICON_SIZE_PX[size]}px`;
	return (
		<>
			<span className={anchorClassName}>
				{folder ? (
					<Icon
						name="Folder"
						size={size}
						className={GLYPH_CLASS}
						style={
						{
							width: px,
							height: px,
						}}
					/>
				) : (
					<LazyFileTypeIcon fileName={target} size={size} className={GLYPH_CLASS} />
				)}
				<span className="opacity-0">{text[0]}</span>
			</span>
			{text.slice(1)}
		</>
	);
}
