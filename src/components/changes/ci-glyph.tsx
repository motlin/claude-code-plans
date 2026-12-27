import {assertNever} from "../../lib/assert-never";
import type {PrCiStatus} from "../../lib/pr-ci-status";
import {Icon} from "../ui/icon";
import {Pulse} from "../ui/pulse";

/** Upstream `vn`: the bare CI mark. The caller names it. */
export function CiGlyph({status}: {status: PrCiStatus})
{
	switch (status)
	{
		case "passed":
			return <Pulse animate={false} color="var(--color-git-added)" />;
		case "failed":
			// The box keeps the dot's 6px footprint; the X overflows it.
			return (
				<span
					aria-hidden="true"
					className="flex size-[calc(0.375rem*var(--cds-rem-scale,1))] shrink-0 items-center justify-center"
				>
					<Icon name="X" size="xs" className="me-0.5 shrink-0 text-git-removed" />
				</span>
			);
		case "pending":
		case "loading":
			return <Pulse animate={false} color="var(--cds-text-secondary)" className="df-tab-dot-running" />;
		case "skipped":
		case "unavailable":
			return <Pulse hollow animate={false} color="var(--upstream-alpha-5)" className="forced-colors:border" />;
		default:
			return assertNever(status);
	}
}
