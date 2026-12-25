/** When a group shows: after the delayed reveal, or at once for the reason in `none`. */
export type SkeletonHold =
	| "delayed"
	|
	  {
			none: string;
	  };

/** Upstream's `jZ`: a wait known to be slow shows its skeleton at once; any other waits for the delayed reveal. */
export function holdForReason(reason: string): SkeletonHold
{
	switch (reason)
	{
		case "network":
		case "idb":
		case "loading":
		case "retried":
			return {
				none: "predicted-slow",
			};
		default:
			return "delayed";
	}
}
