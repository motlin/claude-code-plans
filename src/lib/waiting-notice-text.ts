import {capitalizeFirst} from "./session-utils";

interface WaitingNoticeText
{
	title: string;
	message: string;
}

/**
 * What the waiting notice says: the pending elicitation, else the choice a
 * background job's `needs` names ("choose: run ultraplan in the cloud"), else
 * nothing, which leaves the notice its default copy.
 */
export function waitingNoticeText({
	elicitation,
	jobNeeds,
}: {
	elicitation: WaitingNoticeText | null;
	jobNeeds: string | null;
}): Partial<WaitingNoticeText>
{
	if (elicitation !== null) return elicitation;
	if (jobNeeds === null) return {};
	return {
		title: "Waiting for your input",
		message: capitalizeFirst(jobNeeds),
	};
}
