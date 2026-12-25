import {act} from "@testing-library/react";
import {vi} from "vite-plus/test";

/**
 * Loads the lazy chunks just asked for and shows them. React holds a chunk back until 300ms after the last fallback it
 * drew, but not inside `act`, so a findBy/waitFor alone waits that out on the wall clock.
 */
export async function showLazyChunks(): Promise<void>
{
	await act(async () =>
	{
		await vi.dynamicImportSettled();
	});
}
