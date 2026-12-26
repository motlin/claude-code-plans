import {CdsButton, type CdsButtonProps} from "./ui/button";
import type {CdsButtonVariant} from "./ui/cds-button";

/** An approval card or notice action: a `CdsButton` that names its variant in `data-approval-variant`. */
export function ApprovalActionButton({
	variant,
	...props
}: CdsButtonProps &
{
	variant: CdsButtonVariant;
})
{
	return <CdsButton variant={variant} data-approval-variant={variant} {...props} />;
}
