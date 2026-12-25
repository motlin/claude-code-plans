import {deferredComponent, deferredModule} from "./deferred-component";

// The url elicitation and refusal-fallback docks, the auto-mode setup band and its reinvite tip show only in rare session states, so they stay off the session's cold load.
const dockExtras = deferredModule(async () =>
	import("./session-dock-extras").then(
		({RefusalFallbackDock, SessionAutoModeSetupBand, SessionReinviteTip, UrlElicitationDock}) => (
		{
			RefusalFallbackDock,
			SessionAutoModeSetupBand,
			SessionReinviteTip,
			UrlElicitationDock,
		}),
	),
);

export const preloadSessionDockExtras = dockExtras.preload;
export const DeferredUrlElicitationDock = deferredComponent(dockExtras, "UrlElicitationDock");
export const DeferredRefusalFallbackDock = deferredComponent(dockExtras, "RefusalFallbackDock");
export const DeferredSessionAutoModeSetupBand = deferredComponent(dockExtras, "SessionAutoModeSetupBand");
export const DeferredSessionReinviteTip = deferredComponent(dockExtras, "SessionReinviteTip");
