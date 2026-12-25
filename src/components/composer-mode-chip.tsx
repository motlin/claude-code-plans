import {useId} from "react";

import type {LaunchPermissionMode, ModeChip} from "../lib/launch-options";
import {MODE_CHIP_CLASS} from "./composer-tokens";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {Tooltip} from "./ui/tooltip";

/**
 * Upstream's `composer-mode-chip` (`jnM`): the mode's name in plain text, in warning ink when it carries a warning, and
 * an X back to the resting mode when there is one.
 */
export function ComposerModeChip({chip, onRest}: {chip: ModeChip; onRest: (mode: LaunchPermissionMode) => void})
{
	const descriptionId = useId();
	const {label, warning, resting} = chip;
	const name = `Permission mode: ${label}`;
	return (
		<span data-testid="composer-mode-chip" className={MODE_CHIP_CLASS}>
			<span
				aria-hidden="true"
				title={warning ?? name}
				className={`cursor-default truncate ps-md text-body font-control-regular ${warning === undefined ? "text-primary" : "text-warning"}${resting === undefined ? " pe-md" : ""}`}
			>
				{label}
			</span>
			<span id={descriptionId} className="sr-only">
				{warning === undefined ? name : `${name} ${warning}`}
			</span>
			{resting !== undefined && (
				<Tooltip content={`Switch to ${resting.label}`} side="top">
					<CdsButton
						variant="ghost"
						size="xxs"
						iconOnly
						icon={<Icon name="X" />}
						className="mx-0.5"
						aria-label={`Switch to ${resting.label}`}
						aria-describedby={descriptionId}
						onClick={() =>
						{
							onRest(resting.mode);
						}}
					/>
				</Tooltip>
			)}
		</span>
	);
}
