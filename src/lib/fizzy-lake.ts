import {createContext, useContext} from "react";

/*
 * What is left of upstream's fizzy-lake rollout (GrowthBook `fizzy_lake_rollout`). Upstream has made it all the base
 * look; locally the `panels` part is folded into the base too, and these two parts still key on the attribute:
 * - `color`: the rollout colour tokens.
 * - `type`: the type-led Settings rows (upstream `B("type")` in c0db37792 `on()`). Upstream
 *   retired its transcript uses (cds-type-experiment-gate live check, 2026-11-21): row cuts and
 *   the flat reply prose are unconditional.
 * Local follows the whole rollout (upstream-sync Q1, 2026-11-02); drop a part here to
 * fall back to the pre-rollout look for it.
 */
export type FizzyLakePart = "color" | "type";

export const FIZZY_LAKE_PARTS: readonly FizzyLakePart[] = ["color", "type"];

/** The `data-cds-fizzy-lake` value on `<html>`; omitted when no part is on. */
export const FIZZY_LAKE_ATTRIBUTE: string | undefined =
	FIZZY_LAKE_PARTS.length === 0 ? undefined : FIZZY_LAKE_PARTS.join(" ");

export const FIZZY_LAKE_COLOR = FIZZY_LAKE_PARTS.includes("color");
export const FIZZY_LAKE_TYPE = FIZZY_LAKE_PARTS.includes("type");

/* Upstream's `Y3` context; a subtree can provide its own parts (`experimental.fizzyLake.parts`). */
export const FizzyLakeContext = createContext<readonly FizzyLakePart[]>(FIZZY_LAKE_PARTS);

export function useFizzyLake(part: FizzyLakePart): boolean
{
	return useContext(FizzyLakeContext).includes(part);
}

/** Upstream shared-9 `KH() ? "text-secondary" : "text-muted"`: transcript status ink at rest. */
export function useRestInk(): "text-secondary" | "text-ink-muted"
{
	return useFizzyLake("color") ? "text-secondary" : "text-ink-muted";
}
