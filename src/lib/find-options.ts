import {DEFAULT_FIND_OPTIONS, type FindOptions} from "./find-in-file";

/** The "Search options" the next find bar opens with (upstream c5cf26fff `Q`), kept until the page reloads. */
let sharedOptions = DEFAULT_FIND_OPTIONS;

/** Upstream `Be`. */
export function sharedFindOptions(): FindOptions
{
	return sharedOptions;
}

/** Flips one of a bar's options and shares the result with bars opened later (upstream `Ve`). */
export function toggleFindOption(options: FindOptions, option: keyof FindOptions): FindOptions
{
	sharedOptions =
	{
		...options,
		[option]: !options[option],
	};
	return sharedOptions;
}
