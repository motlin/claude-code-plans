/** vite.config.ts `define`s it in the client and server bundles; tests and scripts run without it. */
declare const __CCB_BUILD_SHA__: string | undefined;

export const UNKNOWN_BUILD_SHA = "unknown";

/** The commit the running bundle was built from. */
export function buildSha(): string
{
	return typeof __CCB_BUILD_SHA__ === "string" ? __CCB_BUILD_SHA__ : UNKNOWN_BUILD_SHA;
}
