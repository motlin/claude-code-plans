import {useQueryClient} from "@tanstack/react-query";
import {useEffect} from "react";

import {autoDefaultOfferQueryOptions, postAutoDefaultOffer} from "../lib/api/auto-default-offer";
import {ExternalTextLink} from "./external-text-link";
import {AUTO_MODE_BODY, PERMISSION_MODES_URL} from "./home/auto-default-dialog-views";

/** Upstream `VZ`: the sessions whose notice was marked seen, so a remount never marks it again. */
const markedSeen = new Set<string>();

/** Upstream `HZ` for `fallback_notice`: this session is in Auto because Auto is the CLI's default. */
export function AutoModeDefaultNotice({sessionId}: {sessionId: string})
{
	const queryClient = useQueryClient();
	useEffect(() =>
	{
		if (markedSeen.has(sessionId)) return;
		markedSeen.add(sessionId);
		postAutoDefaultOffer(
			{
				surface: "notice",
			},
		)
			.then((stored) => queryClient.setQueryData(autoDefaultOfferQueryOptions.queryKey, stored))
			.catch(() =>
			{
				// Not recorded: the CLI or a later launch shows the notice again.
			});
	}, [sessionId, queryClient]);
	return (
		<div className="flex flex-col gap-0.5">
			<span className="text-body-semibold text-primary">
				Auto mode is now Claude Code&apos;s default permission mode.
			</span>
			<span className="text-body text-secondary">{AUTO_MODE_BODY}</span>
			<ExternalTextLink href={PERMISSION_MODES_URL} rel="noopener" className="text-body text-secondary">
				code.claude.com/docs/en/permission-modes
			</ExternalTextLink>
		</div>
	);
}
