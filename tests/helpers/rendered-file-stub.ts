import {type RefObject, useLayoutEffect, useRef} from "react";

export interface FileStubOptions
{
	onPostRender?: (node: HTMLElement, instance: undefined, phase: "mount") => unknown;
}

/**
 * For a pierre `File` stub: reports `onPostRender` once the stub's element is drawn, as pierre does after
 * highlighting, so `CodeTile` drops the held text it shows until then. Attach the returned ref to the stub's element.
 */
export function useReportRendered(options: FileStubOptions | undefined): RefObject<HTMLElement | null>
{
	const ref = useRef<HTMLElement>(null);
	useLayoutEffect(() =>
	{
		if (ref.current) options?.onPostRender?.(ref.current, undefined, "mount");
	}, [options]);
	return ref;
}
