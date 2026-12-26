import {type ReactNode, useState} from "react";

import type {SessionDiffFile} from "../../lib/api/session-diff";
import {ChangesImageDialog, type ViewedImage} from "./changes-image-dialog";

/**
 * Upstream c44d00c7f `ol`: opens a changed image's Before/After dialog, and closes it when the session or diff scope
 * changes. `viewImage` is undefined without a session to read the images from.
 */
export function useChangesImageDialog(
	sessionId: string | undefined,
	scopeKey: string,
	repo: string | undefined,
):
{
	viewImage: ((file: SessionDiffFile) => void) | undefined;
	dialog: ReactNode;
}
{
	const [viewed, setViewed] = useState<ViewedImage | null>(null);
	const close = () =>
	{
		setViewed(
			(previous) =>
				previous &&
				{
					...previous,
					open: false,
				},
		);
	};
	if (viewed?.open === true && (viewed.sessionId !== sessionId || viewed.scopeKey !== scopeKey)) close();
	return {
		viewImage:
			sessionId === undefined
				? undefined
				: (file) =>
					{
						setViewed(
							{
								file,
								sessionId,
								scopeKey,
								repo,
								open: true,
							},
						);
					},
		dialog: viewed && (
			<ChangesImageDialog
				viewed={viewed}
				onClose={close}
				onClosed={() =>
				{
					setViewed((previous) => (previous?.open === true ? previous : null));
				}}
			/>
		),
	};
}
