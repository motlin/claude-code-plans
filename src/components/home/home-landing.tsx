import {useQuery} from "@tanstack/react-query";
import type {ReactNode} from "react";

import {localAccountQueryOptions} from "../../lib/api/local-account";
import {TileHost} from "../panes/tile-host";
import {HomeLaunchFolderProvider} from "./launch-folder-provider";
import {HomePage} from "./home-page";
import {HomeQuietStartRows} from "./start-card";
import {useHomeNextSteps} from "./use-home-next-steps";

/**
 * The home page body: upstream's bare /code quiet start, the "What’s up next, <name>?" greeting over the centred
 * composer and its env row, with the quiet-start rows (Next steps) under them; the composer and the rows share one
 * launch folder. Upstream's bare /code renders the draft as the lone chat tile of the session tiles host, so this does
 * too: no panes, no saved layout.
 */
export function HomeLanding({
	dock,
}: Readonly<
{
	dock?: ReactNode;
}>)
{
	return (
		<HomeLaunchFolderProvider>
			<TileHost sessionId={null} wideTitleRow={null}>
				<HomeLandingBody dock={dock} />
			</TileHost>
		</HomeLaunchFolderProvider>
	);
}

/** Inside the provider, so Next steps reads the composer's launch folder and Worktree state. */
function HomeLandingBody({
	dock,
}: Readonly<
{
	dock?: ReactNode;
}>)
{
	const nextSteps = useHomeNextSteps();

	return (
		<HomePage greeting={<QuietGreeting />} dock={dock}>
			<div data-home-action-center data-perf-ready={nextSteps === undefined ? undefined : ""}>
				<HomeQuietStartRows nextSteps={nextSteps} />
			</div>
		</HomePage>
	);
}

/**
 * Upstream's quiet-start greeting (`data-quiet-greeting`): "What’s up next, <name>?" in the voice face, centred and
 * bottom-aligned in the head 24px over the composer, hidden once the head is 6.4rem tall or less. Without an account
 * name it asks "What’s up next?".
 */
function QuietGreeting()
{
	const {data: account} = useQuery(localAccountQueryOptions);
	return (
		<div data-quiet-greeting="" className="h-full [container:code-head_/_size]">
			<div className="flex h-full flex-col justify-end pb-[max(1.5rem,1.4*var(--bar-line-height,0px))] [@container_code-head_(max-height:6.4rem)]:hidden">
				<div className="flex min-h-0 flex-wrap content-start justify-center gap-y-9">
					<div className="mx-24 max-w-full shrink-0">
						<div data-greeting-seat="" className="flex w-full items-end justify-center">
							<div
								data-greeting-line=""
								className="text-primary text-balance text-center wrap-anywhere font-voice font-[360] text-[clamp(1.5rem,1.15rem+1vw,2rem)] leading-[1.2] dark:[font-variation-settings:'wght'_320]"
							>
								<span data-new-page-greeting-text="" className="select-none">
									{account === undefined ? "What’s up next?" : `What’s up next, ${account.name}?`}
								</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
