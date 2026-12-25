import {lazy} from "react";

/** The preview a tile or quote row opens, loaded only then, which keeps its dialog out of the composer chunks. */
export const LazyTextPreviewDialog = lazy(async () =>
	import("./text-preview-dialog").then((module) => (
	{
		default: module.TextPreviewDialog,
	})),
);
