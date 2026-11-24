/** Upstream's flat-rail chrome (shared-18 `bX`): inside a `[data-session-rail-flat]` ancestor, cards and slots go square and ringless. */
const RAIL_FLAT_CHROME = "[[data-session-rail-flat]_&]:rounded-none [[data-session-rail-flat]_&]:shadow-none";

/** A rail card's radius and ring (upstream's `rounded-card shadow-card-ring`), outset in light and inset in dark, dropped in a flat rail. */
export const RAIL_CARD_RING_CLASS = `rounded-r7 shadow-[0_0_0_1px_var(--color-border)] dark:shadow-[inset_0_0_0_1px_var(--color-border)] ${RAIL_FLAT_CHROME}`;
