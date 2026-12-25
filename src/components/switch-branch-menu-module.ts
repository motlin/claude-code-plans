import {deferredModule} from "./deferred-component";

/** Loaded when a session's branch menu first opens: Base UI's searchable menu is 25 KB that no other menu uses. */
export const switchBranchMenu = deferredModule(async () => import("./switch-branch-menu"));
