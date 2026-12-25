import {useQuery} from "@tanstack/react-query";

import {hookStatusQueryOptions} from "../../lib/api/hooks";
import type {PaneKind} from "../../lib/pane-layout";
import {fileBaseName} from "../files/mention-path";
import {usePaneFile} from "./pane-host-context";

/** Upstream `St`: a file name longer than this stands alone on the face. */
const LABELLED_NAME_MAX_LENGTH = 12;

/** Upstream `St`'s full label, which is also the composer's placeholder. */
export function boxFileLabel(path: string): string
{
	return `Ask Claude about ${fileBaseName(path)}`;
}

/**
 * The file the message box names while it floats over `kind`. Only the panes-in-view hook tells Claude the file, so
 * without that hook, or until its status is known, there is none.
 */
export function useBoxFile(kind: PaneKind | null): string | null
{
	const file = usePaneFile(kind);
	const {data: hookStatus} = useQuery(
		{
			...hookStatusQueryOptions,
			enabled: file !== null,
		},
	);
	const claudeIsTold = hookStatus?.features.some(({id, state}) => id === "panesInView" && state === "on") === true;
	return claudeIsTold ? file : null;
}

/** The idle pill's label. */
export function boxFaceLabel(path: string | null): string
{
	if (path === null) return "Ask Claude";
	const name = fileBaseName(path);
	return name.length > LABELLED_NAME_MAX_LENGTH ? name : boxFileLabel(path);
}
