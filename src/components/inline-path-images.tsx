import type {SentFile} from "../lib/prompt-parts";
import {extractInlineImagePaths, isPathInsideAllowedImageRoot} from "./inline-image-paths";
import type {AttachedImage} from "./user-attachments";

const IMAGE_FILE_NAME = /\.(?:png|jpe?g|webp|gif)$/i;

/**
 * The images a prompt references by absolute path inside an allowed root, served by the byte endpoint: the files it
 * leads with, then the paths in its text. The leading files that are not such an image come back undrawn.
 */
export function inlinePathImages(
	text: string,
	files: readonly SentFile[],
	allowedRoots: readonly string[],
):
{
	images: AttachedImage[];
	undrawnFiles: SentFile[];
}
{
	const isAllowed = (path: string) => isPathInsideAllowedImageRoot(path, allowedRoots);
	const isDrawn = (path: string | null): path is string =>
		path !== null && IMAGE_FILE_NAME.test(path) && isAllowed(path);
	const paths = new Set([
		...files.map(({path}) => path).filter(isDrawn),
		...extractInlineImagePaths(text).filter(isAllowed),
	]);
	return {
		images: [...paths].map((path) => (
		{
			key: `path:${path}`,
			src: `/api/image?path=${encodeURIComponent(path)}`,
			label: `Referenced file ${path}`,
			path,
		})),
		undrawnFiles: files.filter(({path}) => !isDrawn(path)),
	};
}
