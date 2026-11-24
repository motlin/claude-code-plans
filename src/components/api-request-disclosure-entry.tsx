import {deferredComponent, deferredModule} from "./deferred-component";

// Verbose mode's per-message API request disclosure stays off the session's cold load.
const requestDisclosure = deferredModule(async () =>
	import("./api-request-disclosure").then(({ApiRequestDisclosure}) => (
	{
		ApiRequestDisclosure,
	})),
);

export const preloadApiRequestDisclosure = requestDisclosure.preload;
export const DeferredApiRequestDisclosure = deferredComponent(requestDisclosure, "ApiRequestDisclosure");
