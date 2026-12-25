import {deferredModule} from "./deferred-component";

/** Loaded when the pointer or focus first reaches a session's branch button: Base UI's searchable menu is 25 KB that no other menu uses. */
export const switchBranchMenu = deferredModule(async () => import("./switch-branch-menu"));
