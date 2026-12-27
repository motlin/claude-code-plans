/** Upstream's user-row code chip: the neutral `cds-inline-code` rule in globals.css (live 2026-12-19). */
export const USER_CODE_CLASS = "cds-inline-code [overflow-wrap:anywhere]";

/**
 * Upstream `Er`'s class merged with the `cds-inline-code` link class: tailwind-merge drops `Er`'s
 * `inline-block` for `inline` (live 2026-12-19).
 */
export const USER_LINK_CLASS =
	"aria-busy:cursor-progress aria-busy:opacity-60 inline cds-inline-code [overflow-wrap:anywhere] hover:bg-alpha-2 underline underline-offset-[3px] decoration-[color-mix(in_srgb,currentColor,transparent_60%)] contrast-more:decoration-current hover:decoration-current focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * Upstream `Br`'s cds disabled-reason wrapper class around a blocked ref: the cds focus-ring
 * classes (`transition-shadow duration-fast`, initial-focus ring) merged with `Br`'s own (live 2026-12-19).
 */
export const BLOCKED_WRAPPER_CLASS =
	"outline-none [&[data-initial-focus]:focus]:outline-hidden transition-shadow duration-fast [&[data-initial-focus]:focus]:shadow-focus inline rounded-sm focus-visible:outline-hidden focus-visible:shadow-focus";

/** {@link BLOCKED_WRAPPER_CLASS} merged with the `flex min-w-0` of upstream's blocked memory file row. */
export const BLOCKED_ROW_WRAPPER_CLASS = `${BLOCKED_WRAPPER_CLASS.replace(" inline ", " ")} flex min-w-0`;
