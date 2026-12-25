import {CatchBoundary} from "@tanstack/react-router";
import {Suspense, use} from "react";
import type {CommandPaletteProps} from "./command-palette";
import {loadCommandPalette, loadedCommandPalette} from "./command-palette-loader";
import {PaletteLoadingShell} from "./palette-loading-shell";
import {LayerDepthContext, useDepthOverOpenDialogs} from "./ui/layer-depth";

/**
 * Suspends only while the module downloads, so once loaded it renders in the same pass, like a static import. use()
 * runs on every render: the download tags itself fulfilled, so a loaded module returns synchronously.
 */
export function PaletteLoader(props: CommandPaletteProps)
{
	const Palette = use(loadCommandPalette()).CommandPalette;
	return <Palette {...props} />;
}

/**
 * Mounts the palette from its first open on; until then a closed palette renders nothing. While its module
 * downloads, the dialog shell and a view-shaped skeleton stand in (upstream's `loading: () => v8`). ⌘K also works
 * inside dialogs, so the palette takes the layer of the deepest one open instead of drawing under it.
 */
export function DeferredCommandPalette(props: CommandPaletteProps)
{
	const depth = useDepthOverOpenDialogs(props.open);
	if (loadedCommandPalette() === undefined && !props.open) return null;
	return (
		<LayerDepthContext value={depth}>
			<CatchBoundary getResetKey={() => String(props.open)} errorComponent={() => null}>
				<Suspense
					fallback={
						<PaletteLoadingShell
							open={props.open}
							onOpenChange={props.onOpenChange}
							mode={props.mode ?? "search"}
						/>
					}
				>
					<PaletteLoader {...props} />
				</Suspense>
			</CatchBoundary>
		</LayerDepthContext>
	);
}
