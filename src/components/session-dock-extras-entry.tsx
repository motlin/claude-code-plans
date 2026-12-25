import {deferredComponent, deferredModule} from "./deferred-component";

// The url elicitation and refusal-fallback docks, the auto-mode setup band, its reinvite tip and the Auto default notice show only in rare session states, so they stay off the session's cold load.
const dockExtras = deferredModule(async () =>
	import("./session-dock-extras").then(
		({
			AutoModeDefaultNotice,
			RefusalFallbackDock,
			SessionAutoModeSetupBand,
			SessionReinviteTip,
			UrlElicitationDock,
		}) => (
		{
			AutoModeDefaultNotice,
			RefusalFallbackDock,
			SessionAutoModeSetupBand,
			SessionReinviteTip,
			UrlElicitationDock,
		}),
	),
);

export const preloadSessionDockExtras = dockExtras.preload;
export const DeferredAutoModeDefaultNotice = deferredComponent(dockExtras, "AutoModeDefaultNotice");
export const DeferredUrlElicitationDock = deferredComponent(dockExtras, "UrlElicitationDock");
export const DeferredRefusalFallbackDock = deferredComponent(dockExtras, "RefusalFallbackDock");
export const DeferredSessionAutoModeSetupBand = deferredComponent(dockExtras, "SessionAutoModeSetupBand");
export const DeferredSessionReinviteTip = deferredComponent(dockExtras, "SessionReinviteTip");
