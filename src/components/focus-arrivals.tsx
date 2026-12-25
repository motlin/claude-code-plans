import type {ReactNode} from "react";

import {assertNever} from "../lib/assert-never";
import type {FocusArrival} from "../lib/focus-view";
import {gitCommitKindLabels, gitPrActionLabels} from "../lib/schema-choices";
import {ExternalTextLink} from "./external-text-link";
import {Icon, type IconName} from "./ui/icon";

function Reference({children}: {children: string})
{
	return (
		<bdi dir="ltr" className="font-mono-ui text-code">
			{children}
		</bdi>
	);
}

function PullRequest({number, href}: {number: number; href: string | undefined})
{
	const label = (
		<bdi dir="ltr" title={href}>
			#{number}
		</bdi>
	);
	return href === undefined ? (
		label
	) : (
		<ExternalTextLink href={href} rel="noopener noreferrer">
			{label}
		</ExternalTextLink>
	);
}

function arrivalRow(arrival: FocusArrival):
{
	key: string;
	icon: IconName;
	verb: string;
	subject: ReactNode;
}
{
	switch (arrival.kind)
	{
		case "commit":
			return {
				key: "commit",
				icon: "GitCommit",
				verb: gitCommitKindLabels[arrival.how ?? "committed"],
				subject: <Reference>{arrival.sha}</Reference>,
			};
		case "push":
			return {
				key: "push",
				icon: "GitBranch",
				verb: "Pushed",
				subject: <Reference>{arrival.branch}</Reference>,
			};
		case "created":
		case "reopened":
		case "merged":
			return {
				key: `pr-${arrival.number}`,
				icon: arrival.kind === "merged" ? "GitMerge" : "GitPullRequest",
				verb: gitPrActionLabels[arrival.kind],
				subject: <PullRequest number={arrival.number} href={arrival.href} />,
			};
		default:
			return assertNever(arrival);
	}
}

/** Upstream c0b85942d `oo`/`ro`: what a turn left in git, listed under its Focus work row. */
export function FocusArrivals({arrivals}: {arrivals: readonly FocusArrival[]})
{
	return (
		<div
			data-find-omitted=""
			data-focus-arrivals=""
			className="flex min-w-0 flex-col gap-xs text-body text-secondary empty:hidden -mt-2.5 -mb-0.5 ps-[var(--cds-assistant-message-text-inset,0px)]"
		>
			<ul role="list" className="flex flex-wrap items-center gap-x-lg gap-y-xs">
				{arrivals.map(arrivalRow).map(({key, icon, verb, subject}) => (
					<li key={key} className="flex min-w-0 items-start gap-sm">
						<span className="flex size-5 shrink-0 items-center justify-center">
							<Icon name={icon} size="sm" />
						</span>
						<span className="min-w-0 break-words">
							{verb} {subject}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
