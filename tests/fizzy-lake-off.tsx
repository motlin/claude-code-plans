import type {ReactNode} from "react";

import {FizzyLakeContext, type FizzyLakePart} from "../src/lib/fizzy-lake";

const WITHOUT_PANELS: readonly FizzyLakePart[] = ["color", "type"];

/**
 * Fizzy-lake `panels` off: upstream's pre-rollout layout, where an explicit compact scope
 * (the Claude Code main column, a compact menu) holds on a fine pointer. Under panels every
 * scope is comfortable, so tests of the compact metrics render inside this.
 */
export function PanelsOff({children}: {children: ReactNode})
{
	return <FizzyLakeContext.Provider value={WITHOUT_PANELS}>{children}</FizzyLakeContext.Provider>;
}
