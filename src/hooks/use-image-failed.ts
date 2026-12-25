import {type SyntheticEvent, useCallback, useState} from "react";

/**
 * Whether the image at `src` can't be drawn; a new `src` starts over. An `error` counts only when the image is
 * `complete` with no natural width. The ref catches a server-rendered image that failed before React was listening:
 * as upstream's `Og`, `decode()` tells it from an SVG with no natural size.
 */
export function useImageFailed(src: string)
{
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const ref = useCallback(
		(image: HTMLImageElement | null) =>
		{
			if (image === null || !image.complete || image.naturalWidth > 0) return;
			image.decode().catch(() =>
			{
				setFailedSrc(src);
			});
		},
		[src],
	);
	const onError = (event: SyntheticEvent<HTMLImageElement>) =>
	{
		const {complete, naturalWidth} = event.currentTarget;
		if (complete && naturalWidth === 0) setFailedSrc(src);
	};
	return {
		failed: failedSrc === src,
		ref,
		onError,
	};
}
