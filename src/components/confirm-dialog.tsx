import {AlertDialog} from "@base-ui/react/alert-dialog";
import {type ComponentProps, memo, type ReactNode, useContext, useEffect, useRef} from "react";
import {AlertDialogPopup} from "./ui/dialog-popup";
import {useFizzyLake} from "../lib/fizzy-lake";
import {PortalDocumentContext} from "./portal-document-context";
import {DIALOG_FOOTER_BETWEEN_CLASS, DIALOG_FOOTER_CLASS} from "./ui/dialog-pad";
import {CdsButton} from "./ui/button";
import type {CdsButtonVariant} from "./ui/cds-button";
import {DIALOG_BODY_CLASS, DIALOG_NESTED_SCRIM_BLUR_CLASS, DIALOG_SURFACE_CLASS} from "./ui/dialog-classes";
import {useLayerClass} from "./ui/layer-depth";

/** Upstream shared-frame `kV`: the dialog's width per size. */
const SIZE_CLASS =
{
	sm: "max-w-[400px]",
	md: "max-w-[520px]",
} as const;

const POPUP_BASE_CLASS = `${DIALOG_NESTED_SCRIM_BLUR_CLASS} fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col ${DIALOG_SURFACE_CLASS} text-body text-primary outline-none transition-[opacity,scale] duration-200 ease-out data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0 motion-reduce:transition-none`;

/*
 * Upstream shared-frame ConfirmationDialog under fizzy-lake panels. Comfortable tokens:
 * pad-xl is pad-lg 16px (`_z`), band-bleed = pad-xl, toolbar-pad-block 8px, h-control 28px on a
 * fine pointer (32px otherwise), heading 15/20 (--cds-leading-heading 1.25rem).
 * - `yB`: `${Xn} m-[var(--cds-ring-inner)] [--cds-band-bleed:var(--cds-pad-xl)]`, where `Xn` is
 *   `isolate flex min-h-0 flex-1 flex-col overflow-y-auto scroll-fade-y rounded-[inherit] p-xl break-words`.
 * - `sK` = `${jl} pointer-events-none`: `-mx-[band-bleed] first:-mt-[band-bleed] mb-1 flex shrink-0
 *   items-center gap-1 self-stretch justify-self-stretch min-h-[calc(h-control + 2 * toolbar-pad-block)]
 *   ps-[band-bleed] pe-[toolbar-pad-block] py-[toolbar-pad-block]`.
 * - `j5` = `${nf} py-[calc((h-control - 1lh) / 2)]`, `nf` = `pointer-events-auto min-w-0 flex-1
 *   last:me-[calc(band-bleed - toolbar-pad-block)] text-heading font-semibold (font header) break-words text-primary`.
 * - `jS` = `${Rf} -mt-[calc(toolbar-pad-block + (h-control - leading-heading) / 2)]`, `Rf` = `mx-0
 *   text-body font-normal text-secondary break-words`.
 */
/** Upstream `_z` on the panels popup: children that bleed by pad-xl (the consent dialog's details) meet the 16px pad. */
const PANELS_PAD_XL_CLASS = "[--cds-pad-xl:var(--cds-pad-lg)]";
const PANELS_BODY_CLASS = `${DIALOG_BODY_CLASS} p-4 m-[var(--ring-inner)]`;
const PANELS_BAND_CLASS =
	"-mx-4 first:-mt-4 mb-1 flex shrink-0 items-center gap-1 self-stretch justify-self-stretch min-h-12 panels-fine:min-h-11 ps-4 pe-2 py-2 pointer-events-none";
const PANELS_TITLE_CLASS =
	"pointer-events-auto min-w-0 flex-1 last:me-2 text-[15px]/[20px] font-semibold break-words text-primary py-[6px] panels-fine:py-[4px]";
const PANELS_DESCRIPTION_CLASS = "text-body font-normal text-secondary break-words -mt-[14px] panels-fine:-mt-[12px]";

/**
 * claude.ai/code's small confirm dialog: a title, one line of body copy, and
 * [Cancel] beside the confirm button, which is red for destructive actions.
 * Initial focus is on Cancel unless `initialFocus` is "confirm".
 */
export const ConfirmDialog = memo(function ConfirmDialog({
	open,
	onOpenChange,
	title,
	body,
	details,
	children,
	confirmLabel,
	cancelLabel = "Cancel",
	variant = "primary",
	size = "sm",
	confirmDisabled = false,
	bodyLive = false,
	initialFocus = "cancel",
	finalFocus,
	focusAfterClose,
	confirmArmDelayMs = 0,
	alternative,
	onConfirm,
	onCancel,
}: {
	open: boolean;
	/** `details` tell how the dialog closed, except after a confirm. */
	onOpenChange: (open: boolean, details?: AlertDialog.Root.ChangeEventDetails) => void;
	title: ReactNode;
	body?: ReactNode;
	/** Block content below the body, such as a list of affected items. */
	details?: ReactNode;
	/** Upstream's ConfirmationDialog children: drawn as they are between the description and the buttons. */
	children?: ReactNode;
	confirmLabel: string;
	cancelLabel?: string;
	/** The confirm button: the black primary cds Button, or red for destructive actions. */
	variant?: Extract<CdsButtonVariant, "primary" | "danger">;
	size?: keyof typeof SIZE_CLASS;
	/** Upstream ConfirmationDialog `disabled`: the confirm button can't be pressed yet. */
	confirmDisabled?: boolean;
	/** Announce body changes: upstream wraps a description that updates in place in a `role=status` span. */
	bodyLive?: boolean;
	/** Upstream ConfirmationDialog `initialFocus`: which button takes focus on open. */
	initialFocus?: "cancel" | "confirm";
	/** Where focus goes on close; defaults to what held it when the dialog opened. */
	finalFocus?: ComponentProps<typeof AlertDialogPopup>["finalFocus"];
	/** Read at close: an element to focus, `false` for none, or null for the default return. */
	focusAfterClose?: ComponentProps<typeof AlertDialogPopup>["focusAfterClose"];
	/**
	 * Upstream's consent dialog: a confirm click this soon after opening does nothing and keeps the dialog open, so a
	 * double click on the item that opened it can't confirm.
	 */
	confirmArmDelayMs?: number;
	/** A second way to go ahead, drawn before the confirm button; Cancel then sits alone at the footer's start. */
	alternative?:
	{
		label: string;
		onSelect: () => void;
	};
	onConfirm: () => void;
	/** Runs only when the cancel button itself is clicked, not on Escape or a backdrop click. */
	onCancel?: () => void;
})
{
	const cancelRef = useRef<HTMLButtonElement>(null);
	const confirmRef = useRef<HTMLButtonElement>(null);
	const armedRef = useRef(confirmArmDelayMs === 0);
	useEffect(() =>
	{
		if (!open || confirmArmDelayMs === 0) return undefined;
		armedRef.current = false;
		const timer = setTimeout(() =>
		{
			armedRef.current = true;
		}, confirmArmDelayMs);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [open, confirmArmDelayMs]);
	const panels = useFizzyLake("panels");
	const layer = useLayerClass("modal");
	const ownDocument = useContext(PortalDocumentContext);
	const popupClass = `${POPUP_BASE_CLASS} ${layer} ${SIZE_CLASS[size]}`;
	const description = bodyLive ? <span role="status">{body}</span> : body;
	const confirmButton = (
		<CdsButton
			ref={confirmRef}
			variant={variant}
			data-initial-focus={initialFocus === "confirm" ? "" : undefined}
			disabled={confirmDisabled}
			onClick={() =>
			{
				if (!armedRef.current) return;
				onConfirm();
				onOpenChange(false);
			}}
		>
			{confirmLabel}
		</CdsButton>
	);
	const rest = (
		<>
			{details !== undefined && <div className="mt-2 min-h-0 overflow-y-auto">{details}</div>}
			{children}
			<div
				data-cds-part="dialog-footer"
				className={alternative === undefined ? DIALOG_FOOTER_CLASS : DIALOG_FOOTER_BETWEEN_CLASS}
			>
				<AlertDialog.Close
					ref={cancelRef}
					type="button"
					onClick={onCancel}
					render={<CdsButton variant={alternative === undefined ? "secondary" : "ghost"} />}
				>
					{cancelLabel}
				</AlertDialog.Close>
				{alternative === undefined ? (
					confirmButton
				) : (
					<div className="flex flex-col-reverse gap-2 sm:flex-row">
						<CdsButton
							onClick={() =>
							{
								alternative.onSelect();
								onOpenChange(false);
							}}
						>
							{alternative.label}
						</CdsButton>
						{confirmButton}
					</div>
				)}
			</div>
		</>
	);
	return (
		<AlertDialog.Root open={open} onOpenChange={onOpenChange}>
			<AlertDialog.Portal container={ownDocument?.body}>
				{/* Upstream force-renders the backdrop (Base UI drops nested ones) and clears it before a nested popup, whose parent's scrim dims instead. */}
				<AlertDialog.Backdrop
					forceRender
					className={`fixed inset-0 ${layer} bg-backdrop backdrop-blur-[2px] transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none has-[~[data-nested]]:bg-transparent has-[~[data-nested]]:backdrop-blur-none`}
				/>
				<AlertDialogPopup
					initialFocus={initialFocus === "confirm" ? confirmRef : cancelRef}
					finalFocus={finalFocus}
					focusAfterClose={focusAfterClose}
					data-cds="ConfirmationDialog"
					data-cds-fizzy={panels ? "" : undefined}
					className={panels ? `${popupClass} ${PANELS_PAD_XL_CLASS}` : `${popupClass} p-6`}
				>
					{panels ? (
						<div className={PANELS_BODY_CLASS}>
							<div data-cds-part="band" data-cds-alert="" className={PANELS_BAND_CLASS}>
								<AlertDialog.Title className={PANELS_TITLE_CLASS}>{title}</AlertDialog.Title>
							</div>
							{body !== undefined && (
								<AlertDialog.Description className={PANELS_DESCRIPTION_CLASS}>
									{description}
								</AlertDialog.Description>
							)}
							{rest}
						</div>
					) : (
						<>
							<AlertDialog.Title className="text-[17px] leading-6 font-semibold break-words text-primary">
								{title}
							</AlertDialog.Title>
							{body !== undefined && (
								<AlertDialog.Description className="mt-2 text-body break-words text-secondary">
									{description}
								</AlertDialog.Description>
							)}
							{rest}
						</>
					)}
				</AlertDialogPopup>
			</AlertDialog.Portal>
		</AlertDialog.Root>
	);
});
